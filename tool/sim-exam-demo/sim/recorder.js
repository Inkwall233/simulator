// 采集器：两种方式并存
//  1. Alt 采集：Alt+单击（或悬停后按 Alt+C）选中元素，弹出操作面板选择“单击/双击/悬停/调节/输入/拖放”，不触发页面
//  2. 录制：开启后，真实操作（单击、双击、拖动滑块、拖放、输入）自动记成步骤
import {
  isOwnUI, closestClickable, closestDrop, deepElementFromPoint, describe, uid, isEl, escapeHtml, POPUP_SEL,
} from './utils.js';
import { fingerprint, popupTrigger, sameFp } from './fingerprint.js';
import { quality } from './matcher.js';
import { installForceHover, forceHover, clearForceHover } from './force-hover.js';
import { watchDocuments } from './frames.js';
import { Layer } from './overlay.js';
import { sliderOf, defaultTolerance, isTextInput } from './widgets.js';

const PICKER_CSS = `
.picker .pk-head{display:flex;gap:8px;align-items:center;justify-content:space-between;padding:10px 12px 6px}
.picker .pk-head b{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.picker .q{flex:none;font-size:12px;padding:1px 6px;border-radius:10px}
.picker .q.good{background:#f6ffed;color:#389e0d}.picker .q.warn{background:#fffbe6;color:#d48806}.picker .q.bad{background:#fff1f0;color:#cf1322}
.picker .pk-path{padding:0 12px 6px;color:#888;font-size:12px}
.picker .pk-level{display:flex;align-items:center;gap:6px;padding:0 12px 8px;color:#888;font-size:12px}
.picker .pk-acts{display:grid;grid-template-columns:1fr 1fr;gap:6px;padding:8px 12px;border-top:1px solid #f0f0f0}
.picker button{font:inherit;font-size:12px;padding:5px 8px;border:1px solid #d9d9d9;background:#fff;border-radius:6px;cursor:pointer;text-align:left}
.picker button:hover{border-color:#1677ff;color:#1677ff}
.picker .pk-acts button.main{background:#1677ff;border-color:#1677ff;color:#fff}
.picker .pk-acts button.main:hover{background:#4096ff;color:#fff}
.picker .pk-foot{padding:6px 12px 8px;color:#999;font-size:11px;background:#fafafa}
`;

const CAPTURE_EVENTS = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick', 'contextmenu', 'dragstart'];
const SLIDER_KEYS = /^(Arrow|Page|Home$|End$)/;

export class Recorder {
  steps = [];
  recording = false;

  #layer = new Layer(PICKER_CSS);
  #onChange; #toast;
  #stopWatch = null;
  #cleanups = [];
  #mouse = { doc: null, x: 0, y: 0 };
  #hoverEl = null;
  #els = new WeakMap();   // step -> 采集时的元素（用于推断去重）
  #pick = null;           // { chain, idx, mode: new|drop|repick, fp, quality }
  #dndSource = null;      // { el, fp }
  #repick = null;         // { stepId, field }
  #frozen = null;
  #down = null;
  #nativeSrc = null;
  #suppressClickUntil = 0;
  #lastClickAt = 0;
  #keySlider = null;

  constructor({ onChange = () => {}, onToast = () => {} } = {}) {
    this.#onChange = onChange;
    this.#toast = onToast;
  }

  // ---------- 生命周期 ----------
  start() {
    if (this.#stopWatch) return;
    this.#stopWatch = watchDocuments(d => this.#attach(d));
    this.#layer.draw(() => this.#shapes());
    document.addEventListener('keydown', this.#onShellKey, true);
  }

  stop() {
    this.#stopWatch?.();
    this.#stopWatch = null;
    this.#cleanups.forEach(f => f());
    this.#cleanups = [];
    this.#endPick();
    this.#dndSource = this.#repick = null;
    this.recording = false;
    this.#layer.clear();
    document.removeEventListener('keydown', this.#onShellKey, true);
  }

  setRecording(on) { this.recording = on; this.#down = this.#nativeSrc = this.#keySlider = null; }

  // ---------- 步骤编辑 API（供面板调用） ----------
  load(steps) { this.steps = structuredClone(steps || []); this.#emit(); }
  clear() { this.steps = []; this.#emit(); }
  undo() { const s = this.steps.pop(); this.#emit(); if (s) this.#toast('已撤销：' + (s.fp?.text || s.action)); }
  remove(id) { this.steps = this.steps.filter(s => s.id !== id); this.#emit(); }
  update(id, patch) {
    const s = this.steps.find(x => x.id === id);
    if (!s) return;
    for (const [k, v] of Object.entries(patch)) s[k] = v && typeof v === 'object' && !Array.isArray(v) && s[k] ? { ...s[k], ...v } : v;
    this.#emit();
  }
  move(id, d) {
    const i = this.steps.findIndex(s => s.id === id), j = i + d;
    if (i < 0 || j < 0 || j >= this.steps.length) return;
    [this.steps[i], this.steps[j]] = [this.steps[j], this.steps[i]];
    this.#emit();
  }
  repick(stepId, field = 'fp') {
    this.#repick = { stepId, field };
    this.#dndSource = null;
    this.#toast(field === 'drop' ? '请在设备页面 Alt+单击 新的放置目标' : '请在设备页面 Alt+单击 新的元素（Esc 取消）');
  }

  #emit() { this.#onChange(this.steps); }

  // ---------- 事件挂载 ----------
  #attach(doc) {
    installForceHover(doc);
    const on = (type, fn) => {
      doc.addEventListener(type, fn, true);
      this.#cleanups.push(() => doc.removeEventListener(type, fn, true));
    };
    on('mousemove', e => this.#onMove(e, doc));
    on('keydown', e => this.#onKey(e));
    on('keyup', e => this.#onKeyUp(e));
    CAPTURE_EVENTS.forEach(t => on(t, e => this.#onPointerish(e, doc)));
    on('pointermove', e => this.#onPointerMove(e));
    on('pointercancel', () => { if (!this.#nativeSrc) this.#down = null; });
    on('drop', e => this.#onDrop(e));
    on('dragend', () => { this.#nativeSrc = null; this.#down = null; });
    on('change', e => this.#onChangeEv(e));
  }

  #pointEl() {
    const { doc, x, y } = this.#mouse;
    try { return doc ? deepElementFromPoint(doc, x, y) : null; } catch { return null; }
  }

  #shapes() {
    const out = [];
    if (this.#frozen) out.push({ type: 'box', el: this.#frozen, kind: 'hint', label: '悬停已冻结（Alt+F 解除）' });
    if (this.#dndSource) out.push({ type: 'box', el: this.#dndSource.el, kind: 'drop', label: '拖放起点 → 请 Alt+单击 放置目标' });
    if (this.#pick) out.push({ type: 'box', el: this.#pick.chain[this.#pick.idx], kind: 'pick' });
    else if (this.#hoverEl) out.push({ type: 'box', el: this.#hoverEl, kind: 'pick', label: describe(this.#hoverEl) });
    return out;
  }

  #onMove(e, doc) {
    this.#mouse = { doc, x: e.clientX, y: e.clientY };
    const el = e.altKey && !this.#pick ? this.#pointEl() : null;
    this.#hoverEl = isEl(el) ? (this.#dndSource ? closestDrop(el) : closestClickable(el)) : null;
  }

  // ---------- 键盘 ----------
  #onKey(e) {
    if (e.key === 'Alt') { e.preventDefault(); return; } // 阻止浏览器菜单栏获得焦点
    if (this.#pick) { this.#pickKey(e); return; }
    if (e.altKey) {
      const act = {
        KeyC: () => this.#beginPick(this.#pointEl()),
        KeyH: () => this.#quickHover(),
        KeyF: () => this.#toggleFreeze(),
        KeyZ: () => this.undo(),
      }[e.code];
      if (act) { e.preventDefault(); e.stopImmediatePropagation(); act(); }
      return;
    }
    if (e.key === 'Escape' && (this.#dndSource || this.#repick)) {
      this.#dndSource = this.#repick = null;
      this.#toast('已取消');
      return;
    }
    if (this.recording && SLIDER_KEYS.test(e.key) && !this.#keySlider) {
      const s = sliderOf(e.composedPath()[0]);
      if (s) this.#keySlider = { s, from: s.value };
    }
  }

  #onKeyUp(e) {
    if (e.key === 'Alt') { e.preventDefault(); this.#hoverEl = null; return; }
    if (this.#keySlider && SLIDER_KEYS.test(e.key)) {
      const { s, from } = this.#keySlider;
      this.#keySlider = null;
      setTimeout(() => this.#recordSlider(s, from), 60);
    }
  }

  #onShellKey = e => {
    if (this.#pick) this.#pickKey(e);
    else if (e.key === 'Escape' && (this.#dndSource || this.#repick)) { this.#dndSource = this.#repick = null; this.#toast('已取消'); }
  };

  #pickKey(e) {
    const p = this.#pick;
    let k = { ArrowUp: 'up', ArrowDown: 'down', Enter: 'click', Escape: 'cancel' }[e.key];
    if (!k && !e.ctrlKey && !e.metaKey) k = { KeyD: 'dblclick', KeyH: 'hover' }[e.code];
    if (!k) return;
    if (p.mode !== 'new' && !['up', 'down', 'cancel'].includes(k)) k = k === 'click' ? p.mode : null;
    if (!k) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    this.#applyPick(k);
  }

  // ---------- 指针 ----------
  #onPointerish(e, doc) {
    if (isOwnUI(e)) return;
    if (e.altKey || this.#pick) {
      // 采集操作：拦截，不让页面收到（Alt+单击链接在 Windows 上还会触发下载）
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.type === 'click' && !this.#pick) this.#beginPick(e.composedPath()[0]);
      return;
    }
    if (!this.recording) return;
    switch (e.type) {
      case 'pointerdown': this.#recDown(e, doc); break;
      case 'pointerup': this.#recUp(e, doc); break;
      case 'click': this.#recClick(e); break;
      case 'dblclick': this.#recDblclick(e); break;
      case 'dragstart': this.#recDragStart(e); break;
    }
  }

  #onPointerMove(e) {
    const d = this.#down;
    if (d && !d.moved && Math.hypot(e.screenX - d.sx, e.screenY - d.sy) > 6) d.moved = true;
  }

  // ---------- Alt 采集：选择器弹窗 ----------
  #beginPick(raw) {
    if (!isEl(raw)) return;
    const mode = this.#dndSource ? 'drop' : this.#repick ? 'repick' : 'new';
    const chain = [];
    for (let n = raw; n && n.tagName !== 'BODY' && n.tagName !== 'HTML'; n = n.parentElement) chain.push(n);
    if (!chain.length) return;
    const repickDrop = mode === 'repick' && this.#repick.field === 'drop';
    const preferred = mode === 'drop' || repickDrop ? closestDrop(raw) : closestClickable(raw);
    this.#pick = { chain, idx: Math.max(0, chain.indexOf(preferred)), mode };
    this.#hoverEl = null;
    this.#renderPick();
  }

  #renderPick() {
    const p = this.#pick;
    const el = p.chain[p.idx];
    p.fp = fingerprint(el);
    const q = quality(el, p.fp);
    p.quality = q.level;

    const acts = [];
    if (p.mode === 'new') {
      acts.push(['click', '👆 单击考点', true], ['dblclick', '✌️ 双击考点'], ['hover', '🖱️ 悬停（前置）']);
      if (sliderOf(el)) acts.push(['slider', '🎚️ 调节数值考点', true]);
      if (isTextInput(el)) acts.push(['input', '⌨️ 输入考点', true]);
      acts.push(['dnd', '✋ 设为拖放起点…']);
    } else if (p.mode === 'drop') acts.push(['drop', '🎯 设为放置目标', true]);
    else acts.push(['repick', '🔁 替换为此元素', true]);
    acts.push(['cancel', '取消']);

    const box = document.createElement('div');
    box.className = 'picker';
    box.innerHTML = `
      <div class="pk-head"><b title="${escapeHtml(p.fp.selector)}">${escapeHtml(describe(el))}</b><span class="q ${q.level}">${q.label}</span></div>
      ${p.fp.path.length ? `<div class="pk-path">位置：${p.fp.path.map(escapeHtml).join(' › ')}</div>` : ''}
      <div class="pk-level"><button data-k="up">⬆ 父级</button><button data-k="down">⬇ 子级</button><span>层级 ${p.idx + 1}/${p.chain.length}</span></div>
      <div class="pk-acts">${acts.map(([k, t, main]) => `<button data-k="${k}" class="${main ? 'main' : ''}">${t}</button>`).join('')}</div>
      <div class="pk-foot">Enter ${p.mode === 'new' ? '单击 · D 双击 · H 悬停' : '确认'} · ↑↓ 层级 · Esc 取消</div>`;
    box.addEventListener('click', e => {
      const k = e.target.closest('button')?.dataset.k;
      if (k) this.#applyPick(k);
    });
    this.#layer.showPopup(el, box);
  }

  #applyPick(k) {
    const p = this.#pick;
    const el = p.chain[p.idx];
    const { fp, quality: ql } = p;
    switch (k) {
      case 'up': p.idx = Math.min(p.chain.length - 1, p.idx + 1); return this.#renderPick();
      case 'down': p.idx = Math.max(0, p.idx - 1); return this.#renderPick();
      case 'cancel': return this.#endPick();
      case 'click':
      case 'dblclick':
        this.#addStep({ action: k, fp, quality: ql }, el, { infer: true });
        this.#toast(`已添加：${k === 'click' ? '单击' : '双击'} ${describe(el)}`);
        break;
      case 'hover':
        this.#addStep({ action: 'hover', role: 'pre', fp, quality: ql }, el);
        this.#toast('已添加悬停（前置提示步骤）');
        break;
      case 'slider': {
        const s = sliderOf(el);
        this.#addStep({ action: 'slider', fp: fingerprint(s.handle), quality: ql, value: { from: s.value, to: s.value, tol: defaultTolerance(s) } }, s.handle, { infer: true });
        this.#toast('已添加调节考点，请在右侧步骤里设置目标值');
        break;
      }
      case 'input':
        this.#addStep({ action: 'input', fp, quality: ql, value: { expect: el.value, mode: 'exact' } }, el, { infer: true });
        this.#toast('已添加输入考点，请在右侧步骤里设置期望值');
        break;
      case 'dnd':
        this.#dndSource = { el, fp, quality: ql };
        this.#endPick(false);
        this.#toast('已选拖放起点，请 Alt+单击 放置目标（Esc 取消）');
        return;
      case 'drop': {
        const src = this.#dndSource;
        this.#dndSource = null;
        this.#addStep({ action: 'dnd', fp: src.fp, drop: fp, quality: src.quality }, src.el, { infer: true });
        this.#toast('已添加拖放考点');
        break;
      }
      case 'repick': {
        const { stepId, field } = this.#repick;
        this.#repick = null;
        const patch = { [field]: fp };
        if (field === 'fp') patch.quality = ql;
        this.update(stepId, patch);
        this.#toast('已替换元素');
        break;
      }
    }
    this.#endPick();
  }

  #endPick(unfreeze = true) {
    this.#pick = null;
    this.#layer.hidePopup();
    if (unfreeze && this.#frozen) { clearForceHover(this.#frozen.ownerDocument); this.#frozen = null; }
  }

  #quickHover() {
    const el = closestClickable(this.#pointEl());
    if (!isEl(el)) return;
    const fp = fingerprint(el);
    this.#addStep({ action: 'hover', role: 'pre', fp, quality: quality(el, fp).level }, el);
    this.#toast(`已记录悬停：${describe(el)}`);
  }

  #toggleFreeze() {
    if (this.#frozen) {
      clearForceHover(this.#frozen.ownerDocument);
      this.#frozen = null;
      this.#toast('已解除悬停冻结');
      return;
    }
    const el = closestClickable(this.#pointEl());
    if (!isEl(el)) return;
    forceHover(el, true);
    this.#frozen = el;
    this.#toast('已冻结悬停状态，菜单不会收起，可移动鼠标慢慢选');
  }

  // ---------- 添加步骤 + 自动推断前置悬停 ----------
  #addStep(partial, el, { infer = false } = {}) {
    const step = { id: uid(), role: 'target', ...partial };
    if (infer && el) this.steps.push(...this.#inferReveal(el));
    this.steps.push(step);
    if (el) this.#els.set(step, el);
    this.#emit();
    return step;
  }

  // 目标在悬停弹出的菜单里：自动补“悬停触发项”步骤，练习时目标不可见就提示它
  #inferReveal(el) {
    const out = [];
    const recent = this.steps.slice(-3);
    for (let n = el.parentElement; n && n.tagName !== 'BODY'; n = n.parentElement) {
      if (!n.matches(POPUP_SEL)) continue;
      const trigger = popupTrigger(n);
      if (!trigger || trigger === n) continue;
      if (!trigger.matches(':hover') && !trigger.matches('[aria-haspopup],[aria-expanded=true]')) continue;
      const covered = recent.some(s => {
        const e = this.#els.get(s);
        return e?.isConnected && (e === trigger || trigger.contains(e)) && !n.contains(e);
      });
      if (covered) continue;
      const fp = fingerprint(trigger);
      if (out.some(s => sameFp(s.fp, fp))) continue;
      const step = { id: uid(), role: 'pre', action: 'hover', fp, inferred: true };
      this.#els.set(step, trigger);
      out.unshift(step);
    }
    return out;
  }

  // ---------- 录制真实操作 ----------
  #recDown(e, doc) {
    if (e.button !== 0) return;
    const raw = e.composedPath()[0];
    const slider = sliderOf(raw);
    this.#down = {
      el: closestClickable(raw), doc, slider, from: slider?.value,
      sx: e.screenX, sy: e.screenY, moved: false,
    };
  }

  #recUp(e, doc) {
    const d = this.#down;
    this.#down = null;
    if (!d || e.button !== 0) return;
    if (d.slider) {
      // 滑块：不管是拖动还是点轨道，都按“值的变化”记录
      this.#suppressClickUntil = performance.now() + 400;
      setTimeout(() => this.#recordSlider(d.slider, d.from), 120);
      return;
    }
    if (!d.moved || this.#nativeSrc) return;
    this.#suppressClickUntil = performance.now() + 400;
    const raw = deepElementFromPoint(d.doc, e.clientX, e.clientY);
    const drop = isEl(raw) ? closestDrop(raw) : null;
    if (drop && !d.el.contains(drop) && !drop.contains(d.el)) {
      this.#addStep({ action: 'dnd', fp: fingerprint(d.el), drop: fingerprint(drop) }, d.el, { infer: true });
    } else {
      const delta = { dx: e.screenX - d.sx, dy: e.screenY - d.sy };
      if (Math.hypot(delta.dx, delta.dy) >= 20) this.#addStep({ action: 'drag', fp: fingerprint(d.el), delta }, d.el, { infer: true });
    }
  }

  #recordSlider(s, from) {
    const to = s.value;
    if (!Number.isFinite(to) || to === from) return;
    const fp = fingerprint(s.handle);
    const last = this.steps.at(-1);
    if (last?.action === 'slider' && sameFp(last.fp, fp)) { last.value.to = to; this.#emit(); return; }
    this.#addStep({ action: 'slider', fp, quality: quality(s.handle, fp).level, value: { from, to, tol: defaultTolerance(s) } }, s.handle, { infer: true });
  }

  #recClick(e) {
    const now = performance.now();
    if (now < this.#suppressClickUntil || e.detail > 1) return;
    if (e.detail === 0 && now - this.#lastClickAt < 80) return; // <label> 转发给 input 的合成点击
    this.#lastClickAt = now;
    const raw = e.composedPath()[0];
    if (isTextInput(raw) || sliderOf(raw)) return; // 文本框由 change 记录，滑块由 pointerup 记录
    const el = closestClickable(raw);
    if (!isEl(el)) return;
    const fp = fingerprint(el);
    this.#addStep({ action: 'click', fp, quality: quality(el, fp).level }, el, { infer: true });
  }

  #recDblclick(e) {
    const el = closestClickable(e.composedPath()[0]);
    if (!isEl(el)) return;
    const fp = fingerprint(el);
    const last = this.steps.at(-1);
    // 双击会先触发一次 click：把刚记下的单击合并成双击
    if (last?.action === 'click' && sameFp(last.fp, fp)) { last.action = 'dblclick'; this.#emit(); }
    else this.#addStep({ action: 'dblclick', fp }, el, { infer: true });
  }

  #recDragStart(e) {
    const raw = e.composedPath()[0];
    this.#nativeSrc = (isEl(raw) && raw.closest('[draggable=true]')) || closestClickable(raw);
  }

  #onDrop(e) {
    if (!this.recording || !this.#nativeSrc) return;
    const src = this.#nativeSrc;
    this.#nativeSrc = null;
    this.#suppressClickUntil = performance.now() + 400;
    const drop = closestDrop(e.composedPath()[0]);
    if (!isEl(drop) || src.contains(drop)) return;
    this.#addStep({ action: 'dnd', fp: fingerprint(src), drop: fingerprint(drop) }, src, { infer: true });
  }

  #onChangeEv(e) {
    if (!this.recording) return;
    const el = e.composedPath()[0];
    if (!isTextInput(el)) return;
    const fp = fingerprint(el);
    const last = this.steps.at(-1);
    if (last?.action === 'input' && sameFp(last.fp, fp)) { last.value.expect = el.value; this.#emit(); return; }
    this.#addStep({ action: 'input', fp, quality: quality(el, fp).level, value: { expect: el.value, mode: 'exact' } }, el, { infer: true });
  }
}

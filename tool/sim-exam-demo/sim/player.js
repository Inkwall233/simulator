// 练习 / 考试播放器：按顺序判定考点；目标不可见时沿前置步骤倒推，提示“先悬停/点击哪里”
import { isOwnUI, deepElementFromPoint, isEl, isVisible, CLICKABLE, POPUP_SEL } from './utils.js';
import { resolve, score, THRESHOLD } from './matcher.js';
import { watchDocuments, absRect } from './frames.js';
import { Layer, sliderPoint } from './overlay.js';
import { sliderOf, ratioOf } from './widgets.js';
import { dirName } from './steps.js';

const ancestors = el => { const p = []; for (let n = el; n; n = n.parentElement) p.push(n); return p; };
const SLIDER_KEYS = /^(Arrow|Page|Home$|End$)/;

export class Player {
  #q; #o;
  #layer = new Layer();
  #targets;
  #cur = 0;
  #wrong = 0;
  #startedAt = 0;
  #cache = new Map();
  #view = null;
  #timer = 0;
  #stopWatch = null;
  #cleanups = [];
  #armed = null;
  #lostSince = 0;
  #lostNotified = false;
  #done = false;

  /**
   * @param question { title, steps, scenario }
   * @param opts { mode: 'practice'|'exam', onProgress, onFeedback, onDone, onLost }
   */
  constructor(question, opts = {}) {
    this.#q = question;
    this.#o = { mode: 'practice', onProgress() {}, onFeedback() {}, onDone() {}, onLost() {}, ...opts };
    this.#targets = question.steps.flatMap((s, i) => (s.role === 'target' ? [i] : []));
    if (!this.#targets.length) throw new Error('题目里没有“考点”步骤');
  }

  get practice() { return this.#o.mode === 'practice'; }

  start() {
    this.#startedAt = Date.now();
    this.#stopWatch = watchDocuments(doc => this.#attach(doc));
    this.#timer = setInterval(() => this.#tick(), 150);
    this.#layer.draw(() => this.#shapes());
    this.#tick();
    this.#progress();
  }

  stop() {
    clearInterval(this.#timer);
    this.#stopWatch?.();
    this.#cleanups.forEach(f => f());
    this.#cleanups = [];
    this.#layer.destroy();
  }

  #attach(doc) {
    const on = (type, fn) => {
      doc.addEventListener(type, fn, true);
      this.#cleanups.push(() => doc.removeEventListener(type, fn, true));
    };
    on('pointerdown', e => this.#onDown(e));
    on('pointerup', e => this.#onUp(e, doc));
    on('pointercancel', () => { if (this.#armed?.type !== 'dnd') this.#armed = null; });
    on('dblclick', e => this.#onDblclick(e));
    on('dragstart', e => this.#onDragStart(e));
    on('drop', e => this.#onDrop(e));
    on('change', e => this.#onChange(e));
    on('keyup', e => this.#onKeyUp(e));
  }

  // ---------- 当前步骤 ----------
  #step() { return this.#q.steps[this.#targets[this.#cur]]; }
  #preSteps() {
    const end = this.#targets[this.#cur];
    const start = this.#cur ? this.#targets[this.#cur - 1] + 1 : 0;
    return this.#q.steps.slice(start, end);
  }

  #find(step, field = 'fp') {
    const key = step.id + ':' + field;
    const c = this.#cache.get(key);
    if (c?.el.isConnected && isVisible(c.el) && score(c.el, step[field]) >= THRESHOLD) return { ...c, visible: true };
    const r = resolve(step[field]);
    if (r) this.#cache.set(key, r);
    return r;
  }

  // 事件路径中是否命中步骤元素（同分的相似元素也算命中）
  #hit(step, path, field = 'fp') {
    const r = this.#find(step, field);
    if (!r) return null;
    let el = r.el;
    if (step.action === 'slider' && field === 'fp') el = sliderOf(el)?.root || el;
    if (path.includes(el)) return el;
    const fp = step[field];
    return path.find(n => isEl(n) && n.tagName.toLowerCase() === fp.tag && score(n, fp) >= r.score - 5) || null;
  }

  // 前置步骤（如悬停“配置”）的元素往往是整个 <li>，里面包含了下拉菜单；
  // 点下拉菜单里的其他项不能算“点前置元素”，否则点错菜单项不会被判误操作
  #allowedPre(step, path) {
    const el = this.#hit(step, path);
    if (!el) return false;
    const ia = isEl(path[0]) ? path[0].closest(CLICKABLE) : null;
    if (!ia || ia === el) return true;
    const pop = ia.closest(POPUP_SEL);
    return !(pop && el.contains(pop) && pop !== el);
  }

  // ---------- 周期性计算：目标在哪、是否可见、该提示什么 ----------
  #tick() {
    if (this.#done) return;
    const step = this.#step();
    const t = this.#find(step);
    const v = { step, el: t?.visible ? t.el : null, hint: null, drop: null };
    if (step.action === 'dnd') {
      const d = this.#find(step, 'drop');
      v.drop = d?.visible ? d.el : null;
    }
    if (!v.el) {
      const pre = this.#preSteps();
      for (let i = pre.length - 1; i >= 0; i--) {
        const r = this.#find(pre[i]);
        if (r?.visible) { v.hint = { el: r.el, step: pre[i] }; break; }
      }
    }
    if (v.el || v.hint) { this.#lostSince = 0; this.#lostNotified = false; }
    else if (!this.#lostSince) this.#lostSince = Date.now();
    else if (!this.#lostNotified && Date.now() - this.#lostSince > 1500) {
      this.#lostNotified = true;
      this.#o.onLost(step);
    }
    this.#view = v;
  }

  #shapes() {
    if (!this.practice || !this.#view || this.#done) return [];
    const { step, el, hint, drop } = this.#view;
    const box = (e, kind, label) => ({ type: 'box', el: e, kind, label });
    const out = [];
    if (el) {
      switch (step.action) {
        case 'click': out.push(box(el, 'target', '单击这里')); break;
        case 'dblclick': out.push(box(el, 'target', '双击这里')); break;
        case 'input':
          out.push(box(el, 'target', step.value.mode === 'any' ? '填写此项' : `输入：${step.value.expect}`));
          break;
        case 'slider': {
          const s = sliderOf(el);
          if (!s) { out.push(box(el, 'target', '调节')); break; }
          out.push(box(s.root, 'target', `拖动滑块到 ${step.value.to}（当前 ${s.value}）`));
          out.push({ type: 'marker', ...sliderPoint(s, ratioOf(s, step.value.to)), label: `目标 ${step.value.to}` });
          break;
        }
        case 'dnd':
          out.push(box(el, 'target', '按住拖动它'));
          if (drop) { out.push(box(drop, 'drop', '放到这里')); out.push({ type: 'arrow', from: el, to: drop }); }
          break;
        case 'drag': {
          out.push(box(el, 'target', `按住${dirName(step.delta)}拖动`));
          const r = absRect(el);
          const c = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
          out.push({ type: 'arrow', from: c, to: { x: c.x + step.delta.dx, y: c.y + step.delta.dy } });
          break;
        }
      }
    } else if (hint) {
      out.push(box(hint.el, 'hint', hint.step.action === 'hover' ? '先把鼠标移到这里' : '先点击这里'));
    }
    return out;
  }

  // ---------- 判定 ----------
  #onDown(e) {
    if (!e.isTrusted || e.button !== 0 || this.#done || isOwnUI(e)) return;
    const path = e.composedPath();
    this.#flushInput(path);
    if (this.#done) return;
    const step = this.#step();
    const hit = this.#hit(step, path);
    if (hit) {
      switch (step.action) {
        case 'click': return this.#pass(hit);
        case 'slider': this.#armed = { type: 'slider', step }; return;
        case 'dnd': this.#armed = { type: 'dnd', step }; return;
        case 'drag': this.#armed = { type: 'drag', step, sx: e.screenX, sy: e.screenY, el: hit }; return;
        default: return; // dblclick 等 dblclick 事件；input 等 change 事件
      }
    }
    // 前置步骤元素、拖放目标：允许操作
    if (this.#preSteps().some(s => this.#allowedPre(s, path))) return;
    if (step.action === 'dnd' && this.#hit(step, path, 'drop')) return;
    // 只有点到“可交互元素”才算误操作，点空白处不扣分
    const ia = isEl(path[0]) && path[0].closest(CLICKABLE);
    if (ia) this.#fail(ia, '点错了，再看看题目要求');
  }

  #onUp(e, doc) {
    const a = this.#armed;
    if (!a || this.#done) return;
    if (a.type === 'slider') {
      this.#armed = null;
      setTimeout(() => this.#checkSlider(a.step), 150);
    } else if (a.type === 'dnd') {
      // 指针拖放（非 HTML5 拖放）：抬起位置是否在放置目标上
      this.#armed = null;
      const raw = deepElementFromPoint(doc, e.clientX, e.clientY);
      const drop = raw && this.#hit(a.step, ancestors(raw), 'drop');
      if (drop) this.#pass(drop);
    } else if (a.type === 'drag') {
      this.#armed = null;
      const dx = e.screenX - a.sx, dy = e.screenY - a.sy;
      const exp = a.step.delta;
      const dist = Math.hypot(dx, dy), expDist = Math.hypot(exp.dx, exp.dy);
      const ang = Math.abs(((Math.atan2(dy, dx) - Math.atan2(exp.dy, exp.dx)) * 180 / Math.PI + 540) % 360 - 180);
      if (dist >= expDist * 0.5 && ang <= 35) this.#pass(a.el);
      else if (dist > 5) this.#feedback(`拖动方向或距离不对，应${dirName(exp)}拖动`, 'warn');
    }
  }

  #onDblclick(e) {
    if (this.#done || !e.isTrusted) return;
    const step = this.#step();
    if (step.action !== 'dblclick') return;
    const hit = this.#hit(step, e.composedPath());
    if (hit) this.#pass(hit);
  }

  #onDragStart(e) {
    const step = this.#step();
    if (step.action === 'dnd' && this.#hit(step, e.composedPath())) this.#armed = { type: 'dnd', step };
  }

  #onDrop(e) {
    const a = this.#armed;
    if (a?.type !== 'dnd' || this.#done) return;
    this.#armed = null;
    const drop = this.#hit(a.step, e.composedPath(), 'drop');
    if (drop) this.#pass(drop);
    else this.#fail(e.composedPath()[0], '放置位置不对');
  }

  #onChange(e) {
    const step = this.#step();
    if (this.#done || step.action !== 'input') return;
    const hit = this.#hit(step, e.composedPath());
    if (hit) this.#checkInput(step, hit);
  }

  #onKeyUp(e) {
    const step = this.#step();
    if (this.#done || step.action !== 'slider' || !SLIDER_KEYS.test(e.key)) return;
    if (this.#hit(step, e.composedPath())) setTimeout(() => this.#checkSlider(step), 100);
  }

  // 输入框还没失焦（change 未触发）就去点“保存”时，先判定输入框
  #flushInput(path) {
    const step = this.#step();
    if (step.action !== 'input') return;
    const r = this.#find(step);
    if (r && !path.includes(r.el) && r.el === r.el.ownerDocument.activeElement) this.#checkInput(step, r.el, true);
  }

  #checkInput(step, el, silent = false) {
    const v = String(el.value ?? '').trim();
    const ok = step.value.mode === 'any' ? v !== '' : v === String(step.value.expect).trim();
    if (ok) this.#pass(el);
    else if (!silent) this.#feedback(step.value.mode === 'any' ? '此项不能为空' : '输入的值不正确', 'warn');
    return ok;
  }

  #checkSlider(step) {
    if (this.#done || this.#step() !== step) return;
    const r = this.#find(step);
    const s = r && sliderOf(r.el);
    if (!s) return;
    const { to, tol } = step.value;
    if (Math.abs(s.value - to) <= tol) this.#pass(s.root);
    else this.#feedback(`当前值 ${s.value}，目标 ${to}（允许误差 ±${tol}），请继续调整`, 'warn');
  }

  // ---------- 结果 ----------
  #pass(el) {
    if (this.practice) this.#layer.flash(el, 'ok', '✓ 正确');
    this.#armed = null;
    this.#cur++;
    if (this.#cur >= this.#targets.length) {
      this.#done = true;
      this.#view = null;
      const result = { wrong: this.#wrong, ms: Date.now() - this.#startedAt, total: this.#targets.length };
      this.#progress();
      this.#o.onDone(result);
      setTimeout(() => this.stop(), 1000);
      return;
    }
    this.#feedback('正确！继续下一步', 'ok');
    this.#tick();
    this.#progress();
  }

  #fail(el, msg) {
    this.#wrong++;
    if (this.practice) this.#layer.flash(el, 'err', '✗');
    this.#feedback(msg, 'error');
    this.#progress();
  }

  #feedback(msg, level) { if (this.practice) this.#o.onFeedback(msg, level); }

  #progress() {
    this.#o.onProgress({ cur: this.#cur, total: this.#targets.length, wrong: this.#wrong, stepIndex: this.#targets[this.#cur] });
  }
}

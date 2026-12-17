// 模拟器外壳：配置面板 + 练习面板
import { setRoot } from './sim/frames.js';
import { Recorder } from './sim/recorder.js';
import { Player } from './sim/player.js';
import { resolve } from './sim/matcher.js';
import { Layer } from './sim/overlay.js';
import { snapshotScenario, loadScenario, reloadDevice, swRequest } from './sim/scenario.js';
import { ACTIONS, describeStep } from './sim/steps.js';
import { escapeHtml as h, uid } from './sim/utils.js';
import * as store from './store.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const frame = $('#device');
setRoot(frame.contentWindow);

// ---------- 通用 ----------
let toastTimer = 0;
function toast(msg, level = 'info') {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast' + (level === 'error' ? ' error' : '');
  t.style.display = 'block';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.style.display = 'none'; }, 2600);
}
function setStage(text, dot = '') {
  $('#stageStatus').textContent = text;
  $('#recDot').className = 'rec-dot' + (dot ? ' ' + dot : '');
}
const fmtTime = ms => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
const busy = async (btn, fn) => {
  btn.disabled = true;
  try { await fn(); } catch (e) { console.error(e); toast(e.message, 'error'); } finally { btn.disabled = false; }
};

setInterval(() => {
  try { $('#stageUrl').textContent = frame.contentWindow.location.hash || ''; } catch { /* 跨域时忽略 */ }
}, 500);

// ---------- 配置考题 ----------
const draft = { id: null, scenario: null, dirty: false };
const openEdits = new Set();
const locator = new Layer();
let snapping = false;

const recorder = new Recorder({
  onChange: steps => {
    draft.dirty = true;
    renderSteps(steps);
    // 首次 Alt 采集时也自动拍一次初始场景（Alt 采集不会改变页面状态）
    if (steps.length && !draft.scenario && !snapping) takeSnapshot(true);
  },
  onToast: msg => toast(msg),
});

async function takeSnapshot(silent = false) {
  snapping = true;
  try {
    draft.scenario = await snapshotScenario(frame);
    renderScene();
    if (!silent) toast('已把当前页面和数据设为题目的初始场景');
  } catch (e) { toast('拍摄初始场景失败：' + e.message, 'error'); }
  finally { snapping = false; }
}

function renderScene() {
  const sc = draft.scenario;
  $('#sceneInfo').textContent = sc
    ? `初始场景：${sc.url.replace(/^.*\//, '')} · ${new Date(sc.takenAt).toLocaleTimeString()}`
    : '初始场景：未拍摄（开始录制时自动拍摄）';
}

function renderRecState() {
  const on = recorder.recording;
  const b = $('#btnRec');
  b.textContent = on ? '■ 停止录制' : '● 开始录制';
  b.classList.toggle('on', on);
  setStage(on ? '录制中：直接操作设备页面，步骤会自动记录' : '配置模式：Alt+单击 采集元素', on ? 'on' : '');
}

const qualityTip = { good: '可稳定定位', warn: '存在相似元素', bad: '定位不稳定，建议重选' };

function stepEditor(s) {
  const rows = [];
  rows.push(`<label>文字匹配</label><select data-f="textMode">
      <option value="exact"${s.fp.textMode !== 'ignore' ? ' selected' : ''}>按文字匹配</option>
      <option value="ignore"${s.fp.textMode === 'ignore' ? ' selected' : ''}>忽略文字（文字会变化时）</option></select>`);
  if (s.action === 'slider') {
    rows.push(`<label>目标值</label><input type="number" data-f="to" value="${s.value.to}">`);
    rows.push(`<label>允许误差 ±</label><input type="number" min="0" data-f="tol" value="${s.value.tol}">`);
  }
  if (s.action === 'input') {
    rows.push(`<label>判定方式</label><select data-f="mode">
      <option value="exact"${s.value.mode === 'exact' ? ' selected' : ''}>必须等于期望值</option>
      <option value="any"${s.value.mode === 'any' ? ' selected' : ''}>填写任意非空值</option></select>`);
    rows.push(`<label>期望值</label><input data-f="expect" value="${h(s.value.expect)}">`);
  }
  if (s.action === 'dnd') rows.push(`<label>放置目标</label><span>「${h(s.drop?.text || '无文字')}」 <button class="link" data-op="repick-drop">重选</button></span>`);
  rows.push(`<div class="full"><button class="link" data-op="repick">重选元素</button>
    <span class="muted" title="${h(s.fp.selector)}">${h(s.fp.selector).slice(0, 60)}</span></div>`);
  return rows.join('');
}

function renderSteps(steps) {
  $('#stepsEmpty').classList.toggle('hidden', steps.length > 0);
  const n = steps.filter(s => s.role === 'target').length;
  $('#stepCount').textContent = steps.length ? `${n} 个考点 / 共 ${steps.length} 步` : '';
  let no = 0;
  $('#stepList').innerHTML = steps.map(s => {
    const target = s.role === 'target';
    const path = s.fp.path?.length ? s.fp.path.join(' › ') : '';
    const extra = [path, s.inferred ? '自动推断' : '', s.fp.textMode === 'ignore' ? '忽略文字' : ''].filter(Boolean).join(' · ');
    return `<li class="step ${target ? 'target' : 'pre'} q-${s.quality || 'none'}" data-id="${s.id}">
      <div class="step-main">
        <span class="idx">${target ? ++no : '·'}</span>
        <span class="act" title="${ACTIONS[s.action]?.name}">${ACTIONS[s.action]?.icon || '?'}</span>
        <div class="desc"><div class="t">${h(describeStep(s))}<i class="q" title="${qualityTip[s.quality] || ''}"></i></div>
          ${extra ? `<div class="path">${h(extra)}</div>` : ''}</div>
        <button class="chip" data-op="role" title="切换：考点（判分）/ 前置（仅提示）">${target ? '考点' : '前置'}</button>
      </div>
      <div class="step-ops">
        <button data-op="locate">🎯 定位</button><button data-op="edit">✎ 编辑</button>
        <button data-op="up">↑</button><button data-op="down">↓</button><button data-op="del" class="del">删除</button>
      </div>
      ${openEdits.has(s.id) ? `<div class="step-edit">${stepEditor(s)}</div>` : ''}
    </li>`;
  }).join('');
}

function locate(step) {
  const r = resolve(step.fp);
  if (!r) return toast('当前页面找不到该元素（可能在其他页面或菜单里）', 'error');
  r.el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  locator.flash(r.el, r.visible ? 'ok' : 'err', r.visible ? `匹配分 ${r.score}${r.ambiguous ? '，有相似元素' : ''}` : '已找到，但当前不可见', 1600);
  if (step.drop) {
    const d = resolve(step.drop);
    if (d) locator.flash(d.el, 'drop', '放置目标', 1600);
  }
}

$('#stepList').addEventListener('click', e => {
  const op = e.target.closest('[data-op]')?.dataset.op;
  const id = e.target.closest('.step')?.dataset.id;
  const s = recorder.steps.find(x => x.id === id);
  if (!op || !s) return;
  switch (op) {
    case 'role': recorder.update(id, { role: s.role === 'target' ? 'pre' : 'target' }); break;
    case 'locate': locate(s); break;
    case 'edit': openEdits.has(id) ? openEdits.delete(id) : openEdits.add(id); renderSteps(recorder.steps); break;
    case 'up': recorder.move(id, -1); break;
    case 'down': recorder.move(id, 1); break;
    case 'del': recorder.remove(id); break;
    case 'repick': recorder.repick(id, 'fp'); break;
    case 'repick-drop': recorder.repick(id, 'drop'); break;
  }
});

$('#stepList').addEventListener('change', e => {
  const f = e.target.dataset.f;
  const id = e.target.closest('.step')?.dataset.id;
  if (!f || !id) return;
  const v = e.target.value;
  if (f === 'textMode') recorder.update(id, { fp: { textMode: v } });
  else if (f === 'to' || f === 'tol') recorder.update(id, { value: { [f]: Number(v) } });
  else recorder.update(id, { value: { [f]: v } });
});

$('#btnRec').onclick = () => busy($('#btnRec'), async () => {
  if (!recorder.recording && !draft.scenario) await takeSnapshot();
  recorder.setRecording(!recorder.recording);
  renderRecState();
});
$('#btnSnap').onclick = () => takeSnapshot();
$('#btnRestore').onclick = () => busy($('#btnRestore'), async () => {
  if (!draft.scenario) return toast('还没有初始场景', 'error');
  await loadScenario(frame, draft.scenario);
  toast('已恢复到初始场景');
});
$('#btnClear').onclick = () => { if (recorder.steps.length && confirm('确定清空所有步骤？')) recorder.clear(); };

function collectDraft() {
  const title = $('#qTitle').value.trim();
  if (!title) { $('#qTitle').focus(); throw new Error('请填写题目名称'); }
  if (!recorder.steps.some(s => s.role === 'target')) throw new Error('至少需要一个“考点”步骤');
  if (!draft.scenario) throw new Error('缺少初始场景');
  draft.id ||= uid();
  return { id: draft.id, title, desc: $('#qDesc').value.trim(), scenario: draft.scenario, steps: recorder.steps, updatedAt: Date.now() };
}

$('#btnSave').onclick = () => busy($('#btnSave'), async () => {
  store.save(collectDraft());
  draft.dirty = false;
  renderQList();
  toast('题目已保存');
});

$('#btnTry').onclick = () => busy($('#btnTry'), async () => {
  const q = collectDraft();
  store.save(q);
  draft.dirty = false;
  renderQList();
  switchTab('exam');
  $('#examSelect').value = q.id;
  $('input[name=mode][value=practice]').checked = true;
  await startExam();
});

function resetDraft() {
  draft.id = null;
  draft.scenario = null;
  $('#qTitle').value = $('#qDesc').value = '';
  openEdits.clear();
  recorder.setRecording(false);
  recorder.clear();
  draft.dirty = false;
  renderScene(); renderRecState(); renderQList();
}
$('#btnNew').onclick = () => {
  if (draft.dirty && recorder.steps.length && !confirm('放弃当前未保存的步骤，新建题目？')) return;
  resetDraft();
};

async function editQuestion(q) {
  draft.id = q.id;
  draft.scenario = q.scenario;
  $('#qTitle').value = q.title;
  $('#qDesc').value = q.desc || '';
  openEdits.clear();
  recorder.load(q.steps);
  draft.dirty = false;
  renderScene(); renderQList();
  await loadScenario(frame, q.scenario);
  toast('已载入题目，并恢复到它的初始场景');
}

function renderQList() {
  const list = store.all();
  $('#qList').innerHTML = list.length ? list.map(q => `<li data-id="${q.id}" class="${q.id === draft.id ? 'editing' : ''}">
      <span class="qt">${h(q.title)}<small>${q.steps.filter(s => s.role === 'target').length} 个考点</small></span>
      <button class="link" data-op="edit">编辑</button><button class="link" data-op="play">练习</button>
      <button class="link" data-op="export">导出</button><button class="link danger" data-op="del">删除</button></li>`).join('')
    : '<li class="muted">暂无题目</li>';
  const sel = $('#examSelect');
  const cur = sel.value;
  sel.innerHTML = list.map(q => `<option value="${q.id}">${h(q.title)}</option>`).join('') || '<option value="">（题库为空）</option>';
  if (list.some(q => q.id === cur)) sel.value = cur;
}

$('#qList').addEventListener('click', e => {
  const op = e.target.closest('[data-op]')?.dataset.op;
  const q = store.get(e.target.closest('li')?.dataset.id);
  if (!op || !q) return;
  if (op === 'edit') busy(e.target, () => editQuestion(q));
  if (op === 'play') { switchTab('exam'); $('#examSelect').value = q.id; }
  if (op === 'export') {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(q, null, 2)], { type: 'application/json' }));
    a.download = `${q.title}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }
  if (op === 'del' && confirm(`删除题目「${q.title}」？`)) {
    store.remove(q.id);
    if (draft.id === q.id) draft.id = null;
    renderQList();
  }
});

$('#fileImport').addEventListener('change', async e => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try {
    const q = JSON.parse(await f.text());
    if (!q.id || !Array.isArray(q.steps)) throw new Error('文件格式不正确');
    store.save(q);
    renderQList();
    toast('已导入：' + q.title);
  } catch (err) { toast('导入失败：' + err.message, 'error'); }
});

// ---------- 练习 / 考试 ----------
let player = null;
let clock = 0;

function stopExam() {
  player?.stop();
  player = null;
  clearInterval(clock);
}

function renderExamSteps(q, mode, cur) {
  const targets = q.steps.filter(s => s.role === 'target');
  $('#examSteps').innerHTML = mode === 'exam' ? '' : targets.map((s, i) => `
    <li class="step ${i < cur ? 'done' : i === cur ? 'current' : 'pending'}">
      <div class="step-main"><span class="idx">${i < cur ? '✓' : i + 1}</span>
      <span class="act">${ACTIONS[s.action]?.icon}</span><div class="desc"><div class="t">${h(describeStep(s))}</div></div></div></li>`).join('');
}

function feedback(msg, level) {
  const f = $('#feedback');
  f.textContent = msg;
  f.className = 'feedback ' + level;
}

async function startExam() {
  const q = store.get($('#examSelect').value);
  if (!q) return toast('请先选择题目', 'error');
  const mode = $('input[name=mode]:checked').value;
  stopExam();
  $('#resultCard').classList.add('hidden');
  $('#examInfo').classList.remove('hidden');
  $('#examTitle').textContent = q.title;
  $('#examDesc').textContent = q.desc || (mode === 'exam' ? '按题目要求完成操作' : '');
  feedback('', '');
  setStage('正在恢复初始场景…');
  await loadScenario(frame, q.scenario);
  const t0 = Date.now();
  player = new Player(q, {
    mode,
    onProgress: ({ cur, total, wrong }) => {
      $('#stProg').textContent = mode === 'exam' ? '—' : `${cur}/${total}`;
      $('#progBar').style.width = mode === 'exam' ? '0' : `${cur / total * 100}%`;
      $('#stWrong').textContent = mode === 'exam' ? '—' : wrong;
      renderExamSteps(q, mode, cur);
    },
    onFeedback: feedback,
    onLost: step => {
      if (mode !== 'practice') return;
      const where = step.fp.path?.length ? `，它位于：${step.fp.path.join(' › ')}` : '';
      feedback(`当前页面看不到「${step.fp.text || '目标'}」${where}。需要先进入对应页面或展开菜单。`, 'warn');
    },
    onDone: ({ wrong, ms, total }) => {
      clearInterval(clock);
      player = null;
      const score = Math.max(0, 100 - wrong * 10);
      setStage('已完成', '');
      $('#resultCard').classList.remove('hidden');
      $('#resultCard').innerHTML = `<div class="score">${score} 分</div>
        <p>完成 ${total} 个考点，误操作 ${wrong} 次，用时 ${fmtTime(ms)}</p>
        <button class="btn primary" id="btnAgain">再来一次</button>`;
      $('#btnAgain').onclick = () => startExam();
      feedback('🎉 全部完成！', 'ok');
    },
  });
  player.start();
  clock = setInterval(() => { $('#stTime').textContent = fmtTime(Date.now() - t0); }, 1000);
  $('#stTime').textContent = '0:00';
  setStage(mode === 'practice' ? '练习中：按高亮提示操作' : '考试中', 'play');
}

$('#btnStart').onclick = () => busy($('#btnStart'), startExam);
$('#btnStop').onclick = () => { stopExam(); setStage('已结束'); feedback('已结束', 'warn'); };

// ---------- 标签切换 ----------
function switchTab(tab) {
  $$('.tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  $('#panelAdmin').classList.toggle('hidden', tab !== 'admin');
  $('#panelExam').classList.toggle('hidden', tab !== 'exam');
  if (tab === 'admin') {
    stopExam();
    recorder.start();
    renderRecState();
  } else {
    recorder.setRecording(false);
    recorder.stop();
    renderRecState();
    setStage('选择题目后点击“开始”');
  }
}
$$('.tabs button').forEach(b => { b.onclick = () => switchTab(b.dataset.tab); });

$('#btnFactory').onclick = () => busy($('#btnFactory'), async () => {
  if (!confirm('把模拟设备的数据恢复到出厂状态？（不影响题库）')) return;
  await swRequest({ type: 'sim:reset' });
  await reloadDevice(frame, 'device.html#/preview');
  toast('设备数据已恢复出厂');
});

// ---------- 启动 ----------
async function boot() {
  if (!('serviceWorker' in navigator)) {
    setStage('当前环境不支持 Service Worker，请用 http://localhost 打开');
    return;
  }
  await navigator.serviceWorker.register('./sw.js');
  if (!navigator.serviceWorker.controller) {
    // 首次安装时 SW 通过 clients.claim() 接管；强制刷新（Shift+F5）会绕过 SW，此时重新加载一次
    const ok = await Promise.race([
      new Promise(r => navigator.serviceWorker.addEventListener('controllerchange', () => r(true), { once: true })),
      new Promise(r => setTimeout(() => r(false), 3000)),
    ]);
    if (!ok) { location.reload(); return; }
  }
  await reloadDevice(frame, 'device.html#/preview');
  renderScene();
  renderSteps(recorder.steps);
  renderQList();
  switchTab('admin');
}
boot().catch(e => { console.error(e); setStage('启动失败：' + e.message); });

// 端到端测试：headless Chrome + CDP，用真实鼠标事件走一遍“录制 → 保存 → 练习”
// 用法：node e2e.mjs http://localhost:5173/
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const URL_ = process.argv[2] || 'http://localhost:5173/';
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 9333;

import { writeFileSync } from 'node:fs';
async function shot(name) {
  const { data } = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(new URL(name + '.png', import.meta.url), Buffer.from(data, 'base64'));
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'cdp-'))}`,
  '--window-size=1400,900', '--no-first-run', 'about:blank',
], { stdio: 'ignore' });

let ws, seq = 0;
const pending = new Map();
const listeners = [];
function send(method, params = {}) {
  const id = ++seq;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res, rej) => {
    pending.set(id, { res, rej, method });
    setTimeout(() => { if (pending.delete(id)) rej(new Error('CDP 超时：' + method + ' ' + (params.type || ''))); }, 5000);
  });
}
async function connect() {
  for (let i = 0; i < 50; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
      const page = list.find(t => t.type === 'page');
      if (page) {
        ws = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise(r => ws.addEventListener('open', r, { once: true }));
        ws.addEventListener('message', ev => {
          const m = JSON.parse(ev.data);
          if (m.id && pending.has(m.id)) {
            const p = pending.get(m.id); pending.delete(m.id);
            m.error ? p.rej(new Error(p.method + ': ' + m.error.message)) : p.res(m.result);
          } else if (m.method) listeners.forEach(l => l(m));
        });
        return;
      }
    } catch { /* 等待启动 */ }
    await sleep(200);
  }
  throw new Error('无法连接 Chrome');
}

async function evaluate(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error('eval: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result.value;
}
async function waitFor(expr, ms = 8000, label = expr) {
  const t = Date.now();
  while (Date.now() - t < ms) {
    try { const v = await evaluate(expr); if (v) return v; } catch { /* 页面切换中 */ }
    await sleep(100);
  }
  throw new Error('等待超时：' + label);
}

// 设备页面中元素中心点（顶层坐标）
const pos = (sel, fx = 0.5, fy = 0.5) => evaluate(`(() => {
  const f = document.getElementById('device'); const el = f.contentDocument.querySelector(${JSON.stringify(sel)});
  if (!el) return null; const fr = f.getBoundingClientRect(), r = el.getBoundingClientRect();
  return { x: fr.left + f.clientLeft + r.left + r.width * ${fx}, y: fr.top + f.clientTop + r.top + r.height * ${fy} };
})()`);

const mouse = (type, p, extra = {}) => send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', ...extra });
async function moveTo(p, steps = 5) {
  for (let i = 1; i <= steps; i++) await mouse('mouseMoved', p, { button: 'none' });
  await sleep(50);
}
async function click(p, count = 1) {
  await moveTo(p);
  await mouse('mousePressed', p, { clickCount: count, buttons: 1 });
  await mouse('mouseReleased', p, { clickCount: count });
  await sleep(150);
}
async function dblclick(p) { await click(p, 1); await click(p, 2); }
async function dragSlider(from, to) {
  await moveTo(from);
  await mouse('mousePressed', from, { clickCount: 1, buttons: 1 });
  for (let i = 1; i <= 10; i++) {
    await mouse('mouseMoved', { x: from.x + (to.x - from.x) * i / 10, y: from.y }, { buttons: 1 });
    await sleep(15);
  }
  await mouse('mouseReleased', to, { clickCount: 1 });
  await sleep(300);
}
// HTML5 原生拖放：拦截拖拽后用 dispatchDragEvent 投放
async function nativeDrag(from, to) {
  await send('Input.setInterceptDrags', { enabled: true });
  const got = new Promise(r => listeners.push(m => { if (m.method === 'Input.dragIntercepted') r(m.params.data); }));
  await moveTo(from);
  await mouse('mousePressed', from, { clickCount: 1, buttons: 1 });
  for (let i = 1; i <= 8; i++) await mouse('mouseMoved', { x: from.x + (to.x - from.x) * i / 8, y: from.y + (to.y - from.y) * i / 8 }, { buttons: 1 });
  const data = await Promise.race([got, sleep(3000).then(() => null)]);
  if (!data) throw new Error('未拦截到拖拽');
  for (const type of ['dragEnter', 'dragOver', 'drop']) await send('Input.dispatchDragEvent', { type, x: to.x, y: to.y, data });
  await mouse('mouseReleased', to, { clickCount: 1 });
  await send('Input.setInterceptDrags', { enabled: false });
  await sleep(300);
}

const steps = () => evaluate(`[...document.querySelectorAll('#stepList .step')].map(li => li.querySelector('.chip').textContent + ' | ' + li.querySelector('.t').textContent)`);
const boxes = () => evaluate(`[...document.querySelectorAll('body > div')].filter(d => d.shadowRoot)
  .flatMap(d => [...d.shadowRoot.querySelectorAll('.box,.marker')]).filter(b => b.style.display === 'block')
  .map(b => b.className + ':' + b.textContent)`);
const status = () => evaluate(`({ prog: document.querySelector('#stProg').textContent, wrong: document.querySelector('#stWrong').textContent, fb: document.querySelector('#feedback').textContent })`);

function check(cond, msg) { console.log((cond ? '  ✔ ' : '  ✘ ') + msg); if (!cond) process.exitCode = 1; }

try {
  await connect();
  await send('Page.enable');
  await send('Runtime.enable');
  listeners.push(m => { if (m.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true }); });
  listeners.push(m => {
    if (m.method === 'Runtime.exceptionThrown') console.log('  [页面异常]', m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') console.log('  [console.error]', m.params.args.map(a => a.value ?? a.description).join(' '));
  });
  await send('Page.navigate', { url: URL_ });
  await waitFor(`document.querySelector('#stageStatus')?.textContent.includes('配置模式')`, 15000, '模拟器启动');
  await waitFor(`document.getElementById('device').contentDocument?.querySelector('.cam')`, 8000, '预览页加载');
  console.log('启动 OK');

  // ===== 题目 1：录制 悬停菜单 + 滑块 + 保存 =====
  console.log('\n[录制] 悬停菜单 → 图像设置 → 拖动亮度 → 保存');
  await evaluate(`document.querySelector('#btnRec').click()`);
  await waitFor(`document.querySelector('#btnRec').classList.contains('on')`);
  await moveTo(await pos('.nav-trigger'));
  await waitFor(`getComputedStyle(document.getElementById('device').contentDocument.querySelector('.nav .dropdown')).display === 'block'`, 3000, '下拉菜单出现');
  await click(await pos('a[data-route="/image"]'));
  await waitFor(`document.getElementById('device').contentDocument.querySelector('[data-key=brightness] [role=slider]')`, 5000, '图像页加载');
  await sleep(200);
  const handle = await pos('[data-key=brightness] [role=slider]');
  const target80 = await pos('[data-key=brightness] .el-slider__runway', 0.8);
  await dragSlider(handle, target80);
  const v = await evaluate(`document.getElementById('device').contentDocument.querySelector('[data-key=brightness] [role=slider]').getAttribute('aria-valuenow')`);
  console.log('  亮度值 =', v);
  await click(await pos('[data-act=save]'));
  await sleep(400);
  await evaluate(`document.querySelector('#btnRec').click()`);
  let s = await steps();
  console.log('  步骤：', s);
  check(s.length === 4, '共 4 步（悬停前置 + 单击 + 调节 + 保存）');
  check(s[0]?.startsWith('前置') && s[0].includes('配置'), '自动推断出“悬停 配置”前置步骤');
  check(s[2]?.includes('调到 80'), '滑块步骤目标值 80');

  await evaluate(`document.querySelector('#qTitle').value = '亮度调到80并保存'`);
  await evaluate(`document.querySelector('#btnSave').click()`);
  await waitFor(`document.querySelectorAll('#qList li[data-id]').length === 1`, 3000, '保存题目');
  console.log('  题目已保存');

  // ===== 练习 题目 1 =====
  console.log('\n[练习] 题目 1');
  await evaluate(`document.querySelector('[data-tab=exam]').click()`);
  await evaluate(`document.querySelector('#btnStart').click()`);
  await waitFor(`document.querySelector('#stProg').textContent === '0/3'`, 8000, '练习开始');
  await waitFor(`document.getElementById('device').contentDocument?.querySelector('.cam')`, 8000, '场景恢复到预览页');
  await moveTo({ x: 5, y: 5 }); // 鼠标移开，菜单收起
  await sleep(400);
  let b = await boxes();
  console.log('  高亮：', b);
  check(b.some(x => x.includes('hint') && x.includes('先把鼠标移到这里')), '目标不可见时提示“先把鼠标移到 配置”');
  await shot('shot-hint');
  await moveTo(await pos('.nav-trigger'));
  await sleep(400);
  b = await boxes();
  check(b.some(x => x.includes('target') && x.includes('单击这里')), '悬停后目标出现并高亮');
  // 先点错一次
  await click(await pos('a[data-route="/network"]'));
  let st = await status();
  check(st.wrong === '1', '点错计 1 次误操作');
  await waitFor(`document.getElementById('device').contentDocument.querySelector('[name=ip]')`, 5000, '进入网络页');
  await moveTo({ x: 5, y: 5 });
  await moveTo(await pos('.nav-trigger'));
  await sleep(300);
  await click(await pos('a[data-route="/image"]'));
  await waitFor(`document.querySelector('#stProg').textContent === '1/3'`, 3000, '第 1 步通过');
  await waitFor(`document.getElementById('device').contentDocument.querySelector('[data-key=brightness] [role=slider]')`, 5000);
  await sleep(400);
  b = await boxes();
  check(b.some(x => x.includes('marker') && x.includes('目标 80')), '滑块上显示目标位置标记');
  await shot('shot-slider');
  // 先拖到 40（不达标）
  await dragSlider(await pos('[data-key=brightness] [role=slider]'), await pos('[data-key=brightness] .el-slider__runway', 0.4));
  await sleep(300);
  st = await status();
  check(st.prog === '1/3' && st.fb.includes('目标 80'), '拖到 40 不通过并提示当前值：' + st.fb);
  await dragSlider(await pos('[data-key=brightness] [role=slider]'), await pos('[data-key=brightness] .el-slider__runway', 0.81));
  await waitFor(`document.querySelector('#stProg').textContent === '2/3'`, 3000, '滑块步骤通过');
  await click(await pos('[data-act=save]'));
  await waitFor(`!document.querySelector('#resultCard').classList.contains('hidden')`, 3000, '完成');
  const result = await evaluate(`document.querySelector('#resultCard').textContent.replace(/\\s+/g, ' ')`);
  console.log('  结果：', result);
  check(result.includes('90 分'), '得分 90（误操作 1 次）');

  // ===== 题目 2：双击 + 原生拖放 + Alt 采集 =====
  console.log('\n[录制] 双击通道 + 拖放到窗口3 + Alt 采集');
  await evaluate(`document.querySelector('[data-tab=admin]').click()`);
  await evaluate(`document.querySelector('#btnNew').click()`);
  await evaluate(`document.getElementById('device').contentWindow.location.hash = '#/preview'`);
  await waitFor(`document.getElementById('device').contentDocument.querySelector('.cam')`, 5000);
  await sleep(300);
  await evaluate(`document.querySelector('#btnRec').click()`);
  await waitFor(`document.querySelector('#btnRec').classList.contains('on')`);
  await dblclick(await pos('.cam[data-id="2"]'));
  console.log('  双击完成');
  await sleep(300);
  await nativeDrag(await pos('.cam[data-id="1"]'), await pos('.cell[data-index="3"]'));
  console.log('  拖放完成');
  await evaluate(`document.querySelector('#btnRec').click()`);
  // Alt+单击 窗口4 → 选择器 → 双击考点
  const c4 = await pos('.cell[data-index="4"]');
  await moveTo(c4);
  await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Alt', code: 'AltLeft', modifiers: 1, windowsVirtualKeyCode: 18 });
  await mouse('mousePressed', c4, { clickCount: 1, modifiers: 1, buttons: 1 });
  await mouse('mouseReleased', c4, { clickCount: 1, modifiers: 1 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Alt', code: 'AltLeft', windowsVirtualKeyCode: 18 });
  await sleep(300);
  const picker = await evaluate(`[...document.querySelectorAll('body > div')].map(d => d.shadowRoot?.querySelector('.popup')).find(p => p && p.style.display === 'block')?.textContent.replace(/\\s+/g,' ')`);
  console.log('  选择器：', picker);
  await shot('shot-picker');
  check(!!picker && picker.includes('双击考点'), 'Alt+单击 弹出采集选择器');
  await evaluate(`[...document.querySelectorAll('body > div')].map(d => d.shadowRoot?.querySelector('.popup')).find(p => p && p.style.display === 'block').querySelector('[data-k=dblclick]').click()`);
  const cellsAfter = await evaluate(`document.getElementById('device').contentDocument.querySelector('.cell[data-index="4"]').textContent`);
  check(!cellsAfter.includes('大门口') && !cellsAfter.includes('停车场'), 'Alt 采集没有触发页面操作');
  s = await steps();
  console.log('  步骤：', s);
  check(s.length === 3 && s[0].includes('双击') && s[1].includes('拖到') && s[2].includes('双击') && s[2].includes('窗口4'), '记录到 双击 / 拖放 / Alt 采集双击（选中整个窗口4）');
  await shot('shot-steps');
  // 删掉第 3 步，保存
  await evaluate(`document.querySelectorAll('#stepList .step')[2].querySelector('[data-op=del]').click()`);
  await evaluate(`document.querySelector('#qTitle').value = '双击和拖放'`);
  await evaluate(`document.querySelector('#btnSave').click()`);
  await sleep(200);

  console.log('\n[练习] 题目 2');
  await evaluate(`document.querySelector('[data-tab=exam]').click()`);
  await evaluate(`document.querySelector('#examSelect').value = [...document.querySelectorAll('#examSelect option')].find(o => o.textContent === '双击和拖放').value`);
  await evaluate(`document.querySelector('#btnStart').click()`);
  await waitFor(`document.querySelector('#stProg').textContent === '0/2'`, 8000, '练习开始');
  await waitFor(`document.getElementById('device').contentDocument?.querySelector('.cam')`, 8000);
  await sleep(400);
  b = await boxes();
  check(b.some(x => x.includes('双击这里')), '提示“双击这里”');
  await click(await pos('.cam[data-id="2"]'));
  st = await status();
  check(st.prog === '0/2' && st.wrong === '0', '单击不算完成、也不算误操作');
  await dblclick(await pos('.cam[data-id="2"]'));
  await waitFor(`document.querySelector('#stProg').textContent === '1/2'`, 3000, '双击通过');
  await sleep(300);
  b = await boxes();
  check(b.some(x => x.includes('drop') && x.includes('放到这里')), '拖放提示：起点 + “放到这里”');
  await shot('shot-dnd');
  await nativeDrag(await pos('.cam[data-id="1"]'), await pos('.cell[data-index="3"]'));
  await waitFor(`!document.querySelector('#resultCard').classList.contains('hidden')`, 3000, '拖放通过并完成');
  console.log('  结果：', await evaluate(`document.querySelector('#resultCard .score').textContent`));
  check(true, '题目 2 完成');
} catch (e) {
  console.error('测试失败：', e.message);
  process.exitCode = 1;
} finally {
  ws?.close();
  chrome.kill();
}

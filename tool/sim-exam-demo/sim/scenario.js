// 初始场景：题目开始时的 mock 数据 + 设备页面地址。
// 采集开始时拍快照，考生开始做题时恢复，保证“采集时的页面”和“考试时的页面”一致。
import { allWindows, framePath, winByPath } from './frames.js';

export function swRequest(msg, timeout = 3000) {
  const sw = navigator.serviceWorker?.controller;
  if (!sw) return Promise.reject(new Error('Service Worker 尚未接管页面'));
  return new Promise((resolve, reject) => {
    const ch = new MessageChannel();
    const t = setTimeout(() => reject(new Error('Service Worker 响应超时')), timeout);
    ch.port1.onmessage = e => {
      clearTimeout(t);
      e.data?.error ? reject(new Error(e.data.error)) : resolve(e.data);
    };
    sw.postMessage(msg, [ch.port2]);
  });
}

const stripBust = url => url.replace(/([?&])_r=\d+&?/, '$1').replace(/[?&]$/, '');
const urlOf = w => stripBust(w.location.pathname + w.location.search) + w.location.hash;

export async function snapshotScenario(frameEl) {
  const root = frameEl.contentWindow;
  return {
    takenAt: Date.now(),
    url: urlOf(root),
    frames: allWindows(root).slice(1).map(w => ({ path: framePath(w), url: urlOf(w) })),
    mock: await swRequest({ type: 'sim:snapshot' }),
  };
}

const loaded = frameEl => new Promise(r => frameEl.addEventListener('load', r, { once: true }));

export async function loadScenario(frameEl, sc) {
  if (!sc) return;
  if (sc.mock !== undefined) await swRequest({ type: 'sim:restore', state: sc.mock });
  // 加时间戳参数强制整页重载（只改 hash 时浏览器不会重载）
  const u = new URL(sc.url, frameEl.ownerDocument.baseURI);
  u.searchParams.set('_r', Date.now());
  const done = loaded(frameEl);
  frameEl.src = u.href;
  await done;
  for (const f of sc.frames || []) {
    const w = winByPath(f.path);
    if (w && urlOf(w) !== f.url) { w.location.replace(f.url); }
  }
}

export async function reloadDevice(frameEl, url) {
  const u = new URL(url ?? urlOf(frameEl.contentWindow), frameEl.ownerDocument.baseURI);
  u.searchParams.set('_r', Date.now());
  const done = loaded(frameEl);
  frameEl.src = u.href;
  await done;
}

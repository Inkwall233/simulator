// 多窗口支持：设备页面运行在 iframe 中，内部还可能有 frameset/iframe。
// 所有模块都运行在“壳”页面（模拟器外框）里，通过同源访问设备页面。

let ROOT = null; // 设备页面所在窗口（iframe.contentWindow）
export const setRoot = w => { ROOT = w; };
export const getRoot = () => ROOT || window;

function childWindows(w) {
  const out = [];
  let n = 0;
  try { n = w.frames.length; } catch { return out; }
  for (let i = 0; i < n; i++) {
    const f = w.frames[i];
    try { void f.document; out.push(f); } catch { /* 跨域 frame 无法访问 */ }
  }
  return out;
}

export function allWindows(root = getRoot()) {
  try { void root.document; } catch { return []; }
  return [root, ...childWindows(root).flatMap(w => allWindows(w))];
}

function segOf(w) {
  const fe = w.frameElement;
  if (fe?.name) return fe.name;
  if (fe?.id) return '#' + fe.id;
  const p = w.parent;
  for (let i = 0; i < p.frames.length; i++) if (p.frames[i] === w) return String(i);
  return '?';
}

// 窗口相对 ROOT 的路径，如 ["main", "0"]
export function framePath(w) {
  const root = getRoot();
  const p = [];
  while (w && w !== root && w !== w.parent) { p.unshift(segOf(w)); w = w.parent; }
  return p;
}

export function winByPath(path = [], root = getRoot()) {
  let w = root;
  for (const seg of path) {
    w = childWindows(w).find(f => segOf(f) === seg);
    if (!w) return null;
  }
  return w;
}

// 元素在壳窗口坐标系下的矩形，并裁剪到各级 frame 的可视区域内
export function absRect(el) {
  const r = el.getBoundingClientRect();
  let left = r.left, top = r.top, right = r.right, bottom = r.bottom;
  for (let w = el.ownerDocument.defaultView; w && w !== window; w = w.parent) {
    const fe = w.frameElement;
    if (!fe) break;
    // 先裁剪到当前 frame 视口
    left = Math.max(left, 0); top = Math.max(top, 0);
    right = Math.min(right, fe.clientWidth); bottom = Math.min(bottom, fe.clientHeight);
    const fr = fe.getBoundingClientRect();
    const dx = fr.left + fe.clientLeft, dy = fr.top + fe.clientTop;
    left += dx; right += dx; top += dy; bottom += dy;
  }
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

// 持续发现新文档（iframe 跳转、frameset 加载后都会产生新 document）
export function watchDocuments(onDoc, interval = 300) {
  const seen = new WeakSet();
  const scan = () => {
    for (const w of allWindows()) {
      const d = w.document;
      if (d && !seen.has(d)) { seen.add(d); onDoc(d); }
    }
  };
  scan();
  const t = setInterval(scan, interval);
  return () => clearInterval(t);
}

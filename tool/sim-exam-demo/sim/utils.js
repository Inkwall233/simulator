// 通用工具：文字提取、稳定类名、可见性判断等
export const UI_ATTR = 'data-sim-ui';
export const FORCE_HOVER = '__sim-force-hover';

export const norm = s => (s || '').replace(/\s+/g, ' ').trim();
export const uid = () => Math.random().toString(36).slice(2, 10);
export const isEl = n => n?.nodeType === 1;
export const css = el => el.ownerDocument.defaultView.getComputedStyle(el);

// 状态类：采集时剔除，复现时这些类可能不存在
const STATE_CLASS_RE = /^(is-|has-)|(^|[-_])(active|hover|hovered|hovering|focus|focused|focus-visible|selected|current|open|opened|show|shown|visible|checked|highlight|highlighted|expanded|collapsed|on|in|disabled|dragging|dragover|drag-over|over)$/i;
// 构建工具生成的哈希类名，每次构建都会变
const HASH_CLASS_RE = /^(css|sc|jsx|emotion|svelte)-[a-z0-9]+$|^[a-z]+-[a-f0-9]{6,}$|^_[a-zA-Z0-9]{5,}$/;

export const stableClasses = el =>
  [...el.classList].filter(c => c !== FORCE_HOVER && !STATE_CLASS_RE.test(c) && !HASH_CLASS_RE.test(c));

// 弹出层容器（下拉菜单、子菜单等）
export const POPUP_SEL = 'ul,ol,[role=menu],[role=listbox],[role=tree],[role=group],.dropdown,.dropdown-menu,.submenu,.sub-menu,.el-dropdown-menu,.el-menu--popup';

// “可交互元素”：采集时从点中的子节点向上找到最近的一个
export const CLICKABLE = 'a,button,input,select,textarea,label,summary,option,[role=button],[role=link],[role=menuitem],[role=tab],[role=option],[role=treeitem],[role=checkbox],[role=radio],[role=slider],[draggable=true],[onclick],li,td';

// 放置目标的启发式规则，采集后可在面板里“重选”
export const DROP_SEL = '[data-drop],[droppable],.drop-zone,.cell,[role=gridcell],[role=listitem],td,li';

// 从点中的子节点向上找“可交互元素”：语义标签 → cursor:pointer 的祖先 → 容器类元素 → 自身
export function closestClickable(el) {
  if (!isEl(el)) return el;
  const hit = el.closest(CLICKABLE);
  if (hit) return hit;
  let ptr = null;
  for (let n = el, i = 0; n && n.tagName !== 'BODY' && i < 6; n = n.parentElement, i++) {
    if (css(n).cursor === 'pointer') ptr = n;
    else if (ptr) break;
  }
  return ptr || el.closest(DROP_SEL) || el;
}
export const closestDrop = el => (isEl(el) && el.closest(DROP_SEL)) || closestClickable(el);

function fieldLabel(el) {
  const l = el.labels?.[0]?.textContent;
  if (l) return l;
  const item = el.closest('.el-form-item,.form-item,.form-row,tr');
  return item?.querySelector('label,.el-form-item__label,th')?.textContent || '';
}

/**
 * 元素的“标签文字”。
 * 用 textContent 而不是 innerText：innerText 受显示状态影响（隐藏的子菜单文字会消失），
 * 会导致同一元素在展开/收起两种状态下得到不同文字。
 * 输入框、滑块不取值（值会变），取它的字段名。
 */
export function getLabel(el) {
  if (!isEl(el)) return '';
  const tag = el.tagName;
  if (tag === 'INPUT' && /^(button|submit|reset)$/i.test(el.type)) return norm(el.value);
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT')
    return norm(el.getAttribute('aria-label') || el.placeholder || fieldLabel(el)).slice(0, 80);
  if (el.getAttribute('role') === 'slider' || el.classList.contains('el-slider'))
    return norm(el.getAttribute('aria-label') || fieldLabel(el)).slice(0, 80);
  let text;
  if (el.querySelector(POPUP_SEL)) {
    const c = el.cloneNode(true);
    c.querySelectorAll(POPUP_SEL + ',script,style').forEach(n => n.remove());
    text = c.textContent;
  } else text = el.textContent;
  return norm(text || el.getAttribute('aria-label') || el.title).slice(0, 80);
}

export const describe = el => isEl(el)
  ? `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}「${getLabel(el).slice(0, 20) || '无文字'}」`
  : '';

function clippedOut(el, r) {
  for (let p = el.parentElement; p && p.tagName !== 'BODY'; p = p.parentElement) {
    const cs = css(p);
    const clip = v => v === 'hidden' || v === 'clip';
    if (!clip(cs.overflowX) && !clip(cs.overflowY)) continue;
    const pr = p.getBoundingClientRect();
    if (r.right <= pr.left || r.left >= pr.right || r.bottom <= pr.top || r.top >= pr.bottom) return true;
  }
  return false;
}

// 元素是否“看得见、点得到”
export function isVisible(el) {
  if (!isEl(el) || !el.isConnected) return false;
  if (el.checkVisibility) {
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
  } else {
    const cs = css(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity === 0) return false;
  }
  const r = el.getBoundingClientRect();
  if (r.width < 1 || r.height < 1) return false;
  return !clippedOut(el, r);
}

export const isOwnUI = e => e.composedPath().some(n => isEl(n) && n.hasAttribute(UI_ATTR));

export function deepElementFromPoint(doc, x, y) {
  let el = doc.elementFromPoint(x, y);
  while (el?.shadowRoot) {
    const inner = el.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === el) break;
    el = inner;
  }
  return el;
}

export const escapeHtml = s => String(s ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

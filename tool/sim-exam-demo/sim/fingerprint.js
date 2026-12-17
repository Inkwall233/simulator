// 元素指纹：采集时为元素存一组多维特征，复现时打分匹配，不依赖单一选择器
import { getLabel, stableClasses, norm, POPUP_SEL } from './utils.js';
import { framePath } from './frames.js';

const ATTRS = ['name', 'type', 'href', 'title', 'role', 'aria-label', 'placeholder', 'for', 'value',
  'draggable', 'data-id', 'data-key', 'data-index', 'data-menu', 'data-route', 'data-act', 'data-action'];
const VALUE_TYPES = /^(button|submit|reset|radio|checkbox)$/i;
export const GEN_ID_RE = /\d{3,}|^[a-f0-9-]{8,}$|^(ext|el|uid|gen|ember|react|vue|rc|mui)[-_]?\d/i;

// 弹出层的触发元素：aria-controls → 所在菜单项 → 前一个兄弟
export function popupTrigger(popup) {
  const doc = popup.ownerDocument;
  if (popup.id) {
    const id = CSS.escape(popup.id);
    const t = doc.querySelector(`[aria-controls="${id}"],[aria-owns="${id}"]`);
    if (t) return t;
  }
  const li = popup.parentElement?.closest('li,[role=menuitem],[role=treeitem]');
  if (li) return li;
  const prev = popup.previousElementSibling;
  return prev && getLabel(prev) ? prev : null;
}

function sectionLabel(n) {
  if (n.matches('li,[role=menuitem],[role=treeitem],[role=tab]')) return getLabel(n);
  if (n.matches('fieldset')) return norm(n.querySelector('legend')?.textContent);
  if (n.matches('details')) return norm(n.querySelector('summary')?.textContent);
  if (n.matches('tr')) return norm(n.cells?.[0]?.textContent);
  if (n.matches('[role=dialog],dialog,.modal,.dialog,.el-dialog'))
    return norm(n.querySelector('h1,h2,h3,h4,[class*=title]')?.textContent);
  if (n.matches(POPUP_SEL)) { const t = popupTrigger(n); return t ? getLabel(t) : ''; }
  return '';
}

// 祖先“语义路径”，如 ["配置", "系统"]，菜单类元素最稳定的特征
export function ancestorPath(el, max = 4) {
  const out = [];
  const self = getLabel(el);
  for (let n = el.parentElement; n && n.tagName !== 'BODY' && out.length < max; n = n.parentElement) {
    const full = sectionLabel(n);
    if (!full || full === self) continue;
    const t = full.slice(0, 30);
    if (t !== out[0]) out.unshift(t);
  }
  return out;
}

export function stableSelector(el) {
  const parts = [];
  for (let cur = el; cur && cur.nodeType === 1 && cur.tagName !== 'HTML'; cur = cur.parentElement) {
    if (cur.id && !GEN_ID_RE.test(cur.id)) { parts.unshift('#' + CSS.escape(cur.id)); break; }
    let seg = cur.tagName.toLowerCase();
    const cls = stableClasses(cur).slice(0, 2);
    if (cls.length) seg += cls.map(c => '.' + CSS.escape(c)).join('');
    const parent = cur.parentElement;
    if (parent && [...parent.children].filter(s => s.matches(seg)).length > 1) {
      const idx = [...parent.children].filter(s => s.tagName === cur.tagName).indexOf(cur) + 1;
      seg += `:nth-of-type(${idx})`;
    }
    parts.unshift(seg);
    if (cur.tagName === 'BODY') break;
  }
  return parts.join(' > ');
}

export function fingerprint(el) {
  const win = el.ownerDocument.defaultView;
  const r = el.getBoundingClientRect();
  const attrs = {};
  for (const a of ATTRS) {
    const v = el.getAttribute(a);
    if (v == null || v === '') continue;
    if (a === 'value' && !VALUE_TYPES.test(el.type || '')) continue;
    attrs[a] = v.slice(0, 120);
  }
  return {
    v: 1,
    tag: el.tagName.toLowerCase(),
    id: el.id && !GEN_ID_RE.test(el.id) ? el.id : null,
    text: getLabel(el),
    textMode: 'exact', // exact | ignore（文字会变化的元素可在面板里改成忽略）
    classes: stableClasses(el),
    attrs,
    path: ancestorPath(el),
    selector: stableSelector(el),
    frame: framePath(win),
    route: win.location.pathname + win.location.hash,
    rect: {
      x: +(r.left / win.innerWidth).toFixed(3), y: +(r.top / win.innerHeight).toFixed(3),
      w: Math.round(r.width), h: Math.round(r.height),
    },
  };
}

export const sameFp = (a, b) => !!a && !!b && (a.selector === b.selector ||
  (a.tag === b.tag && a.text === b.text && a.path.join('/') === b.path.join('/')));

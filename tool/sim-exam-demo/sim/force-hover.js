// 把样式表中的 :hover / :focus-within 规则复制一份成类名规则，
// 这样可以用代码“钉住”纯 CSS 的悬停菜单（采集时冻结，方便选择子菜单）
import { FORCE_HOVER } from './utils.js';

const STYLE_ID = '__sim-force-hover-style';
const HAS_PSEUDO = /:hover|:focus-within/;
const PSEUDO_G = /:hover|:focus-within/g;
const installed = new WeakSet();

function collect(rules, out) {
  for (const r of rules) {
    if (r.selectorText && HAS_PSEUDO.test(r.selectorText)) {
      out.push(`${r.selectorText.replace(PSEUDO_G, '.' + FORCE_HOVER)}{${r.style.cssText}}`);
    } else if (r.cssRules?.length) {
      const inner = [];
      collect(r.cssRules, inner);
      if (!inner.length) continue;
      if (r.media) out.push(`@media ${r.media.mediaText}{${inner.join('')}}`);
      else if (r.conditionText) out.push(`@supports ${r.conditionText}{${inner.join('')}}`);
    }
  }
}

function rebuild(doc) {
  const out = [];
  for (const sheet of doc.styleSheets) {
    if (sheet.ownerNode?.id === STYLE_ID) continue;
    try { collect(sheet.cssRules, out); } catch { /* 跨域样式表无法读取，跳过 */ }
  }
  let style = doc.getElementById(STYLE_ID);
  if (!style) {
    style = doc.createElement('style');
    style.id = STYLE_ID;
    (doc.head || doc.documentElement).append(style);
  }
  style.textContent = out.join('\n');
}

export function installForceHover(doc) {
  if (!doc?.documentElement || installed.has(doc)) return;
  installed.add(doc);
  let t = 0;
  const schedule = () => { clearTimeout(t); t = setTimeout(() => rebuild(doc), 100); };
  schedule();
  new MutationObserver(muts => {
    for (const m of muts) for (const n of m.addedNodes) {
      if (n.id === STYLE_ID) continue;
      if (n.nodeName === 'STYLE') schedule();
      if (n.nodeName === 'LINK') n.addEventListener('load', schedule, { once: true });
    }
  }).observe(doc.documentElement, { childList: true, subtree: true });
  doc.defaultView?.addEventListener('load', schedule);
}

export function forceHover(el, on = true) {
  for (let n = el; n; n = n.parentElement) n.classList.toggle(FORCE_HOVER, on);
}

export function clearForceHover(doc) {
  doc?.querySelectorAll('.' + FORCE_HOVER).forEach(n => n.classList.remove(FORCE_HOVER));
}

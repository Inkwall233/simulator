// 按指纹在当前页面中找回元素：多特征打分，优先选择可见的那个
import { getLabel, stableClasses, isVisible, CLICKABLE } from './utils.js';
import { ancestorPath } from './fingerprint.js';
import { allWindows, winByPath, getRoot } from './frames.js';

export const THRESHOLD = 40;

const textOn = fp => fp.text && fp.textMode !== 'ignore';
function textRelated(el, fp) {
  if (!textOn(fp)) return true;
  const t = getLabel(el);
  return t === fp.text || (!!t && (t.includes(fp.text) || fp.text.includes(t)));
}
const safeMatches = (el, sel) => { try { return el.matches(sel); } catch { return false; } };

export function score(el, fp) {
  let s = el.tagName.toLowerCase() === fp.tag ? 10 : -20;
  if (fp.id) s += el.id === fp.id ? 40 : -10;
  if (textOn(fp)) {
    const t = getLabel(el);
    if (t === fp.text) s += 30;
    else if (t && (t.includes(fp.text) || fp.text.includes(t))) s += 12;
    else s -= 20;
  }
  for (const [k, v] of Object.entries(fp.attrs || {})) {
    const cur = el.getAttribute(k);
    s += cur === v ? 8 : cur != null ? -6 : -3;
  }
  if (fp.classes?.length) {
    const cls = new Set(stableClasses(el));
    const hit = fp.classes.filter(c => cls.has(c)).length;
    s += Math.round(15 * hit / Math.max(fp.classes.length, cls.size));
  }
  if (fp.path?.length) {
    const p = ancestorPath(el);
    let m = 0;
    for (let i = 1; i <= fp.path.length && i <= p.length; i++) {
      if (p[p.length - i] === fp.path[fp.path.length - i]) m++; else break;
    }
    s += m * 10 - (fp.path.length - m) * 4;
  }
  if (fp.selector && safeMatches(el, fp.selector)) s += 15;
  return s;
}

function rankIn(fp, docs) {
  const pool = docs.flatMap(d => [...d.querySelectorAll(fp.tag)]);
  const quick = pool.filter(el => textRelated(el, fp) || (fp.id && el.id === fp.id) || safeMatches(el, fp.selector));
  let list = (quick.length ? quick : pool).map(el => ({ el, score: score(el, fp) }));
  // 标签名变了（如 a 变成 span）时，退回到所有可交互元素中查找
  if (!list.some(x => x.score >= THRESHOLD))
    list = docs.flatMap(d => [...d.querySelectorAll(CLICKABLE)]).map(el => ({ el, score: score(el, fp) }));
  return list.filter(x => x.score >= THRESHOLD).sort((a, b) => b.score - a.score);
}

/**
 * @returns {{el, score, visible, ambiguous} | null}
 */
export function resolve(fp) {
  if (!fp) return null;
  const w = fp.frame?.length ? winByPath(fp.frame) : getRoot();
  let docs;
  try { docs = w ? [w.document] : []; } catch { docs = []; }
  let list = docs.length ? rankIn(fp, docs) : [];
  if (!list.length) list = rankIn(fp, allWindows().map(x => x.document)); // frame 结构变了：全局再找一次
  if (!list.length) return null;
  // 分数相近时优先可见元素（例如同一菜单在收起的侧栏和顶栏各有一份）
  const top = list.filter(x => x.score >= list[0].score - 5);
  const pick = top.find(x => isVisible(x.el)) || top[0];
  const rival = list.find(x => x !== pick && !pick.el.contains(x.el) && !x.el.contains(pick.el));
  return {
    el: pick.el, score: pick.score, visible: isVisible(pick.el),
    ambiguous: !!rival && pick.score - rival.score < 10,
  };
}

// 采集质量：用刚生成的指纹反查，看能否唯一找回该元素
export function quality(el, fp) {
  const r = resolve(fp);
  if (!r || r.el !== el) return { level: 'bad', label: '无法稳定定位，请换父级/子级' };
  if (r.ambiguous) return { level: 'warn', label: '存在相似元素' };
  return { level: 'good', label: '可稳定定位' };
}

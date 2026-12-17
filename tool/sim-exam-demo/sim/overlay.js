// 高亮层：在壳页面上绘制框、标记点、箭头和交互弹窗，跟随设备页面中的元素实时移动
import { absRect } from './frames.js';
import { UI_ATTR } from './utils.js';

const STYLE = `
:host{all:initial}
.box{position:fixed;display:none;box-sizing:border-box;border-radius:6px;pointer-events:none;transition:left .08s,top .08s,width .08s,height .08s}
.box>span{position:absolute;left:-2px;bottom:100%;margin-bottom:6px;padding:3px 8px;font:12px/18px system-ui,"Microsoft YaHei",sans-serif;color:#fff;white-space:nowrap;border-radius:4px;box-shadow:0 2px 6px rgba(0,0,0,.2)}
.box.below>span{bottom:auto;top:100%;margin:6px 0 0}
.target{border:3px solid #f5222d;animation:pulse 1.2s ease-in-out infinite}
.target>span{background:#f5222d}
.hint{border:2px dashed #fa8c16;background:rgba(250,140,22,.08)}
.hint>span{background:#fa8c16}
.drop{border:3px dashed #722ed1;background:rgba(114,46,209,.08)}
.drop>span{background:#722ed1}
.pick{border:2px solid #1677ff;background:rgba(22,119,255,.12)}
.pick>span{background:#1677ff}
.ok{border:3px solid #52c41a;background:rgba(82,196,26,.15)}
.ok>span{background:#52c41a}
.err{border:3px solid #f5222d;background:rgba(245,34,45,.15)}
.err>span{background:#f5222d}
.marker{position:fixed;display:none;width:18px;height:18px;margin:-9px 0 0 -9px;border-radius:50%;border:3px solid #f5222d;background:rgba(255,255,255,.85);box-sizing:border-box;pointer-events:none;animation:pulse 1.2s infinite}
.marker>span{position:absolute;left:50%;top:22px;transform:translateX(-50%);padding:2px 6px;font:12px/16px system-ui,"Microsoft YaHei",sans-serif;color:#fff;background:#f5222d;border-radius:4px;white-space:nowrap}
svg{position:fixed;inset:0;width:100%;height:100%;pointer-events:none;overflow:visible}
line{stroke:#722ed1;stroke-width:3;stroke-dasharray:8 6;animation:dash 0.6s linear infinite}
@keyframes dash{to{stroke-dashoffset:-14}}
@keyframes pulse{50%{box-shadow:0 0 0 6px rgba(245,34,45,.25)}}
.popup{position:fixed;display:none;pointer-events:auto;min-width:240px;max-width:340px;background:#fff;border-radius:8px;box-shadow:0 8px 28px rgba(0,0,0,.22);font:13px/1.5 system-ui,"Microsoft YaHei",sans-serif;color:#222;overflow:hidden}
`;

const svgNS = 'http://www.w3.org/2000/svg';
const center = r => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });

export class Layer {
  #pools = { box: [], marker: [], arrow: [] };
  #flashes = [];
  #provider = null;
  #raf = 0;
  #popupAnchor = null;

  constructor(extraCss = '') {
    this.host = document.createElement('div');
    this.host.setAttribute(UI_ATTR, '');
    this.host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483000';
    this.root = this.host.attachShadow({ mode: 'open' });
    this.root.innerHTML = `<style>${STYLE}${extraCss}</style>
      <svg><defs><marker id="ah" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,0 L10,5 L0,10 z" fill="#722ed1"/></marker></defs><g></g></svg><div class="popup"></div>`;
    this.svg = this.root.querySelector('g');
    this.popup = this.root.querySelector('.popup');
    document.body.append(this.host);
  }

  /** provider() 每帧返回要画的图形数组 */
  draw(provider) { this.#provider = provider; this.#ensureLoop(); }
  clear() { this.#provider = null; }

  /** 短暂闪烁提示（正确/错误反馈） */
  flash(el, kind = 'ok', label = '', ms = 900) {
    this.#flashes.push({ type: 'box', el, kind, label, until: performance.now() + ms });
    this.#ensureLoop();
  }

  showPopup(anchorEl, content) {
    this.#popupAnchor = anchorEl;
    this.popup.replaceChildren(content);
    this.popup.style.display = 'block';
    this.#ensureLoop();
  }
  hidePopup() { this.#popupAnchor = null; this.popup.style.display = 'none'; this.popup.replaceChildren(); }

  destroy() { cancelAnimationFrame(this.#raf); this.host.remove(); }

  #ensureLoop() { if (!this.#raf) this.#raf = requestAnimationFrame(this.#loop); }

  #loop = () => {
    const now = performance.now();
    this.#flashes = this.#flashes.filter(f => f.until > now);
    let shapes = [];
    try { shapes = this.#provider?.() || []; } catch (e) { console.warn('[layer]', e); }
    this.#render([...shapes, ...this.#flashes]);
    this.#placePopup();
    const idle = !this.#provider && !this.#flashes.length && !this.#popupAnchor;
    this.#raf = idle ? 0 : requestAnimationFrame(this.#loop);
  };

  #node(type, i) {
    const pool = this.#pools[type];
    if (!pool[i]) {
      let n;
      if (type === 'arrow') {
        n = document.createElementNS(svgNS, 'line');
        n.setAttribute('marker-end', 'url(#ah)');
        this.svg.append(n);
      } else {
        n = document.createElement('div');
        n.append(document.createElement('span'));
        this.root.append(n);
      }
      pool[i] = n;
    }
    return pool[i];
  }

  #render(shapes) {
    const used = { box: 0, marker: 0, arrow: 0 };
    for (const s of shapes) {
      if (s.type === 'box') {
        if (!s.el?.isConnected) continue;
        const r = absRect(s.el);
        if (r.width < 1 || r.height < 1) continue;
        const n = this.#node('box', used.box++);
        const pad = s.pad ?? 3;
        n.className = `box ${s.kind || 'target'}${r.top < 30 ? ' below' : ''}`;
        Object.assign(n.style, {
          display: 'block', left: r.left - pad + 'px', top: r.top - pad + 'px',
          width: r.width + pad * 2 + 'px', height: r.height + pad * 2 + 'px',
        });
        n.firstChild.textContent = s.label || '';
        n.firstChild.style.display = s.label ? '' : 'none';
      } else if (s.type === 'marker') {
        const n = this.#node('marker', used.marker++);
        n.className = 'marker';
        Object.assign(n.style, { display: 'block', left: s.x + 'px', top: s.y + 'px' });
        n.firstChild.textContent = s.label || '';
        n.firstChild.style.display = s.label ? '' : 'none';
      } else if (s.type === 'arrow') {
        const from = s.from.nodeType ? center(absRect(s.from)) : s.from;
        const to = s.to.nodeType ? center(absRect(s.to)) : s.to;
        const n = this.#node('arrow', used.arrow++);
        n.style.display = '';
        n.setAttribute('x1', from.x); n.setAttribute('y1', from.y);
        n.setAttribute('x2', to.x); n.setAttribute('y2', to.y);
      }
    }
    for (const [type, pool] of Object.entries(this.#pools))
      pool.slice(used[type]).forEach(n => { n.style.display = 'none'; });
  }

  #placePopup() {
    const a = this.#popupAnchor;
    if (!a) return;
    if (!a.isConnected) { this.hidePopup(); return; }
    const r = absRect(a);
    const pw = this.popup.offsetWidth, ph = this.popup.offsetHeight;
    let top = r.bottom + 10;
    if (top + ph > innerHeight - 8) top = Math.max(8, r.top - ph - 10);
    const left = Math.min(Math.max(8, r.left), innerWidth - pw - 8);
    Object.assign(this.popup.style, { left: left + 'px', top: top + 'px' });
  }
}

/** 滑块上某个值对应的屏幕坐标（用于画“拖到这里”的标记点） */
export function sliderPoint(slider, ratio) {
  const r = absRect(slider.track);
  return slider.vertical
    ? { x: r.left + r.width / 2, y: r.bottom - r.height * ratio }
    : { x: r.left + r.width * ratio, y: r.top + r.height / 2 };
}

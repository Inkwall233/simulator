// 值类控件适配：el-slider / role=slider / input[type=range]
// 拖动类考点的判定不看鼠标轨迹，而看“拖完之后的值”

export function sliderOf(node) {
  const el = node?.nodeType === 1 ? node : node?.parentElement;
  if (!el) return null;
  const range = el.closest('input[type=range]');
  if (range) return rangeAdapter(range);
  const root = el.closest('.el-slider');
  const handle = el.closest('[role=slider]') || root?.querySelector('[role=slider]');
  if (!handle) return null;
  return ariaAdapter(handle, handle.closest('.el-slider') || handle.parentElement);
}

function ariaAdapter(handle, root) {
  const num = (a, d) => { const v = parseFloat(handle.getAttribute(a)); return Number.isFinite(v) ? v : d; };
  return {
    handle, root,
    track: root.querySelector('.el-slider__runway') || root,
    vertical: handle.getAttribute('aria-orientation') === 'vertical' || root.classList.contains('is-vertical'),
    get value() { return num('aria-valuenow', NaN); },
    get min() { return num('aria-valuemin', 0); },
    get max() { return num('aria-valuemax', 100); },
  };
}

function rangeAdapter(input) {
  return {
    handle: input, root: input, track: input, vertical: false,
    get value() { return +input.value; },
    get min() { return +(input.min || 0); },
    get max() { return +(input.max || 100); },
  };
}

export const ratioOf = (s, v) => Math.min(1, Math.max(0, (v - s.min) / ((s.max - s.min) || 1)));
export const defaultTolerance = s => Math.max(1, Math.round((s.max - s.min) * 0.03));

// 文本类输入
export const isTextInput = el => el?.matches?.(
  'textarea,select,input:not([type]),input[type=text],input[type=number],input[type=password],input[type=email],input[type=tel],input[type=url],input[type=search]');

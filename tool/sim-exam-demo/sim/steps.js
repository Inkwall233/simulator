// 步骤模型与文字描述
//
// step = {
//   id, role: 'target'(考点，按顺序判定) | 'pre'(前置，仅用于提示，不判分),
//   action: 'click' | 'dblclick' | 'hover' | 'slider' | 'input' | 'dnd' | 'drag',
//   fp,                         // 主元素指纹
//   value?: { from, to, tol }   // slider：目标值与容差
//         | { expect, mode }    // input：期望值，mode = exact | any
//   drop?: fp,                  // dnd：放置目标指纹
//   delta?: { dx, dy },         // drag：拖动向量（像素）
//   quality?, inferred?
// }

export const ACTIONS = {
  click: { icon: '👆', name: '单击' },
  dblclick: { icon: '✌️', name: '双击' },
  hover: { icon: '🖱️', name: '悬停' },
  slider: { icon: '🎚️', name: '调节' },
  input: { icon: '⌨️', name: '输入' },
  dnd: { icon: '✋', name: '拖放' },
  drag: { icon: '↔️', name: '拖动' },
};

const DIRS = ['向右', '向右下', '向下', '向左下', '向左', '向左上', '向上', '向右上'];
export function dirName(d) {
  if (!d) return '';
  const a = (Math.atan2(d.dy, d.dx) * 180 / Math.PI + 360) % 360;
  return DIRS[Math.round(a / 45) % 8];
}

const q = s => `「${s || '无文字元素'}」`;

export function describeStep(s, { reveal = true } = {}) {
  const t = q(s.fp?.text);
  switch (s.action) {
    case 'click': return `单击${t}`;
    case 'dblclick': return `双击${t}`;
    case 'hover': return `鼠标移到${t}`;
    case 'slider': return reveal ? `将${t}调到 ${s.value.to}（±${s.value.tol}）` : `调节${t}`;
    case 'input':
      if (s.value.mode === 'any') return `填写${t}`;
      return reveal ? `在${t}输入 ${s.value.expect}` : `在${t}输入正确的值`;
    case 'dnd': return `把${t}拖到${q(s.drop?.text)}`;
    case 'drag': return `按住${t}${dirName(s.delta)}拖动`;
    default: return s.action;
  }
}

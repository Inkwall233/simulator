// 题库存储（Demo 用 localStorage，实际项目换成后端接口）
const KEY = 'sim.questions.v1';

export const all = () => {
  try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; }
};
export const get = id => all().find(q => q.id === id);
export function save(q) {
  const list = all();
  const i = list.findIndex(x => x.id === q.id);
  if (i >= 0) list[i] = q; else list.unshift(q);
  localStorage.setItem(KEY, JSON.stringify(list));
}
export function remove(id) {
  localStorage.setItem(KEY, JSON.stringify(all().filter(q => q.id !== id)));
}

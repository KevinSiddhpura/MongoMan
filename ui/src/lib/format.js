export const num = (n) => (n == null ? '–' : Number(n).toLocaleString());
export const plural = (n, one, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
export function size(bytes) {
  if (bytes == null) return '';
  const units = ['bytes', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (bytes >= 1000 && i < units.length - 1) { bytes /= 1000; i++; }
  return `${i && bytes < 10 ? bytes.toFixed(1) : Math.round(bytes)} ${units[i]}`;
}
export function duration(s) {
  if (s < 60) return 'less than a minute';
  const m = Math.round(s / 60);
  return m < 60 ? plural(m, 'minute') : `${plural(Math.floor(m / 60), 'hour')} ${m % 60} min`;
}
export const ns = (i) => `${i.db}.${i.name}`;
export const sum = (list, f) => list.reduce((n, x) => n + (f(x) ?? 0), 0);
export const SERVER = { standalone: 'Standalone server', replicaSet: 'Replica set', sharded: 'Sharded cluster' };

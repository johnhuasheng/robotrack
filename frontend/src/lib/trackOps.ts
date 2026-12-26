/** 赛道编辑操作（纯函数，便于测试） */
import { DEG, PathBuilder, project, resolveHandles, samplePath, type PathPoint, type Track, type TrackPath, type Vec2 } from '../core';

export type Element = 'line' | 'arcL' | 'arcR' | 'sbend' | 'rightL' | 'rightR' | 'uturnL' | 'uturnR' | 'roundabout' | 'cross' | 'tee' | 'fork';
export const ELEMENTS: [Element, string][] = [['line', '直线'], ['arcL', '左圆弧'], ['arcR', '右圆弧'], ['sbend', 'S 型弯'], ['rightL', '左直角'], ['rightR', '右直角'], ['uturnL', '左 U 弯'], ['uturnR', '右 U 弯'], ['roundabout', '环岛'], ['cross', '十字路口'], ['tee', 'T 型路口'], ['fork', '岔路']];

const uid = () => Math.random().toString(36).slice(2, 9);

/** 开放路径末端的位置与朝向（度） */
export function endPose(p: TrackPath): { x: number; y: number; h: number } {
  const n = p.points.length;
  const a = p.points[n - 1];
  if (n < 2) return { x: a.x, y: a.y, h: 0 };
  const pl = samplePath({ ...p, closed: false });
  return { x: a.x, y: a.y, h: pl.heading[pl.n - 1] / DEG };
}
/** 在路径末端追加元素，返回新增的岔路 */
export function appendElement(p: TrackPath, el: Element, size: number): { path: TrackPath; branches: TrackPath[] } {
  const e = endPose(p);
  const b = new PathBuilder(e.x, e.y, e.h);
  const extra: TrackPath[] = [];
  const stub = (x: number, y: number, h: number, f: (q: PathBuilder) => void) => { const q = new PathBuilder(x, y, h); f(q); extra.push(q.path('branch', false)); };
  switch (el) {
    case 'line': b.line(size); break;
    case 'arcL': b.arc(size, 90); break;
    case 'arcR': b.arc(size, -90); break;
    case 'sbend': b.s(size, 50); break;
    case 'rightL': b.line(size).turn(90).line(size); break;
    case 'rightR': b.line(size).turn(-90).line(size); break;
    case 'uturnL': b.arc(size, 180); break;
    case 'uturnR': b.arc(size, -180); break;
    case 'roundabout': b.line(0.15).roundabout(size, size * 0.72).line(0.15); break;
    case 'cross': {
      b.line(size);
      stub(b.x + Math.sin(b.h) * size * 0.7, b.y - Math.cos(b.h) * size * 0.7, b.h / DEG + 90, (q) => q.line(size * 1.4));
      b.line(size);
      break;
    }
    case 'tee': b.line(size); stub(b.x, b.y, b.h / DEG + 90, (q) => q.line(size * 0.7)); b.turn(-90).line(size); break;
    case 'fork': stub(b.x, b.y, b.h / DEG, (q) => q.arc(size, 45).line(size * 0.6)); b.arc(size, -30).arc(size, 30).line(size * 0.4); break;
  }
  const hd = resolveHandles(p);
  const pts: PathPoint[] = p.points.map((q) => ({ ...q }));
  const last = pts[pts.length - 1];
  pts[pts.length - 1] = { x: last.x, y: last.y, k: 'bezier', in: hd[hd.length - 1]?.in ?? [0, 0], out: b.pts[0].out };
  pts.push(...b.pts.slice(1));
  return { path: { ...p, points: pts, closed: false }, branches: [...b.branches, ...extra].map((q) => ({ ...q, id: uid() })) };
}
/** 手绘折线化简（Ramer-Douglas-Peucker） */
export function simplify(pts: Vec2[], eps: number): Vec2[] {
  if (pts.length < 3) return pts;
  const [a, b] = [pts[0], pts[pts.length - 1]];
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  let m = 0;
  let k = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = L < 1e-9 ? Math.hypot(pts[i][0] - a[0], pts[i][1] - a[1]) : Math.abs((b[0] - a[0]) * (a[1] - pts[i][1]) - (a[0] - pts[i][0]) * (b[1] - a[1])) / L;
    if (d > m) { m = d; k = i; }
  }
  if (m <= eps) return [a, b];
  return [...simplify(pts.slice(0, k + 1), eps).slice(0, -1), ...simplify(pts.slice(k), eps)];
}
/** 手绘轨迹 → 路径；首尾接近时自动闭合 */
export function freehand(raw: Vec2[]): TrackPath | null {
  let len = 0;
  for (let i = 1; i < raw.length; i++) len += Math.hypot(raw[i][0] - raw[i - 1][0], raw[i][1] - raw[i - 1][1]);
  if (len < 0.3) return null;
  const closed = len > 1.5 && Math.hypot(raw[0][0] - raw[raw.length - 1][0], raw[0][1] - raw[raw.length - 1][1]) < 0.3;
  let s = simplify(raw, 0.03);
  if (closed) s = s.slice(0, -1);
  // 过密的点会产生急弯
  const out: Vec2[] = [];
  for (const q of s) if (!out.length || Math.hypot(q[0] - out[out.length - 1][0], q[1] - out[out.length - 1][1]) > 0.18) out.push(q);
  if (out.length < 2) return null;
  return { id: uid(), role: 'branch', closed: closed && out.length > 2, points: out.map(([x, y]) => ({ x, y, k: 'auto' })) };
}
/** 曲线平滑：改为自动手柄并做一次拉普拉斯平滑 */
export function smooth(p: TrackPath): TrackPath {
  const n = p.points.length;
  return { ...p, points: p.points.map((q, i) => {
    if (!p.closed && (i === 0 || i === n - 1)) return { x: q.x, y: q.y, k: 'auto' };
    const a = p.points[(i + n - 1) % n];
    const b = p.points[(i + 1) % n];
    return { x: q.x * 0.6 + (a.x + b.x) * 0.2, y: q.y * 0.6 + (a.y + b.y) * 0.2, k: 'auto' };
  }) };
}
type M = [number, number, number, number];
export const rotM = (d: number): M => [Math.cos(d * DEG), -Math.sin(d * DEG), Math.sin(d * DEG), Math.cos(d * DEG)];
export const MIRROR_X: M = [-1, 0, 0, 1];
export const MIRROR_Y: M = [1, 0, 0, -1];
const ap = (m: M, x: number, y: number): Vec2 => [m[0] * x + m[1] * y, m[2] * x + m[3] * y];
export function xformPath(p: TrackPath, m: M, cx: number, cy: number): TrackPath {
  return { ...p, points: p.points.map((q) => { const [x, y] = ap(m, q.x - cx, q.y - cy); return { ...q, x: x + cx, y: y + cy, ...(q.in ? { in: ap(m, ...q.in) } : {}), ...(q.out ? { out: ap(m, ...q.out) } : {}) }; }) };
}
export function xformTrack(t: Track, m: M): Track {
  const f = <T extends { x: number; y: number; heading: number }>(o: T): T => { const [x, y] = ap(m, o.x, o.y); const [a, b] = ap(m, Math.cos(o.heading), Math.sin(o.heading)); return { ...o, x, y, heading: Math.atan2(b, a) }; };
  const det = m[0] * m[3] - m[1] * m[2];
  const swap = Math.abs(m[0]) < 0.5;
  return { ...t, board: swap ? { w: t.board.h, h: t.board.w } : t.board, paths: t.paths.map((p) => xformPath(p, m, 0, 0)), obstacles: t.obstacles.map((o) => { const q = f(o); if (o.motion) { const [ax, ay] = ap(m, o.motion.ax, o.motion.ay); q.motion = { ...o.motion, ax, ay }; } return q; }), marks: t.marks.map(f), parking: t.parking.map(f), forkHint: det < 0 && t.forkHint !== 'straight' ? (t.forkHint === 'left' ? 'right' : 'left') : t.forkHint };
}
/** 反转主路径行驶方向 */
export function reversePath(p: TrackPath): TrackPath {
  return { ...p, points: [...p.points].reverse().map((q) => ({ ...q, in: q.out, out: q.in })) };
}
/** 在离点击最近的曲线段插入控制点，保持曲线形状 */
export function insertPoint(p: TrackPath, x: number, y: number): TrackPath {
  const h = resolveHandles(p);
  const n = p.points.length;
  let best = { d: Infinity, i: 0, t: 0.5 };
  const B = (i: number, t: number): Vec2 => {
    const a = p.points[i], b = p.points[(i + 1) % n], u = 1 - t, o = h[i].out, q = h[(i + 1) % n].in;
    const f = (k: 0 | 1, A: number, C: number) => u * u * u * A + 3 * u * u * t * (A + o[k]) + 3 * u * t * t * (C + q[k]) + t * t * t * C;
    return [f(0, a.x, b.x), f(1, a.y, b.y)];
  };
  for (let i = 0; i < (p.closed ? n : n - 1); i++) for (let k = 1; k < 40; k++) { const q = B(i, k / 40); const d = Math.hypot(q[0] - x, q[1] - y); if (d < best.d) best = { d, i, t: k / 40 }; }
  const { i, t } = best;
  const j = (i + 1) % n;
  const a = p.points[i], b = p.points[j];
  // de Casteljau 分割
  const P: Vec2[] = [[a.x, a.y], [a.x + h[i].out[0], a.y + h[i].out[1]], [b.x + h[j].in[0], b.y + h[j].in[1]], [b.x, b.y]];
  const mix = (u: Vec2, v: Vec2): Vec2 => [u[0] + (v[0] - u[0]) * t, u[1] + (v[1] - u[1]) * t];
  const [q0, q1, q2] = [mix(P[0], P[1]), mix(P[1], P[2]), mix(P[2], P[3])];
  const [r0, r1] = [mix(q0, q1), mix(q1, q2)];
  const s = mix(r0, r1);
  const sub = (u: Vec2, v: Vec2): Vec2 => [u[0] - v[0], u[1] - v[1]];
  const pts = p.points.map((q, k): PathPoint => ({ x: q.x, y: q.y, k: 'bezier', in: h[k].in, out: h[k].out }));
  pts[i].out = sub(q0, P[0]);
  pts[j].in = sub(q2, P[3]);
  pts.splice(i + 1, 0, { x: s[0], y: s[1], k: 'bezier', in: sub(r0, s), out: sub(r1, s) });
  return { ...p, points: pts };
}
/** 点击位置切换断线 */
export function toggleGap(p: TrackPath, x: number, y: number, len = 0.12): TrackPath {
  const s = project(samplePath(p), x, y).s;
  const g = p.gaps ?? [];
  const hit = g.findIndex((q) => s >= q.s - 0.05 && s <= q.s + q.len + 0.05);
  return { ...p, gaps: hit >= 0 ? g.filter((_, i) => i !== hit) : [...g, { s: Math.max(0, s - len / 2), len }] };
}
export function newTrack(): Track {
  return { version: 1, id: `my-${uid()}`, name: '新赛道', desc: '自定义赛道', category: '自定义', difficulty: 2, lineWidth: 0.02, board: { w: 5, h: 3.6 }, invert: false, paths: [], marks: [], obstacles: [], parking: [], startS: 0, checkpoints: 4, laps: 1, forkHint: 'straight', suggestSpeed: 0.5 };
}
export { uid };

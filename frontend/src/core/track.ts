/**
 * 赛道数据模型、几何计算与栅格化。
 *
 * 赛道坐标系：俯视图，x 向右，y 向上，原点在场地中心，单位米。
 * 栅格（反射率图）同时供灰度传感器采样与三维地面贴图使用，
 * 因此用户看到的地面就是传感器“看到”的地面。
 */
import { clamp, wrapAngle, type Vec2 } from './math';

export interface PathPoint {
  x: number;
  y: number;
  /** auto=自动平滑, corner=折角, bezier=使用显式手柄 */
  k?: 'auto' | 'corner' | 'bezier';
  /** 入/出手柄，相对控制点的偏移 */
  in?: Vec2;
  out?: Vec2;
}

export interface TrackPath {
  id: string;
  role: 'main' | 'branch';
  points: PathPoint[];
  closed: boolean;
  /** 虚线：[实, 空] 长度（米） */
  dash?: [number, number] | null;
  /** 断线：沿弧长的缺口 */
  gaps?: { s: number; len: number }[];
  width?: number;
}

export type ObstacleType = 'box' | 'cone' | 'cylinder' | 'wall';
export interface Obstacle {
  id: string;
  type: ObstacleType;
  x: number;
  y: number;
  heading: number;
  /** 沿自身 x 方向尺寸；圆柱/锥桶为直径 */
  w: number;
  l: number;
  h: number;
  /** 往复运动（移动障碍物）：振幅向量与周期 */
  motion?: { ax: number; ay: number; period: number } | null;
}

/** 地面印刷标志，会进入反射率图，因此传感器能看到 */
export interface GroundMark {
  id: string;
  type: 'zebra' | 'stopbar' | 'text';
  x: number;
  y: number;
  heading: number;
  w: number;
  l: number;
  text?: string;
}

export interface ParkingZone {
  id: string;
  x: number;
  y: number;
  heading: number;
  w: number;
  l: number;
}

export interface Track {
  version: 1;
  id: string;
  name: string;
  desc: string;
  category: '基础寻迹' | '复杂元素' | '高速弯道' | '障碍避让' | '综合竞赛' | '停车' | '自定义';
  difficulty: number;
  lineWidth: number;
  board: { w: number; h: number };
  /** false=白底黑线, true=黑底白线 */
  invert: boolean;
  paths: TrackPath[];
  marks: GroundMark[];
  obstacles: Obstacle[];
  parking: ParkingZone[];
  /** 起点在主路径上的弧长位置 */
  startS: number;
  checkpoints: number;
  laps: number;
  /** 赛前公布的岔路规则，供算法作为参数使用 */
  forkHint: 'left' | 'right' | 'straight';
  /** 建议基础速度 m/s */
  suggestSpeed: number;
  /** 直角弯等阿克曼车无法通过的元素 */
  tight?: boolean;
}

export interface Polyline {
  x: Float64Array;
  y: Float64Array;
  s: Float64Array;
  heading: Float64Array;
  curvature: Float64Array;
  length: number;
  closed: boolean;
  n: number;
}

// ---------------------------------------------------------------- 曲线采样

/** 计算控制点的有效手柄 */
export function resolveHandles(path: TrackPath): { in: Vec2; out: Vec2 }[] {
  const p = path.points;
  const n = p.length;
  return p.map((pt, i) => {
    if (pt.k === 'bezier') return { in: pt.in ?? [0, 0], out: pt.out ?? [0, 0] };
    if (pt.k === 'corner') return { in: [0, 0], out: [0, 0] };
    const a = i > 0 ? p[i - 1] : path.closed ? p[n - 1] : null;
    const b = i < n - 1 ? p[i + 1] : path.closed ? p[0] : null;
    if (!a || !b) {
      // 端点：指向相邻点
      const q = a ?? b;
      if (!q) return { in: [0, 0], out: [0, 0] };
      const h: Vec2 = [(q.x - pt.x) / 3, (q.y - pt.y) / 3];
      return { in: h, out: h };
    }
    const da = Math.hypot(pt.x - a.x, pt.y - a.y);
    const db = Math.hypot(b.x - pt.x, b.y - pt.y);
    const tx = b.x - a.x;
    const ty = b.y - a.y;
    const tl = Math.hypot(tx, ty) || 1;
    return {
      in: [(-tx / tl) * da * 0.36, (-ty / tl) * da * 0.36],
      out: [(tx / tl) * db * 0.36, (ty / tl) * db * 0.36],
    };
  });
}

/** 路径采样为等弧长折线 */
export function samplePath(path: TrackPath, step = 0.01): Polyline {
  const p = path.points;
  const h = resolveHandles(path);
  const n = p.length;
  const raw: Vec2[] = [];
  const segs = path.closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const a = p[i];
    const b = p[(i + 1) % n];
    const c1: Vec2 = [a.x + h[i].out[0], a.y + h[i].out[1]];
    const hb = h[(i + 1) % n].in;
    const c2: Vec2 = [b.x + hb[0], b.y + hb[1]];
    const chord = Math.hypot(b.x - a.x, b.y - a.y) + Math.hypot(...h[i].out) + Math.hypot(...hb);
    const m = Math.max(2, Math.ceil(chord / 0.004));
    for (let k = 0; k < m; k++) {
      const t = k / m;
      const u = 1 - t;
      raw.push([
        u * u * u * a.x + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * b.x,
        u * u * u * a.y + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * b.y,
      ]);
    }
  }
  if (n) raw.push(path.closed ? [p[0].x, p[0].y] : [p[n - 1].x, p[n - 1].y]);
  return resample(raw, path.closed, step);
}

function resample(raw: Vec2[], closed: boolean, step: number): Polyline {
  const cum = [0];
  for (let i = 1; i < raw.length; i++)
    cum.push(cum[i - 1] + Math.hypot(raw[i][0] - raw[i - 1][0], raw[i][1] - raw[i - 1][1]));
  const length = cum[cum.length - 1] ?? 0;
  const m = Math.max(2, Math.round(length / step));
  const cnt = closed ? m : m + 1;
  const x = new Float64Array(cnt);
  const y = new Float64Array(cnt);
  const s = new Float64Array(cnt);
  let j = 0;
  for (let i = 0; i < cnt; i++) {
    const d = (i / m) * length;
    while (j < cum.length - 2 && cum[j + 1] < d) j++;
    const span = cum[j + 1] - cum[j] || 1;
    const t = clamp((d - cum[j]) / span, 0, 1);
    x[i] = raw[j][0] + (raw[j + 1][0] - raw[j][0]) * t;
    y[i] = raw[j][1] + (raw[j + 1][1] - raw[j][1]) * t;
    s[i] = d;
  }
  const heading = new Float64Array(cnt);
  const curvature = new Float64Array(cnt);
  const at = (i: number) => (closed ? (i + cnt) % cnt : clamp(i, 0, cnt - 1));
  for (let i = 0; i < cnt; i++) {
    const a = at(i - 1);
    const b = at(i + 1);
    heading[i] = Math.atan2(y[b] - y[a], x[b] - x[a]);
  }
  const w = 3;
  for (let i = 0; i < cnt; i++) {
    const a = at(i - w);
    const b = at(i + w);
    const ds = (closed ? 2 * w : b - a) * (length / m);
    curvature[i] = ds > 0 ? wrapAngle(heading[b] - heading[a]) / ds : 0;
  }
  return { x, y, s, heading, curvature, length, closed, n: cnt };
}

export interface Projection {
  s: number;
  /** 有符号横向偏差，左正右负 */
  d: number;
  idx: number;
  heading: number;
  curvature: number;
}

/** 将点投影到折线。hint 给出上次的弧长时只在窗口内搜索，避免交叉口跳变。 */
export function project(pl: Polyline, px: number, py: number, hint?: number, window = 0.35): Projection {
  const ds = pl.length / (pl.closed ? pl.n : pl.n - 1);
  let i0 = 0;
  let i1 = pl.n - 1;
  if (hint !== undefined) {
    i0 = Math.floor((hint - window) / ds);
    i1 = Math.ceil((hint + window) / ds);
    if (!pl.closed) {
      i0 = Math.max(0, i0);
      i1 = Math.min(pl.n - 1, i1);
    } else if (i1 - i0 >= pl.n) {
      i0 = 0;
      i1 = pl.n - 1;
    }
  }
  let best = Infinity;
  let bi = 0;
  for (let i = i0; i <= i1; i++) {
    const k = ((i % pl.n) + pl.n) % pl.n;
    const dx = px - pl.x[k];
    const dy = py - pl.y[k];
    const d2 = dx * dx + dy * dy;
    if (d2 < best) {
      best = d2;
      bi = k;
    }
  }
  const hd = pl.heading[bi];
  const dx = px - pl.x[bi];
  const dy = py - pl.y[bi];
  const along = dx * Math.cos(hd) + dy * Math.sin(hd);
  let s = pl.s[bi] + clamp(along, -ds, ds);
  if (pl.closed) s = ((s % pl.length) + pl.length) % pl.length;
  else s = clamp(s, 0, pl.length);
  const side = -dx * Math.sin(hd) + dy * Math.cos(hd);
  return { s, d: Math.sign(side) * Math.sqrt(best), idx: bi, heading: hd, curvature: pl.curvature[bi] };
}

export function pointAt(pl: Polyline, s: number): { x: number; y: number; heading: number; curvature: number } {
  if (pl.closed) s = ((s % pl.length) + pl.length) % pl.length;
  else s = clamp(s, 0, pl.length);
  const ds = pl.length / (pl.closed ? pl.n : pl.n - 1);
  const f = s / ds;
  const i = Math.min(Math.floor(f), pl.n - 1);
  const j = pl.closed ? (i + 1) % pl.n : Math.min(i + 1, pl.n - 1);
  const t = f - i;
  return {
    x: pl.x[i] + (pl.x[j] - pl.x[i]) * t,
    y: pl.y[i] + (pl.y[j] - pl.y[i]) * t,
    heading: pl.heading[i] + wrapAngle(pl.heading[j] - pl.heading[i]) * t,
    curvature: pl.curvature[i],
  };
}

// ---------------------------------------------------------------- 栅格化

export interface Raster {
  data: Uint8Array;
  w: number;
  h: number;
  /** 米/像素 */
  res: number;
  x0: number;
  y0: number;
}

export const WHITE_LEVEL = 236;
export const BLACK_LEVEL = 18;

function gapped(path: TrackPath, s: number): boolean {
  if (path.gaps) for (const g of path.gaps) if (s >= g.s && s <= g.s + g.len) return true;
  if (path.dash) return s % (path.dash[0] + path.dash[1]) > path.dash[0];
  return false;
}

/** 将赛道绘制为反射率图。data[0] 对应 y 最小的一行。 */
export function rasterize(track: Track, res = 0.0025): Raster {
  const w = Math.round(track.board.w / res);
  const h = Math.round(track.board.h / res);
  const cov = new Uint8Array(w * h);
  const x0 = -track.board.w / 2;
  const y0 = -track.board.h / 2;
  const stamp = (ax: number, ay: number, bx: number, by: number, hw: number) => {
    // 线段胶囊体覆盖率（边缘一个像素抗锯齿）
    const ia = Math.max(0, Math.floor((Math.min(ax, bx) - hw - x0) / res) - 1);
    const ib = Math.min(w - 1, Math.ceil((Math.max(ax, bx) + hw - x0) / res) + 1);
    const ja = Math.max(0, Math.floor((Math.min(ay, by) - hw - y0) / res) - 1);
    const jb = Math.min(h - 1, Math.ceil((Math.max(ay, by) + hw - y0) / res) + 1);
    const ex = bx - ax;
    const ey = by - ay;
    const l2 = ex * ex + ey * ey || 1e-12;
    for (let j = ja; j <= jb; j++) {
      const py = y0 + (j + 0.5) * res;
      for (let i = ia; i <= ib; i++) {
        const px = x0 + (i + 0.5) * res;
        const t = clamp(((px - ax) * ex + (py - ay) * ey) / l2, 0, 1);
        const d = Math.hypot(px - ax - ex * t, py - ay - ey * t);
        const c = clamp((hw - d) / res + 0.5, 0, 1);
        const v = (c * 255) | 0;
        const k = j * w + i;
        if (v > cov[k]) cov[k] = v;
      }
    }
  };
  for (const path of track.paths) {
    if (path.points.length < 2) continue;
    const pl = samplePath(path, 0.01);
    const hw = (path.width ?? track.lineWidth) / 2;
    const m = pl.closed ? pl.n : pl.n - 1;
    for (let i = 0; i < m; i++) {
      if (gapped(path, pl.s[i])) continue;
      const j = (i + 1) % pl.n;
      stamp(pl.x[i], pl.y[i], pl.x[j], pl.y[j], hw);
    }
  }
  const rect = (cx: number, cy: number, hd: number, l: number, ww: number) => {
    const c = Math.cos(hd);
    const s = Math.sin(hd);
    const r = Math.hypot(l, ww) / 2;
    const ia = Math.max(0, Math.floor((cx - r - x0) / res));
    const ib = Math.min(w - 1, Math.ceil((cx + r - x0) / res));
    const ja = Math.max(0, Math.floor((cy - r - y0) / res));
    const jb = Math.min(h - 1, Math.ceil((cy + r - y0) / res));
    for (let j = ja; j <= jb; j++)
      for (let i = ia; i <= ib; i++) {
        const dx = x0 + (i + 0.5) * res - cx;
        const dy = y0 + (j + 0.5) * res - cy;
        if (Math.abs(dx * c + dy * s) <= l / 2 && Math.abs(-dx * s + dy * c) <= ww / 2) cov[j * w + i] = 255;
      }
  };
  for (const m of track.marks) {
    if (m.type === 'stopbar') rect(m.x, m.y, m.heading, m.l, m.w);
    if (m.type === 'zebra') {
      // 斑马线：条纹平行于行进方向，横向排布，中间留出引导线位置
      const stripe = 0.03;
      const k = Math.floor(m.w / (stripe * 2) / 2);
      for (let i = -k; i <= k; i++) {
        if (i === 0) continue;
        const off = i * stripe * 2;
        rect(m.x - Math.sin(m.heading) * off, m.y + Math.cos(m.heading) * off, m.heading, m.l, stripe);
      }
    }
  }
  const bg = track.invert ? BLACK_LEVEL : WHITE_LEVEL;
  const fg = track.invert ? WHITE_LEVEL : BLACK_LEVEL;
  const data = cov;
  for (let k = 0; k < data.length; k++) data[k] = (bg + ((fg - bg) * cov[k]) / 255 + 0.5) | 0;
  return { data, w, h, res, x0, y0 };
}

/** 双线性采样，返回反射率 0..1；场地外视为深色地面 0.3 */
export function sampleRaster(r: Raster, x: number, y: number): number {
  const fx = (x - r.x0) / r.res - 0.5;
  const fy = (y - r.y0) / r.res - 0.5;
  const i = Math.floor(fx);
  const j = Math.floor(fy);
  if (i < 0 || j < 0 || i >= r.w - 1 || j >= r.h - 1) return 0.3;
  const tx = fx - i;
  const ty = fy - j;
  const k = j * r.w + i;
  const a = r.data[k] * (1 - tx) + r.data[k + 1] * tx;
  const b = r.data[k + r.w] * (1 - tx) + r.data[k + r.w + 1] * tx;
  return (a * (1 - ty) + b * ty) / 255;
}

// ---------------------------------------------------------------- 编译后的赛道

export interface CompiledTrack {
  track: Track;
  main: Polyline;
  raster: Raster;
  minRadius: number;
  maxCurvature: number;
}

export function mainPath(t: Track): TrackPath | undefined {
  return t.paths.find((p) => p.role === 'main') ?? t.paths[0];
}

export function compileTrack(track: Track, res = 0.0025): CompiledTrack {
  const mp = mainPath(track);
  if (!mp || mp.points.length < 2) throw new Error('赛道缺少主路径（至少两个控制点）');
  const main = samplePath(mp, 0.01);
  let mc = 0;
  for (const c of main.curvature) mc = Math.max(mc, Math.abs(c));
  return { track, main, raster: rasterize(track, res), maxCurvature: mc, minRadius: mc > 0 ? 1 / mc : Infinity };
}

/** 赛道统计：长度、最小半径、平均绝对曲率 */
export function trackStats(track: Track) {
  const mp = mainPath(track);
  if (!mp || mp.points.length < 2) return { length: 0, minRadius: 0, meanCurvature: 0, turns: 0 };
  const pl = samplePath(mp, 0.01);
  let mc = 0;
  let sum = 0;
  let turns = 0;
  let inTurn = pl.closed && Math.abs(pl.curvature[pl.n - 1]) > 0.8;
  for (const c of pl.curvature) {
    const a = Math.abs(c);
    mc = Math.max(mc, a);
    sum += a;
    if (a > 0.8 && !inTurn) {
      turns++;
      inTurn = true;
    } else if (a < 0.4) inTurn = false;
  }
  return { length: pl.length, minRadius: mc > 1e-6 ? 1 / mc : Infinity, meanCurvature: sum / pl.n, turns };
}

/** 校验导入的赛道 JSON，返回错误列表 */
export function validateTrack(t: unknown): string[] {
  const e: string[] = [];
  const o = t as Track;
  if (!o || typeof o !== 'object') return ['不是有效的 JSON 对象'];
  if (typeof o.name !== 'string') e.push('缺少赛道名称 name');
  if (!o.board || !(o.board.w > 0) || !(o.board.h > 0)) e.push('场地尺寸 board 无效');
  else if (o.board.w > 20 || o.board.h > 20) e.push('场地尺寸不能超过 20 米');
  if (!(o.lineWidth > 0.004 && o.lineWidth < 0.2)) e.push('线宽 lineWidth 应在 4 到 200 毫米之间');
  if (!Array.isArray(o.paths) || !o.paths.length) e.push('缺少路径 paths');
  else
    o.paths.forEach((p, i) => {
      if (!Array.isArray(p.points) || p.points.length < 2) e.push(`路径 ${i + 1} 控制点不足`);
      else if (p.points.some((q) => !Number.isFinite(q.x) || !Number.isFinite(q.y))) e.push(`路径 ${i + 1} 坐标无效`);
    });
  for (const k of ['marks', 'obstacles', 'parking'] as const) if (!Array.isArray(o[k])) e.push(`${k} 应为数组`);
  return e;
}

export function trackToSvg(track: Track): string {
  const { w, h } = track.board;
  const bg = track.invert ? '#121212' : '#ececec';
  const fg = track.invert ? '#ececec' : '#121212';
  const f = (v: number) => (v * 1000).toFixed(1);
  const X = (x: number) => f(x + w / 2);
  const Y = (y: number) => f(h / 2 - y);
  const out: string[] = [];
  for (const p of track.paths) {
    if (p.points.length < 2) continue;
    const hd = resolveHandles(p);
    const n = p.points.length;
    let d = `M${X(p.points[0].x)} ${Y(p.points[0].y)}`;
    for (let i = 0; i < (p.closed ? n : n - 1); i++) {
      const a = p.points[i];
      const b = p.points[(i + 1) % n];
      const bi = hd[(i + 1) % n].in;
      d += ` C${X(a.x + hd[i].out[0])} ${Y(a.y + hd[i].out[1])} ${X(b.x + bi[0])} ${Y(b.y + bi[1])} ${X(b.x)} ${Y(b.y)}`;
    }
    if (p.closed) d += ' Z';
    let dash = '';
    if (p.dash) dash = ` stroke-dasharray="${f(p.dash[0])} ${f(p.dash[1])}"`;
    else if (p.gaps?.length) {
      const total = samplePath(p).length;
      const arr: string[] = [];
      let at = 0;
      for (const g of [...p.gaps].sort((a, b) => a.s - b.s)) {
        arr.push(f(g.s - at), f(g.len));
        at = g.s + g.len;
      }
      arr.push(f(total - at), '0');
      dash = ` stroke-dasharray="${arr.join(' ')}"`;
    }
    out.push(`<path d="${d}" fill="none" stroke="${fg}" stroke-width="${f(p.width ?? track.lineWidth)}" stroke-linejoin="round"${dash}/>`);
  }
  const box = (x: number, y: number, hdg: number, l: number, ww: number, attr: string) =>
    `<rect x="${f(-l / 2)}" y="${f(-ww / 2)}" width="${f(l)}" height="${f(ww)}" transform="translate(${X(x)} ${Y(y)}) rotate(${((-hdg * 180) / Math.PI).toFixed(2)})" ${attr}/>`;
  for (const m of track.marks) {
    if (m.type === 'stopbar') out.push(box(m.x, m.y, m.heading, m.l, m.w, `fill="${fg}"`));
    if (m.type === 'zebra') {
      const k = Math.floor(m.w / 0.12);
      for (let i = -k; i <= k; i++)
        if (i) out.push(box(m.x - Math.sin(m.heading) * i * 0.06, m.y + Math.cos(m.heading) * i * 0.06, m.heading, m.l, 0.03, `fill="${fg}"`));
    }
  }
  for (const p of track.parking) out.push(box(p.x, p.y, p.heading, p.l, p.w, 'fill="none" stroke="#2f7fe0" stroke-width="8"'));
  for (const o of track.obstacles) out.push(box(o.x, o.y, o.heading, o.l, o.w, 'fill="#e07a1f"'));
  const esc = track.name.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w * 1000}mm" height="${h * 1000}mm" viewBox="0 0 ${w * 1000} ${h * 1000}"><title>${esc}</title><rect width="100%" height="100%" fill="${bg}"/>${out.join('')}</svg>`;
}

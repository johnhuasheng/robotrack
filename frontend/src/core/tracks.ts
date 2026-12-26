/** 内置赛道。全部由几何元素构造，尺寸单位米。 */
import { PathBuilder, roundedPoly } from './pathBuilder';
import type { GroundMark, Obstacle, ParkingZone, PathPoint, Track, TrackPath } from './track';
import { samplePath, pointAt } from './track';
import { DEG, Rng } from './math';

type Opt = Partial<Omit<Track, 'paths'>> & { id: string; name: string; desc: string; paths: TrackPath[] };
/** 最长直道的前段，作为默认起点 */
function straightStart(p: TrackPath): number {
  if (!p.closed) return 0;
  const pl = samplePath(p);
  const n = pl.n;
  const isS = (i: number) => Math.abs(pl.curvature[i % n]) < 0.35;
  let best = 0, bs = 0, run = 0;
  for (let i = 0; i < 2 * n; i++) {
    run = isS(i) ? run + 1 : 0;
    if (run > best && run <= n) { best = run; bs = i - run + 1; }
  }
  return pl.s[Math.round(bs + best * 0.3) % n];
}
const mk = (o: Opt): Track => ({
  version: 1, category: '基础寻迹', difficulty: 1, lineWidth: 0.02, board: { w: 4, h: 3 }, invert: false, marks: [], obstacles: [], parking: [],
  startS: straightStart(o.paths[0]), checkpoints: 4, laps: 1, forkHint: 'straight', suggestSpeed: 0.6, ...o,
});
const spline = (p: [number, number][], closed = true): TrackPath => ({ id: 'main', role: 'main', closed, points: p.map(([x, y]): PathPoint => ({ x, y, k: 'auto' })) });
const onPath = (p: TrackPath, s: number, off = 0) => {
  const a = pointAt(samplePath(p), s);
  return { x: a.x - Math.sin(a.heading) * off, y: a.y + Math.cos(a.heading) * off, heading: a.heading };
};
let oid = 0;
const obs = (type: Obstacle['type'], x: number, y: number, o: Partial<Obstacle> = {}): Obstacle => ({ id: `o${++oid}`, type, x, y, heading: 0, w: 0.12, l: 0.12, h: 0.18, ...o });

function rounded() {
  return roundedPoly([[-1.5, -1, 0.35], [1.5, -1, 0.35], [1.5, 1, 0.35], [-1.5, 1, 0.35]]);
}
function oval() {
  const b = new PathBuilder(-0.9, -0.8, 0);
  b.line(1.8).arc(0.8, 180).line(1.8).arc(0.8, 180);
  return b.path();
}
function sbend() {
  const b = new PathBuilder(-1.6, -1.05, 0);
  b.toX(1.4).arc(0.4, 90).toY(0.55).arc(0.4, 90);
  // 顶边 S 弯，向左行驶
  b.line(0.2).s(0.35, 60);
  b.line(0.1).s(0.35, -60).toX(-1.6).arc(0.4, 90).toY(-0.65).arc(0.4, 90);
  return b.path();
}
function eight() {
  // 两圆弧 + 对角直线，中心垂直交叉
  const r = 0.75;
  const d = r * Math.SQRT2;
  const b = new PathBuilder(0, 0, 45);
  b.line(r).arc(r, -270).line(2 * r).arc(r, 270).line(r);
  void d;
  return b.path();
}
function rightAngle() {
  return roundedPoly([[-1.6, -1.1, 0], [0.2, -1.1, 0], [0.2, -0.4, 0], [1.6, -0.4, 0], [1.6, 1.1, 0], [0.4, 1.1, 0], [0.4, 0.4, 0], [-0.7, 0.4, 0], [-0.7, 1.1, 0], [-1.6, 1.1, 0]]);
}
function hairpin() {
  const b = new PathBuilder(-1.5, -1.2, 0);
  b.toX(1.5).arc(0.25, 180).toX(-0.9).arc(0.25, -180).toX(1.5).arc(0.25, 180).toX(-0.9).arc(0.25, -180).toX(1.5).arc(0.2, 90).toY(1.2 - 0.2 + 0.0);
  b.arc(0.2, 90).toX(-1.5).arc(0.3, 90).toY(-0.9).arc(0.3, 90);
  return b.path();
}
function island(R: number, f: number) {
  const b = new PathBuilder(-1.5, -1.1, 0);
  const L = PathBuilder.roundaboutLength(R, f);
  b.toX(-L / 2).roundabout(R, f).toX(1.5).arc(0.4, 90).toY(0.9).arc(0.4, 90).toX(-1.5).arc(0.4, 90).toY(-0.7).arc(0.4, 90);
  return b;
}
function doubleIsland() {
  const b = new PathBuilder(-2.2, -1.2, 0);
  const L = PathBuilder.roundaboutLength(0.4, 0.3);
  b.toX(-L / 2).roundabout(0.4, 0.3).toX(2.2).arc(0.4, 90).toY(0.8).arc(0.4, 90);
  b.toX(1.7).line(0).toX(0.4 + L / 2).roundabout(0.4, 0.3).line(0.2).s(0.35, 45).toX(-2.2).arc(0.4, 90).toY(-0.8).arc(0.4, 90);
  return b;
}
function fast() {
  return spline([[-2.6, -1.3], [-1.2, -1.5], [0.4, -1.2], [1.6, -1.5], [2.6, -1.1], [2.7, 0], [2.0, 0.7], [1.1, 0.35], [0.2, 0.75], [-0.6, 0.35], [-1.4, 0.8], [-1.9, 1.5], [-2.8, 1.3], [-3.0, 0.2]]);
}
function gp() {
  return spline([[-2.4, -1.7], [-0.8, -1.7], [1.0, -1.7], [2.5, -1.45], [2.85, -0.5], [2.1, 0.1], [1.2, -0.15], [0.5, -0.75], [-0.4, -0.65], [-0.5, 0.15], [0.3, 0.65], [1.6, 0.85], [2.4, 1.35], [1.6, 1.8], [0, 1.65], [-1.2, 1.2], [-1.9, 1.65], [-2.8, 1.2], [-2.6, 0.2], [-2.95, -0.8]]);
}
function forks() {
  // T 型路口（右转）与 Y 型岔路（走右侧）
  const b = new PathBuilder(-1.4, -1.2, 0);
  b.toX(1.2).turn(90).toY(-0.2);
  const main = b;
  const t = new PathBuilder(1.2, -0.2, 180).line(0.6).path('branch', false);
  main.turn(-90).toX(2.0).turn(90).toY(1.2).turn(90).toX(0.6);
  // Y 岔路：主线向右（行进方向左行时右侧为 +y）
  const y0 = new PathBuilder(main.x, main.y, main.h / DEG);
  y0.arc(0.4, 50).line(0.3);
  main.arc(0.6, -25).arc(0.6, 50).arc(0.6, -25).toX(-1.4).arc(0.4, 90).toY(-0.8).arc(0.4, 90);
  const p = main.path();
  return { p, br: [t, y0.path('branch', false)] };
}
function city() {
  return roundedPoly([[-2.2, -1.3, 0.3], [0.3, -1.3, 0.3], [0.3, -0.2, 0.3], [2.2, -0.2, 0.3], [2.2, 1.3, 0.3], [-0.9, 1.3, 0.3], [-0.9, 0.2, 0.3], [-2.2, 0.2, 0.3]]);
}
function agvRoute() {
  return roundedPoly([[-2.8, -1.6, 0.5], [2.8, -1.6, 0.5], [2.8, -0.2, 0.5], [-0.6, -0.2, 0.5], [-0.6, 1.5, 0.5], [-2.8, 1.5, 0.5]]);
}
function champion() {
  const b = new PathBuilder(-2.6, -1.8, 0);
  const L = PathBuilder.roundaboutLength(0.4, 0.3);
  b.toX(-1.4).roundabout(0.4, 0.3).line(0.25).s(0.4, 45).toX(2.8).arc(0.35, 90).toY(-0.9).turn(90).toX(1.9).turn(-90).toY(0).turn(-90).toX(2.8).arc(0.35, 90).toY(1.3).arc(0.45, 90);
  void L;
  b.toX(0.9).arc(0.25, 90).toY(0.4).arc(0.25, -180).toY(1.5).arc(0.25, 90).toX(-0.6).s(0.4, 50).toX(-2.6).arc(0.45, 90).toY(-1.35).arc(0.45, 90);
  return b;
}
function parkTrack() {
  const b = new PathBuilder(-1.6, -1, 0);
  b.toX(1.2).arc(0.4, 90).toY(0.4).arc(0.4, 90).toX(-0.6).arc(0.35, 90).toY(-0.1);
  b.arc(0.35, 90).line(0.55);
  return b.path('main', false);
}

function build(): Track[] {
  const T: Track[] = [];
  T.push(mk({ id: 'oval', name: '椭圆入门', desc: '两段直道与两个 0.8 米半径弯，验证基本循迹。', paths: [oval()], board: { w: 4, h: 2.4 }, suggestSpeed: 0.8 }));
  T.push(mk({ id: 'rounded', name: '圆角矩形', desc: '标准圆角矩形，半径 0.35 米。', paths: [rounded()], suggestSpeed: 0.7 }));
  T.push(mk({ id: 'sbend', name: 'S 弯练习', desc: '连续反向弯，检验微分阻尼。', difficulty: 2, paths: [sbend()], board: { w: 5, h: 3.2 }, suggestSpeed: 0.6 }));
  T.push(mk({ id: 'eight', name: '8 字交叉', desc: '中心垂直交叉，需要直行通过十字路口。', difficulty: 2, category: '复杂元素', paths: [eight()], board: { w: 4.4, h: 2.6 } }));
  T.push(mk({ id: 'right', name: '直角挑战', desc: '全部由 90° 直角弯组成，阿克曼车型无法通过。', difficulty: 3, category: '复杂元素', paths: [rightAngle()], suggestSpeed: 0.45, tight: true }));
  T.push(mk({ id: 'hairpin', name: 'U 型发卡', desc: '连续 180° 发卡弯，半径 0.25 米。', difficulty: 3, category: '复杂元素', paths: [hairpin()], board: { w: 4.4, h: 3.2 }, suggestSpeed: 0.5 }));
  const gp1 = rounded();
  gp1.gaps = [{ s: 1.2, len: 0.12 }, { s: 5.4, len: 0.15 }];
  T.push(mk({ id: 'gap', name: '断线考验', desc: '两处断线，长 12 与 15 厘米，要求保持方向通过。', difficulty: 2, category: '复杂元素', paths: [gp1] }));
  const ds = oval();
  ds.dash = [0.08, 0.05];
  T.push(mk({ id: 'dash', name: '虚线赛道', desc: '全程虚线，实 8 厘米、空 5 厘米。', difficulty: 3, category: '复杂元素', paths: [ds], board: { w: 4, h: 2.4 }, suggestSpeed: 0.45 }));
  const i1 = island(0.42, 0.3);
  T.push(mk({ id: 'island', name: '单环岛', desc: '一个环岛，规则为从右侧绕行。', difficulty: 3, category: '复杂元素', paths: [i1.path(), ...i1.branches], board: { w: 4.4, h: 3.4 }, forkHint: 'right', suggestSpeed: 0.45 }));
  const i2 = doubleIsland();
  T.push(mk({ id: 'island2', name: '双环岛与 S 弯', desc: '两个环岛加 S 弯，检验岔路判别。', difficulty: 4, category: '复杂元素', paths: [i2.path(), ...i2.branches], board: { w: 5.8, h: 3.8 }, forkHint: 'right', suggestSpeed: 0.45 }));
  T.push(mk({ id: 'fast', name: '高速连续弯', desc: '大半径连续弯，适合提速调参。', difficulty: 3, category: '高速弯道', paths: [fast()], board: { w: 7, h: 4 }, suggestSpeed: 0.9 }));
  T.push(mk({ id: 'gp', name: '国际赛车场', desc: '长直道、组合弯与回头弯。', difficulty: 4, category: '高速弯道', paths: [gp()], board: { w: 7, h: 4.6 }, suggestSpeed: 0.8 }));
  const fk = forks();
  T.push(mk({ id: 'fork', name: 'T 型与岔路', desc: 'T 型路口与 Y 型岔路，岔路规则为走右侧。', difficulty: 4, category: '复杂元素', paths: [fk.p, ...fk.br], board: { w: 5, h: 3.4 }, forkHint: 'right', suggestSpeed: 0.4, tight: true }));
  const av = roundedPoly([[-2.2, -1.1, 0.45], [2.2, -1.1, 0.45], [2.2, 1.1, 0.45], [-2.2, 1.1, 0.45]]);
  T.push(mk({ id: 'avoid', name: '障碍避让', desc: '直道上有两个固定障碍与一个移动障碍。', difficulty: 4, category: '障碍避让', paths: [av], board: { w: 6, h: 4 }, suggestSpeed: 0.45,
    obstacles: [obs('box', 0.7, -1.1), obs('cylinder', 0.6, 1.1, { w: 0.12, l: 0.12 }), obs('cone', -2.2, 0.1, { w: 0.13, l: 0.13, h: 0.2, motion: { ax: 0.45, ay: 0, period: 9 } })] }));
  const slalom = roundedPoly([[-2.7, -1.2, 0.5], [2.7, -1.2, 0.5], [2.7, 1.2, 0.5], [-2.7, 1.2, 0.5]]);
  T.push(mk({ id: 'slalom', name: '锥桶密集避障', desc: '五个锥桶分布在两条长直道上，适合路径规划算法。', startS: 14, difficulty: 5, category: '障碍避让', paths: [slalom], board: { w: 7, h: 4.2 }, suggestSpeed: 0.45,
    obstacles: [[-0.7, -1.2], [1.1, -1.2], [1.7, 1.2], [0.1, 1.2], [-1.5, 1.2]].map(([x, y]) => obs('cone', x, y, { w: 0.13, l: 0.13, h: 0.2 })) }));
  const ct = city();
  const zebra = (s: number): GroundMark => ({ id: `z${s}`, type: 'zebra', ...onPath(ct, s), w: 0.5, l: 0.2 });
  T.push(mk({ id: 'city', name: '城市道路', desc: '两处斑马线干扰，中央保留引导线。', difficulty: 3, category: '复杂元素', paths: [ct], board: { w: 5.4, h: 3.6 }, marks: [zebra(1.2), zebra(7.2)], suggestSpeed: 0.5 }));
  const pk = parkTrack();
  const end = samplePath(pk).length;
  const bar: GroundMark = { id: 'bar', type: 'stopbar', ...onPath(pk, end - 0.01), w: 0.16, l: 0.09 };
  const z = onPath(pk, end - 0.13);
  const zone: ParkingZone = { id: 'pk', ...z, w: 0.3, l: 0.4 };
  T.push(mk({ id: 'parking', name: '限时停车', desc: '从起点出发，循线到达车位并在停止带前停稳。', difficulty: 3, category: '停车', paths: [pk], board: { w: 4.4, h: 3 }, marks: [bar], parking: [zone], suggestSpeed: 0.5 }));
  T.push(mk({ id: 'agv', name: 'AGV 仓储路线', desc: '宽 3 厘米的磁带式引导线，弯道半径 0.5 米，供 AGV 使用。', difficulty: 2, category: '基础寻迹', lineWidth: 0.03, paths: [agvRoute()], board: { w: 7, h: 4.4 }, suggestSpeed: 0.5 }));
  T.push(mk({ id: 'night', name: '黑底白线', desc: '深色场地浅色引导线，需要反相识别。', difficulty: 2, category: '基础寻迹', invert: true, paths: [sbend()], board: { w: 5, h: 3.2 }, suggestSpeed: 0.6 }));
  const ch = champion();
  const cp = ch.path();
  T.push(mk({ id: 'champion', name: '综合竞赛', desc: '环岛、S 弯、直角、发卡与断线的综合赛道。', difficulty: 5, category: '综合竞赛', paths: [{ ...cp, gaps: [{ s: samplePath(cp).length - 2.2, len: 0.12 }] }, ...ch.branches], board: { w: 7, h: 4.8 }, forkHint: 'right', suggestSpeed: 0.45, tight: true, checkpoints: 6 }));
  return T;
}

export const BUILTIN_TRACKS: Track[] = build();
export const builtinTrack = (id: string) => BUILTIN_TRACKS.find((t) => t.id === id);

/** 随机赛道：极坐标随机控制点 + 平滑样条，拒绝最小半径或自身间距不足的结果。 */
export function randomTrack(seed: number, difficulty = 3): Track {
  const rng = new Rng(seed);
  const minR = [0.5, 0.4, 0.32, 0.27, 0.23][Math.round(difficulty) - 1] ?? 0.32;
  for (let attempt = 0; attempt < 400; attempt++) {
    const n = 6 + Math.round(difficulty * 1.5) + Math.floor(rng.next() * 3);
    const amp = 0.12 + 0.08 * difficulty;
    const p: [number, number][] = [];
    for (let i = 0; i < n; i++) {
      const a = ((i + rng.range(-0.25, 0.25)) / n) * 2 * Math.PI;
      const r = 1 - amp * rng.next() * 1.4;
      p.push([Math.cos(a) * r * 2.6, Math.sin(a) * r * 1.7]);
    }
    const path = spline(p);
    const pl = samplePath(path, 0.02);
    let ok = true;
    for (let i = 0; i < pl.n && ok; i++) if (Math.abs(pl.curvature[i]) > 1 / minR) ok = false;
    for (let i = 0; i < pl.n && ok; i += 3)
      for (let j = i + 25; j < pl.n && ok; j += 3) {
        const sep = Math.min(pl.s[j] - pl.s[i], pl.length - pl.s[j] + pl.s[i]);
        if (sep > 0.8 && Math.hypot(pl.x[i] - pl.x[j], pl.y[i] - pl.y[j]) < 0.35) ok = false;
      }
    if (!ok) continue;
    // 起点放在最直的位置
    let bs = 0;
    let bc = Infinity;
    for (let i = 0; i < pl.n; i += 5) {
      let c = 0;
      for (let k = -10; k <= 25; k++) c += Math.abs(pl.curvature[(i + k + pl.n) % pl.n]);
      if (c < bc) { bc = c; bs = pl.s[i]; }
    }
    return mk({ id: `rand-${seed}`, name: `随机赛道 ${seed}`, desc: `种子 ${seed}，最小半径不低于 ${minR} 米。`, category: '自定义', difficulty, paths: [path], board: { w: 6, h: 4.2 }, startS: bs, suggestSpeed: 0.6 });
  }
  throw new Error('随机生成失败，请更换种子');
}

import { describe, expect, it } from 'vitest';
import { ALGORITHMS, BUILTIN_TRACKS, builtinTrack, CarSim, compileTrack, makeCar, makeSim, runHeadless, World, type CarConfig, type ControlFrame, type VehicleType } from '../src/core';

const lap = (t: string, algo = 'pid', type: VehicleType = 'diff2', seed = 1, p = {}) => { const tk = builtinTrack(t)!; const w = runHeadless(makeSim(tk, [makeCar('c', 'c', type, algo, tk, p)], { timeLimit: 120 }, seed)); return { w, c: w.cars[0], m: w.cars[0].metrics(w.t, w.go) }; };

describe('灰度 PID 自动寻迹', () => {
  for (const t of BUILTIN_TRACKS.filter((q) => !q.obstacles.length))
    it(`${t.name}：完赛且不脱轨`, () => { const { m } = lap(t.id); expect(m.finished).toBe(true); expect(m.offTrack).toBe(0); expect(m.mae).toBeLessThan(0.02); });
  it('控制参数确实影响行为：增益为 0 时只能靠丢线搜索，偏差明显变大', () => { const a = lap('rounded').m; const { m } = lap('rounded', 'pid', 'diff2', 1, { kp: 0, ki: 0, kd: 0 }); expect(!m.finished || m.time > a.time * 1.15).toBe(true); expect(m.mae).toBeGreaterThan(a.mae * 1.8); });
  it('遮住全部灰度探头后无法寻迹', () => {
    const t = builtinTrack('rounded')!;
    const c = makeCar('c', 'c', 'diff2', 'pid', t);
    for (let i = 0; i < 8; i++) c.sensors.gray.faults[i] = 'stuckHigh';
    expect(runHeadless(makeSim(t, [c], { timeLimit: 40 })).cars[0].status).toBe('dnf');
  });
  it('低摩擦高速时冲出赛道', () => {
    const t = builtinTrack('rounded')!;
    const w = runHeadless(makeSim(t, [makeCar('c', 'c', 'diff2', 'pid', t, { speed: 1.8, slow: 0 })], { timeLimit: 40 }, 1, false, 0.12));
    expect(w.cars[0].offCount).toBeGreaterThan(0);
  });
});
describe('算法库', () => {
  const cases: [string, string][] = [['bang', 'oval'], ['weighted', 'rounded'], ['pd', 'sbend'], ['cascade', 'fast'], ['pursuit', 'gp'], ['stanley', 'gp'], ['lqr', 'gp'], ['astar', 'avoid'], ['dijkstra', 'avoid'], ['avoid', 'avoid'], ['astar', 'slalom'], ['avoid', 'slalom']];
  for (const [a, t] of cases) it(`${a} 在 ${t} 上完赛且无碰撞`, () => { const { m } = lap(t, a); expect(m.finished).toBe(true); expect(m.collisions).toBe(0); });
  // 这些种子在修复前会在障碍两侧来回换边或误判无路可走
  for (const [t, ss] of [['slalom', [6, 9, 17, 22]], ['avoid', [2, 11, 22]]] as [string, number[]][]) for (const s of ss)
    it(`astar 在 ${t} 种子 ${s} 上完赛且无碰撞`, () => { const { m } = lap(t, 'astar', 'diff2', s); expect(m.finished).toBe(true); expect(m.collisions).toBe(0); });
  // 这些种子与车速在修复前会撞上往复移动的障碍：当时按匀速预测障碍，且停车让行时没有计入车长
  for (const [algo, s, speed] of [['astar', 110, 0.381], ['dijkstra', 110, 0.381], ['astar', 1000, 0.25], ['astar', 1034, 0.2819], ['astar', 1080, 0.325], ['astar', 1223, 0.4591]] as [string, number, number][])
    it(`${algo} 避让移动障碍：种子 ${s}，车速 ${speed}`, () => { const { m } = lap('avoid', algo, 'diff2', s, { speed }); expect(m.finished).toBe(true); expect(m.collisions).toBe(0); });
  it('A* 与 Dijkstra 代价相同，A* 展开更少', async () => {
    const { gridSearch } = await import('../src/core');
    const c = (i: number, j: number) => (i === 20 && j > 5 ? Infinity : 1);
    const a = gridSearch(40, 40, [5, 30], [35, 30], c, true)!;
    const d = gridSearch(40, 40, [5, 30], [35, 30], c, false)!;
    expect(a.cost).toBeCloseTo(d.cost, 9);
    expect(a.expanded).toBeLessThan(d.expanded);
  });
});
describe('车型', () => {
  for (const v of ['diff4', 'ackermann', 'mecanum', 'agv'] as const) it(`${v} 跑完圆角矩形与 S 弯`, () => { for (const t of ['rounded', 'sbend']) expect(lap(t, 'pid', v).m.finished).toBe(true); });
});
describe('数据隔离', () => {
  const env = { groundMu: 0.9, ideal: false, seed: 1 };
  const t = builtinTrack('rounded')!;
  const ct = compileTrack(t);
  it('控制器只收到声明过的数据', () => {
    for (const a of ALGORITHMS) {
      const f = new CarSim(makeCar('c', 'c', 'diff2', a.id, t), 0, env, ct).frame(0, ct, env) as unknown as Record<string, unknown>;
      for (const k of ['gray', 'encoder', 'imu', 'sonar', 'map', 'pose']) expect(k in f, `${a.id}.${k}`).toBe(a.requires.includes(k as never));
    }
  });
  it('传感器类算法不声明地图与定位', () => { for (const id of ['bang', 'weighted', 'pd', 'pid', 'cascade', 'vision', 'avoid']) { const r = ALGORITHMS.find((a) => a.id === id)!.requires; expect(r).not.toContain('map'); expect(r).not.toContain('pose'); } });
  it('传感器被关闭时算法报错退出，不会改用其他数据', () => { const c = makeCar('c', 'c', 'diff2', 'pid', t); c.sensors.gray.enabled = false; const w = runHeadless(makeSim(t, [c], { timeLimit: 5 })); expect(w.events.some((e) => e.kind === 'error')).toBe(true); });
});
describe('可重复性与裁判', () => {
  it('同种子逐位一致，不同种子不同', () => {
    const a = lap('sbend').c.rec.rows;
    expect(lap('sbend').c.rec.rows).toEqual(a);
    expect(lap('sbend', 'pid', 'diff2', 2).c.rec.rows).not.toEqual(a);
  });
  it('中途改变观察方式（分段推进）不影响结果', () => {
    const t = builtinTrack('rounded')!;
    const cfg = () => makeSim(t, [makeCar('c', 'c', 'diff2', 'pid', t)]);
    const a = new World(cfg());
    for (let i = 0; i < 5000; i++) void a.step();
    const b = new World(cfg());
    for (let k = 0; k < 50; k++) { for (let i = 0; i < 100; i++) void b.step(); b.cars[0].metrics(b.t, b.go); }
    expect(b.cars[0].veh.st).toEqual(a.cars[0].veh.st);
  });
  it('多圈计时与检查点', () => { const t = builtinTrack('oval')!; const w = runHeadless(makeSim(t, [makeCar('c', 'c', 'diff2', 'pid', t)], { laps: 3 })); const c = w.cars[0]; expect(c.lapTimes.length).toBe(3); expect(c.sectors.length).toBe(3 * t.checkpoints); expect(c.lapTimes.reduce((a, b) => a + b, 0)).toBeCloseTo(c.finishT - w.go, 6); });
  it('多车同场：有序发车、排名完整、会互相碰撞', () => {
    const t = builtinTrack('gp')!;
    const cars: CarConfig[] = Array.from({ length: 8 }, (_, i) => makeCar(`c${i}`, `c${i}`, 'diff2', 'pid', t, { speed: 0.4 + i * 0.06 }));
    const w = runHeadless(makeSim(t, cars, { collide: true, onLost: 'rescue', timeLimit: 100, countdown: 3 }));
    expect(w.ranking().length).toBe(8);
    expect(w.cars.reduce((s, c) => s + c.collisions, 0)).toBeGreaterThan(0);
    expect(w.events.filter((e) => e.kind === 'start').every((e) => Math.abs(e.t - 3) < 1e-9)).toBe(true);
    const g = runHeadless(makeSim(t, cars, { collide: false, timeLimit: 100 }));
    expect(g.cars.every((c) => c.collisions === 0 && c.status === 'finished')).toBe(true);
  });
  it('停车赛要求停稳在车位内', () => { const { c, w } = lap('parking'); expect(c.status).toBe('finished'); expect(w.events.at(-1)!.msg).toContain('停车入位'); });
  it('控制器接口不提供真值字段', () => { const seen = new Set<string>(); const t = builtinTrack('oval')!; const w = new World(makeSim(t, [makeCar('c', 'c', 'diff2', 'pid', t)])); const c = w.cars[0]; const o = c.ctrl!.update.bind(c.ctrl); c.ctrl!.update = (f: ControlFrame) => { Object.keys(f).forEach((k) => seen.add(k)); return o(f); }; for (let i = 0; i < 500; i++) void w.step(); expect([...seen].sort()).toEqual(['dt', 'gray', 't']); });
});

import { describe, expect, it } from 'vitest';
import { builtinTrack, clone, compileTrack, DEFAULT_SENSORS, Encoder, grayLayout, GraySensor, Imu, LineTracker, Pid, rayHit, Rng, Sonar, Vehicle, VEHICLE_PRESETS } from '../src/core';

const ct = compileTrack(builtinTrack('oval')!);
const mk = (y: number, yaw = 0) => { const v = new Vehicle(clone(VEHICLE_PRESETS.diff2)); v.place(0, y, yaw); return v; };
const gray = (o = {}) => new GraySensor({ ...clone(DEFAULT_SENSORS.gray), ...o }, new Rng(1), false);

describe('灰度传感器', () => {
  it('读数由探头实际位置决定：车体平移后压线探头随之移动', () => {
    const at = (y: number) => { const g = gray(); g.sample(ct.raster, mk(y), 0); return g.analog.indexOf(Math.min(...g.analog)); };
    expect(at(-0.8 + 0.03)).toBeGreaterThan(at(-0.8 - 0.03)); // 车偏左则线在右侧探头
    const g = gray();
    g.sample(ct.raster, mk(0), 0);
    expect(g.digital.reduce((a, b) => a + b, 0)).toBe(0);
  });
  it('探头布局：0 号在最左，偏角使阵列旋转', () => {
    const l = grayLayout(DEFAULT_SENSORS.gray);
    expect(l[0][1]).toBeGreaterThan(l[7][1]);
    const r = grayLayout({ ...DEFAULT_SENSORS.gray, angle: 0.3 });
    expect(r[0][0]).toBeLessThan(r[7][0]);
  });
  it('安装越高光斑越大，对比度下降', () => {
    const con = (h: number) => { const g = gray({ height: h, noise: 0, ambient: 0, count: 9 }); g.sample(ct.raster, mk(-0.8), 0); return Math.max(...g.analog) - Math.min(...g.analog); };
    expect(con(0.03)).toBeLessThan(con(0.01));
  });
  it('故障模拟', () => {
    const g = gray({ faults: { 0: 'stuckLow', 1: 'stuckHigh' } });
    g.sample(ct.raster, mk(0), 0);
    expect(g.analog[0]).toBe(0);
    expect(g.digital[0]).toBe(1);
    expect(g.analog[1]).toBe(1);
  });
});
describe('其他传感器', () => {
  it('编码器量化：速度误差不超过一个脉冲', () => {
    const v = mk(0);
    const e = new Encoder({ enabled: true, cpr: 100 }, [0, 1], v.p.wheelRadius);
    v.ws[0].angle = 1;
    e.sample(v, 0.01);
    expect(Number.isInteger(e.counts[0])).toBe(true);
    const q = (2 * Math.PI * v.p.wheelRadius) / 100;
    expect(Math.abs(e.distance(0) - v.p.wheelRadius)).toBeLessThanOrEqual(q);
  });
  it('射线与圆、矩形求交', () => {
    expect(rayHit(0, 0, 1, 0, { kind: 'circle', x: 1, y: 0, heading: 0, hx: 0.2, hy: 0.2 })).toBeCloseTo(0.8);
    expect(rayHit(0, 0, 1, 0, { kind: 'box', x: 1, y: 0, heading: 0, hx: 0.1, hy: 0.3 })).toBeCloseTo(0.9);
    expect(rayHit(0, 0, -1, 0, { kind: 'box', x: 1, y: 0, heading: 0, hx: 0.1, hy: 0.3 })).toBe(Infinity);
  });
  it('超声波只在波束内测到障碍', () => {
    const s = new Sonar(clone(DEFAULT_SENSORS.sonar), new Rng(1), true);
    s.sample(mk(0), [{ kind: 'circle', x: 0.6, y: 0, heading: 0, hx: 0.05, hy: 0.05 }]);
    expect(s.range[0]).toBeCloseTo(0.6 - 0.05 - 0.095, 2);
    expect(s.range[1]).toBe(s.cfg.maxRange);
  });
  it('IMU 含零偏，航向由角速度积分并产生漂移', () => {
    const i = new Imu({ ...DEFAULT_SENSORS.imu, gyroNoise: 0, gyroBias: 0.02 }, new Rng(1), false);
    const v = mk(0);
    for (let k = 0; k < 200; k++) i.sample(v, 0.005);
    expect(Math.abs(i.yaw)).toBeCloseTo(0.02, 6);
  });
});
describe('PID', () => {
  const g = { kp: 2, ki: 1, kd: 0.1, iLimit: 10, outMax: 100, dTau: 0 };
  it('位置式各分量与手算一致', () => {
    const p = new Pid(g);
    p.update(1, 0.1);
    p.update(1.5, 0.1);
    expect(p.terms.p).toBeCloseTo(3);
    expect(p.terms.i).toBeCloseTo(0.1 + 0.15);
    expect(p.terms.d).toBeCloseTo(0.5);
  });
  it('增量式与位置式在未饱和时等价', () => {
    const a = new Pid(g, 'position');
    const b = new Pid(g, 'increment');
    for (let i = 0; i < 50; i++) { const e = Math.sin(i / 5); expect(b.update(e, 0.01)).toBeCloseTo(a.update(e, 0.01), 6); }
  });
  it('积分限幅与输出限幅', () => {
    const p = new Pid({ ...g, iLimit: 0.3, outMax: 1 });
    for (let i = 0; i < 1000; i++) p.update(0.2, 0.01);
    expect(p.terms.i).toBeCloseTo(0.3);
    expect(p.update(50, 0.01)).toBe(1);
  });
});
describe('线检测', () => {
  const lt = (o = {}) => new LineTracker({ count: 8, pitch: 0.012, lineWidth: 0.02, lineDark: true, forkHint: 'straight', stopOnBar: false, gapHold: 0.2, ...o });
  const f = (s: string) => [...s].map((c) => (c === '#' ? 0.07 : 0.93));
  it('线在右侧时偏差为正，左右对称', () => {
    const a = lt();
    a.update(f('.....##.'), 0.001);
    const b = lt();
    b.update(f('.##.....'), 0.001);
    expect(a.error).toBeGreaterThan(0.3);
    expect(b.error).toBeCloseTo(-a.error, 9);
  });
  it('反相线色', () => { const a = lt({ lineDark: false }); a.update(f('#####..#'), 0.001); expect(a.error).toBeGreaterThan(0.3); });
  it('全黑为路口，单侧宽线后丢线则向该侧搜索', () => {
    const a = lt();
    a.update(f('########'), 0.001);
    expect(a.state).toBe('cross');
    const b = lt();
    b.update(f('...##...'), 0.05);
    b.update(f('...#####'), 0.005);
    b.update(f('........'), 0.005);
    expect(b.state).toBe('lost');
    expect(b.searchDir).toBe(1);
  });
  it('短断线保持直行，超过距离后转入搜索', () => {
    const a = lt();
    a.update(f('...##...'), 0.05);
    a.update(f('........'), 0.05);
    expect(a.state).toBe('gap');
    a.update(f('........'), 0.2);
    expect(a.state).toBe('lost');
  });
});

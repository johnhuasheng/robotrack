import { describe, expect, it } from 'vitest';
import { clone, forwardKinematics, mixWheels, topSpeed, Vehicle, VEHICLE_PRESETS, type VehicleParams, type VehicleType } from '../src/core';

const run = (v: Vehicle, t: number, mu = 1, f?: (v: Vehicle, t: number) => void) => { for (let i = 0; i < t * 1000; i++) { f?.(v, i / 1000); v.step(0.001, mu); } };
const P = (t: VehicleType, o: Partial<VehicleParams> = {}) => ({ ...clone(VEHICLE_PRESETS[t]), ...o });

describe('运动学', () => {
  it('差速正逆运动学互逆', () => {
    for (const t of ['diff2', 'diff4', 'mecanum', 'agv'] as const) {
      const p = P(t);
      const k = forwardKinematics(p, mixWheels(p, 0.7, -1.3, t === 'mecanum' ? 0.2 : 0).wheels);
      expect(k.vx).toBeCloseTo(0.7, 9);
      expect(k.w).toBeCloseTo(-1.3, 9);
      expect(k.vy).toBeCloseTo(t === 'mecanum' ? 0.2 : 0, 9);
    }
  });
  it('阿克曼转角满足 tan δ = L·ω/v 并限幅', () => {
    const p = P('ackermann');
    expect(Math.tan(mixWheels(p, 1, 1.5).steer)).toBeCloseTo(p.wheelBase * 1.5, 9);
    expect(mixWheels(p, 0.1, 50).steer).toBe(p.maxSteer);
  });
});

describe('动力学', () => {
  it('静止且无指令时保持静止', () => {
    for (const t of Object.keys(VEHICLE_PRESETS) as VehicleType[]) {
      const v = new Vehicle(P(t));
      v.place(1, 2, 0.5);
      run(v, 2);
      const [x, y] = v.center();
      expect(Math.hypot(x - 1, y - 2)).toBeLessThan(1e-9);
    }
  });
  it('车轮法向载荷之和等于重力', () => {
    const v = new Vehicle(P('diff4'));
    run(v, 0.3, 1, (q) => q.cmd.fill(1));
    expect(v.ws.reduce((s, w) => s + w.load, 0)).toBeCloseTo(v.p.mass * 9.81, 6);
    // 加速时后轮载荷大于前轮
    const q = new Vehicle(P('diff4'));
    run(q, 0.05, 1, (c) => c.cmd.fill(1));
    expect(q.ws[2].load).toBeGreaterThan(q.ws[0].load);
  });
  it('满占空比稳态车速接近理论最高车速', () => {
    const v = new Vehicle(P('diff2'), true);
    run(v, 4, 1, (q) => q.cmd.fill(1));
    const r = v.st.vx / topSpeed(v.p);
    expect(r).toBeGreaterThan(0.9);
    expect(r).toBeLessThanOrEqual(1.001);
  });
  it('等速差动时按运动学转弯', () => {
    const v = new Vehicle(P('diff2'), true);
    run(v, 3, 1.2, (q) => { q.cmd[0] = 0.15; q.cmd[1] = 0.25; });
    const [L, R] = [v.ws[0].omega * v.p.wheelRadius, v.ws[1].omega * v.p.wheelRadius];
    expect(v.st.w).toBeCloseTo((R - L) / v.p.trackWidth, 1);
    expect(v.st.w).toBeGreaterThan(0);
  });
  it('加速度受轮胎附着力限制，低摩擦时打滑', () => {
    const go = (mu: number) => { const v = new Vehicle(P('diff2', { cg: [-0.02, 0, 0.035] }), true); let a = 0; run(v, 0.15, mu, (q) => { q.cmd.fill(1); a = Math.max(a, q.st.ax); }); return { a, slip: v.ws[0].slip, v: v.st.vx }; };
    const hi = go(1);
    const lo = go(0.15);
    expect(hi.a).toBeLessThanOrEqual(0.95 * 9.81 * 1.01);
    expect(lo.a).toBeLessThanOrEqual(0.15 * 0.95 * 9.81 * 1.01);
    expect(lo.slip).toBeGreaterThan(hi.slip);
    expect(lo.v).toBeLessThan(hi.v);
  });
  it('制动能停下，低摩擦制动距离更长', () => {
    const stop = (mu: number) => { const v = new Vehicle(P('diff2'), true); run(v, 3, 1, (q) => q.cmd.fill(0.7)); const x = v.st.x; run(v, 4, mu, (q) => q.cmd.fill(0)); expect(Math.abs(v.st.vx)).toBeLessThan(0.01); return v.st.x - x; };
    expect(stop(0.1)).toBeGreaterThan(stop(1));
  });
  it('电机死区内不动，左右电机差异导致跑偏', () => {
    const v = new Vehicle(P('diff2', { deadzone: 0.1 }));
    run(v, 1, 1, (q) => q.cmd.fill(0.08));
    expect(Math.abs(v.st.x)).toBeLessThan(1e-6);
    const m = new Vehicle(P('diff2', { mismatch: 0.08 }));
    run(m, 2, 1, (q) => q.cmd.fill(0.4));
    expect(m.st.yaw).toBeLessThan(-0.1); // 左轮更快，向右偏
  });
  it('电机响应存在延迟', () => {
    const v = new Vehicle(P('diff2', { motorTau: 0.1, deadzone: 0, mismatch: 0 }));
    run(v, 0.1, 1, (q) => q.cmd.fill(1));
    expect(v.duty[0]).toBeGreaterThan(0.6);
    expect(v.duty[0]).toBeLessThan(0.66);
  });
  it('电池电压随负载与放电下降', () => {
    const v = new Vehicle(P('diff2', { batteryMah: 20 }));
    run(v, 0.05, 1, (q) => q.cmd.fill(1));
    const a = v.battV;
    run(v, 20, 1, (q) => q.cmd.fill(1));
    expect(a).toBeLessThan(v.p.batteryV * 1.13);
    expect(v.charge).toBeGreaterThan(0);
    const idle = new Vehicle(P('diff2'));
    run(idle, 0.05);
    expect(a).toBeLessThan(idle.battV);
  });
  it('麦克纳姆轮可以横移且航向基本不变', () => {
    const p = P('mecanum');
    const v = new Vehicle(p, true);
    const w = mixWheels(p, 0, 0, 0.3).wheels.map((q) => q / topSpeed(p));
    run(v, 2, 1, (q) => { q.cmd = [...w]; });
    expect(v.st.y).toBeGreaterThan(0.3);
    expect(Math.abs(v.st.x)).toBeLessThan(0.03);
    expect(Math.abs(v.st.yaw)).toBeLessThan(0.05);
  });
  it('阿克曼车转弯半径符合几何关系', () => {
    const p = P('ackermann');
    const v = new Vehicle(p, true);
    run(v, 4, 1.2, (q) => { q.cmd.fill(0.12); q.steerCmd = 0.3; });
    const R = v.st.vx / v.st.w;
    expect(R).toBeGreaterThan((p.wheelBase / Math.tan(0.3)) * 0.85);
    expect(R).toBeLessThan((p.wheelBase / Math.tan(0.3)) * 1.25);
  });
});

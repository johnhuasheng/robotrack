import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { Rng, Vehicle, VEHICLE_PRESETS, wheelLayout, type VehicleParams } from '../src/core';
import { calibrate, cells, decode, parseForm } from '../tools/calibrate';

/** 用一辆参数已知的虚拟车完成说明书中的各项测试，读数带有实际测量会有的误差 */
function measure(p: VehicleParams, seed: number) {
  const r = new Rng(seed);
  const cpr = 1040;
  const f: Record<string, string> = { type: p.type, batteryV: String(p.batteryV), gearRatio: String(p.gearRatio), cpr: String(cpr) };
  const mm = (x: number) => (x * 1000 + r.gauss() * 0.5).toFixed(0);
  f.trackWidth = mm(p.trackWidth); f.wheelBase = mm(p.wheelBase);
  f.fiveTurns = mm(p.wheelRadius * 10 * Math.PI + r.gauss() * 0.003);
  f.mass = (p.mass * 1000).toFixed(0);
  const wheels = wheelLayout(p);
  const drive = Math.min(...wheels.map((w) => w.x));
  f.frontLoad = (((p.cg[0] - drive) / p.wheelBase) * p.mass * 1000).toFixed(0);
  f.grayAhead = mm(0.11 - drive);
  const mot = (y: number) => wheels.findIndex((w) => w.motor >= 0 && w.y * y > 0);
  // 空转：地面摩擦为 0，相当于车轮离地
  for (const d of [20, 40, 60, 80, 100]) {
    const v = new Vehicle({ ...p, crr: 0 });
    v.charge = 0.4 * p.batteryMah * 3.6;
    v.cmd.fill(d / 100);
    for (let i = 0; i < 3000; i++) v.step(0.001, 0);
    f[`spin${d}V`] = v.battV.toFixed(2);
    f[`spin${d}L`] = ((v.ws[mot(1)].omega * 60) / 2 / Math.PI + r.gauss() * 2).toFixed(0);
    f[`spin${d}R`] = ((v.ws[mot(-1)].omega * 60) / 2 / Math.PI + r.gauss() * 2).toFixed(0);
  }
  // 落地起步：60% 占空比 1 秒，每 5 ms 记录编码器累计值
  const v = new Vehicle(p);
  v.charge = 0.4 * p.batteryMah * 3.6;
  f.stepV = (p.batteryV * (0.86 + 0.27 * 0.6)).toFixed(2);
  const step: string[][] = [['时间ms', '左占空比', '右占空比', '左编码器', '右编码器']];
  const q = (y: number) => String(Math.floor((v.ws[mot(y)].angle / 2 / Math.PI) * cpr));
  for (let i = 0; i < 1400; i++) {
    const d = i >= 100 && i < 1100 ? 60 : 0;
    if (i % 5 === 0) step.push([String(i), String(d), String(d), q(1), q(-1)]);
    v.cmd.fill(d / 100);
    v.step(0.001, 0.9);
  }
  return { f, step };
}

const cars: [string, VehicleParams][] = [
  ['两轮车', { ...VEHICLE_PRESETS.diff2, mass: 0.68, wheelRadius: 0.0335, trackWidth: 0.132, wheelBase: 0.095, motorRpm: 7200, gearRatio: 20, motorTorque: 0.013, motorTau: 0.035, deadzone: 0.09, mismatch: -0.045, cg: [-0.015, 0, 0.035] }],
  ['大扭矩两轮车', { ...VEHICLE_PRESETS.diff2, mass: 1.1, motorRpm: 11000, gearRatio: 30, motorTorque: 0.03, motorTau: 0.015, deadzone: 0.02, mismatch: 0.06 }],
  ['四轮车', { ...VEHICLE_PRESETS.diff4, mass: 1.5, motorRpm: 8000, motorTorque: 0.015, motorTau: 0.05, deadzone: 0.12, mismatch: 0.02 }],
];

describe('实车参数换算', () => {
  for (const [name, p] of cars) it.each(process.env.SHOW ? [21, 22, 23, 24, 25, 26, 27, 28] : [11, 12, 13])(`${name}：由带误差的测量数据还原参数，种子 %i`, (seed) => {
    const { f, step } = measure(p, seed);
    const { vehicle: v, sensors: s } = calibrate(f, step);
    if (process.env.SHOW) console.log(name, seed, `扭矩 ${(v.motorTorque / p.motorTorque).toFixed(3)} 转速 ${(v.motorRpm / p.motorRpm).toFixed(3)} 响应 ${((v.motorTau - p.motorTau) * 1000).toFixed(1)}ms 死区 ${((v.deadzone - p.deadzone) * 100).toFixed(2)}% 差异 ${((v.mismatch - p.mismatch) * 100).toFixed(2)}% 半径 ${(v.wheelRadius / p.wheelRadius).toFixed(3)} 灰度 ${((s.gray.forward - 0.11) * 1000).toFixed(1)}mm`);
    const rel = (a: number, b: number) => Math.abs(a / b - 1);
    expect(rel(v.wheelRadius, p.wheelRadius)).toBeLessThan(0.02);
    expect(rel(v.motorRpm, p.motorRpm)).toBeLessThan(0.03);
    expect(Math.abs(v.deadzone - p.deadzone)).toBeLessThan(0.01);
    expect(Math.abs(v.mismatch - p.mismatch)).toBeLessThan(0.01);
    expect(rel(v.motorTorque, p.motorTorque)).toBeLessThan(0.15);
    expect(Math.abs(v.motorTau - p.motorTau)).toBeLessThan(0.01);
    expect(Math.abs(v.cg[0] - p.cg[0])).toBeLessThan(0.002);
    expect(Math.abs(s.gray.forward - 0.11)).toBeLessThan(0.002);
  });
  it.each(cars)('%s：给出相同占空比走一段没有用于换算的转弯路线，比默认参数更接近原车', (_, real) => {
    const { f, step } = measure(real, 14);
    // 左右占空比与时长
    const drive = (p: VehicleParams) => {
      const v = new Vehicle(p);
      v.charge = 0.4 * p.batteryMah * 3.6;
      for (const [l, r, n] of [[0.4, 0.6, 1000], [0.8, 0.6, 1000], [0.35, 0.35, 600]]) for (let i = 0; i < n; i++) {
        v.wheels.forEach((w) => { if (w.motor >= 0) v.cmd[w.motor] = w.y > 0 ? l : r; });
        v.step(0.001, 0.9);
      }
      // 轴距不同会使车体中心的定义不同，因此比较驱动轮轴中点
      return v.toWorld(Math.min(...v.wheels.map((w) => w.x)), 0);
    };
    const [a, b, d] = [real, calibrate(f, step).vehicle, VEHICLE_PRESETS[real.type]].map(drive);
    const off = (q: number[]) => Math.hypot(q[0] - a[0], q[1] - a[1]);
    if (process.env.SHOW) console.log(`路线终点 距起点 ${Math.hypot(a[0], a[1]).toFixed(2)}m，换算后相差 ${(off(b) * 1000).toFixed(0)}mm，默认参数相差 ${(off(d) * 1000).toFixed(0)}mm`);
    expect(off(b)).toBeLessThan(off(d) / 3);
  });
  it('填写表的代号都能被识别', () => {
    const src = readFileSync('tools/calibrate.ts', 'utf8');
    const form = cells(decode(readFileSync('../docs/实车测量表.csv')));
    expect(form.length).toBeGreaterThan(30);
    for (const [k] of form.slice(1)) expect(src, k).toContain(/^spin\d+[LRV]$/.test(k) ? '`spin${d}' + k.at(-1) : k === 'type' ? 'form.type' : `'${k}'`);
    expect([...calibrate(parseForm(decode(readFileSync('../docs/实车测量表.csv')))).measured]).toEqual([]);
  });
  it('没有填写的项目保留默认值，不标为实测', () => {
    const r = calibrate(parseForm('代号,项目,数值,单位\nmass,整车重量,900,g\ntrackWidth,轮距,,mm\n'));
    expect(r.vehicle.mass).toBeCloseTo(0.9);
    expect([...r.measured]).toEqual(['mass']);
    expect(r.vehicle.trackWidth).toBe(VEHICLE_PRESETS.diff2.trackWidth);
  });
  it('单位填错时报错', () => {
    expect(() => calibrate({ trackWidth: '0.145' })).toThrow('检查单位');
  });
});

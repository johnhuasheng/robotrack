/**
 * 由实车测量数据换算仿真参数。
 * 用法：npx tsx tools/calibrate.ts 测量表.csv [起步记录.csv]
 * 测量方法与表格格式见 docs/实车测量.md。没有填写的项目保留车型默认值，并在结果中标明“默认”。
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { sensorsFor, topSpeed, Vehicle, VEHICLE_PRESETS, type SensorSuite, type VehicleParams, type VehicleType } from '../src/core';

export interface SpinRow { duty: number; left: number; right: number; volt: number }
/** t 秒，duty 0..1，left、right 为车轮累计转角 rad（自起步算起） */
export interface StepRow { t: number; duty: number; left: number; right: number }
export interface Result { vehicle: VehicleParams; sensors: SensorSuite; measured: Set<string>; notes: string[] }

/** 仿真默认的地面摩擦系数，实测的总摩擦系数要除以它才是轮胎系数 */
const GROUND = 0.9;
const RPM = (2 * Math.PI) / 60;

/** Excel 另存的 CSV 可能是 GBK 编码 */
export function decode(b: Uint8Array): string {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('gbk').decode(b); }
}
export function cells(text: string): string[][] {
  return text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim()).map((l) => l.split(/[,\t，]/).map((c) => c.trim().replace(/^"|"$/g, '')));
}
export function parseForm(text: string): Record<string, string> {
  const f: Record<string, string> = {};
  for (const [k, , v] of cells(text).slice(1)) if (v) f[k] = v;
  return f;
}

/** 空载转速、死区与左右差异：转速 = R·(d−死区)/(1−死区)·(1±差异)·电压/标称电压 */
export function fitSpin(rows: SpinRow[], nominal: number) {
  let best = { err: Infinity, rpm: 0, deadzone: 0, mismatch: 0 };
  const scan = (d0: number, d1: number, ds: number, m0: number, m1: number, ms: number) => {
    for (let dz = d0; dz <= d1 + 1e-9; dz += ds) for (let m = m0; m <= m1 + 1e-9; m += ms) {
      let sxy = 0; let sxx = 0; let syy = 0;
      for (const r of rows) for (const [y, k] of [[r.left, 1 + m], [r.right, 1 - m]]) {
        const x = Math.min(1, (Math.max(0, r.duty - dz) / (1 - dz)) * k) * (r.volt / nominal);
        sxy += x * y; sxx += x * x; syy += y * y;
      }
      if (!sxx) continue;
      const err = syy - (sxy * sxy) / sxx;
      if (err < best.err) best = { err, rpm: sxy / sxx, deadzone: dz, mismatch: m };
    }
  };
  scan(0, 0.3, 0.01, -0.2, 0.2, 0.01);
  const b = best;
  scan(Math.max(0, b.deadzone - 0.01), b.deadzone + 0.01, 0.001, b.mismatch - 0.01, b.mismatch + 0.01, 0.001);
  return { ...best, rms: Math.sqrt(Math.max(0, best.err) / (rows.length * 2)) };
}

/** 用与仿真相同的车辆模型重放起步过程，返回各时刻左右轮的累计转角 */
export function replay(p: VehicleParams, rows: StepRow[], volt?: number): [number, number][] {
  const v = new Vehicle(p);
  if (volt) {
    v.battV = volt;
    v.charge = Math.min(1, Math.max(0, 1 - (volt / p.batteryV - 0.86) / 0.27)) * p.batteryMah * 3.6;
  }
  const L = v.wheels.findIndex((w) => w.motor >= 0 && w.y > 0);
  const R = v.wheels.findIndex((w) => w.motor >= 0 && w.y < 0);
  const out: [number, number][] = [];
  let k = 0;
  for (let i = 0; k < rows.length; i++) {
    while (k < rows.length && rows[k].t <= i * 0.001 + 1e-9) { out.push([v.ws[L].angle, v.ws[R].angle]); v.cmd.fill(rows[k].duty); k++; }
    v.step(0.001, GROUND);
  }
  return out;
}

/** 由落地起步记录求堵转扭矩与响应时间（只用通电段，断电后滑行还是刹车取决于驱动板） */
export function fitStep(p: VehicleParams, rows: StepRow[], volt?: number) {
  // 空转测试的转速误差会随距离累积，盖过起步瞬间的差别，因此左右轮各允许一个稳态速度修正，只比较加速过程的形状
  const cost = (T: number, tau: number) => {
    const sim = replay({ ...p, motorTorque: T, motorTau: tau }, rows, volt);
    let e = 0;
    for (const [j, m] of [[0, 'left'], [1, 'right']] as const) {
      let xy = 0; let xx = 0; let yy = 0;
      rows.forEach((r, i) => { xy += sim[i][j] * r[m]; xx += sim[i][j] ** 2; yy += r[m] ** 2; });
      e += yy - (xy * xy) / (xx || 1);
    }
    return Math.sqrt(Math.max(0, e) / (2 * rows.length));
  };
  // 扭矩与响应时间会互相抵消，同时搜索容易停在错误的位置，因此先为每个扭矩找出最佳响应时间，再比较扭矩
  const inner = (T: number) => minimize((u) => cost(T, u), 0.001, 0.15, 12);
  const base = Math.log(p.motorTorque);
  const grid = Array.from({ length: 21 }, (_, i) => base + (i - 10) * 0.25);
  const g = grid.map((x) => inner(Math.exp(x))[1]);
  // 驱动延迟与车身惯性各有一个时间常数，两者对调后起步曲线几乎相同，会出现两个解。
  // 实际小车的驱动延迟通常较小，所以在吻合程度相近的解中取响应时间最短的一个；两个解的运动基本一致。
  const found = grid.filter((_, i) => g[i] <= (g[i - 1] ?? Infinity) && g[i] <= (g[i + 1] ?? Infinity)).map((c) => {
    const [x, rms] = minimize((q) => inner(Math.exp(q))[1], c - 0.25, c + 0.25, 12);
    return { torque: Math.exp(x), tau: inner(Math.exp(x))[0], rms };
  });
  const lim = Math.min(...found.map((f) => f.rms)) * 1.5;
  return found.filter((f) => f.rms <= lim).sort((m, n) => m.tau - n.tau)[0];
}
/** 黄金分割法求单峰函数的最小值，返回 [位置, 值] */
function minimize(f: (x: number) => number, a: number, b: number, n: number): [number, number] {
  const k = (Math.sqrt(5) - 1) / 2;
  let x1 = b - k * (b - a); let x2 = a + k * (b - a);
  let f1 = f(x1); let f2 = f(x2);
  for (let i = 0; i < n; i++) {
    if (f1 < f2) { b = x2; x2 = x1; f2 = f1; x1 = b - k * (b - a); f1 = f(x1); } else { a = x1; x1 = x2; f1 = f2; x2 = a + k * (b - a); f2 = f(x2); }
  }
  return f1 < f2 ? [x1, f1] : [x2, f2];
}

export function calibrate(form: Record<string, string>, step: string[][] = []): Result {
  const measured = new Set<string>();
  const notes: string[] = [];
  const type = (form.type ?? 'diff2') as VehicleType;
  if (!VEHICLE_PRESETS[type]) throw new Error(`车型 ${form.type} 不存在，可填 ${Object.keys(VEHICLE_PRESETS).join('、')}`);
  const num = (k: string, lo: number, hi: number): number | undefined => {
    if (form[k] === undefined) return undefined;
    const x = Number(form[k]);
    if (!Number.isFinite(x)) throw new Error(`${k} 填写的“${form[k]}”不是数字`);
    if (x < lo || x > hi) throw new Error(`${k} = ${x} 超出合理范围 ${lo} 至 ${hi}，请检查单位`);
    return x;
  };
  const p: VehicleParams = JSON.parse(JSON.stringify(VEHICLE_PRESETS[type]));
  const set = (k: keyof VehicleParams, x: number | undefined) => { if (x !== undefined) { (p as unknown as Record<string, number>)[k] = x; measured.add(k); } };
  const mm = (k: string, lo: number, hi: number) => { const x = num(k, lo, hi); return x === undefined ? undefined : x / 1000; };

  // --- 尺寸与重量
  set('length', mm('length', 80, 600));
  set('width', mm('width', 60, 500));
  set('trackWidth', mm('trackWidth', 50, 400));
  set('wheelBase', mm('wheelBase', 40, 500));
  const five = mm('fiveTurns', 300, 3000);
  set('wheelRadius', five === undefined ? undefined : five / (10 * Math.PI));
  const mass = num('mass', 100, 20000);
  set('mass', mass === undefined ? undefined : mass / 1000);
  /** 驱动轮轴（四轮车为后轴）相对车体中心的位置，与 wheelLayout 一致 */
  const axle = type === 'agv' ? 0 : p.wheelBase * (type === 'diff2' ? -0.375 : -0.5);
  const front = num('frontLoad', 0, 20000);
  if (front !== undefined && mass !== undefined && type !== 'agv') {
    if (front >= mass) throw new Error('frontLoad 应小于整车重量');
    p.cg[0] = axle + (p.wheelBase * front) / mass;
    measured.add('cg');
  }
  const pull = num('pullForce', 0, 20000);
  if (pull !== undefined && mass !== undefined) {
    const drive = type === 'diff2' && front !== undefined ? mass - front : mass;
    set('mu', pull / drive / GROUND);
    if (type === 'diff2' && front === undefined) notes.push('没有 frontLoad，摩擦系数按全车重量估算，会偏小。');
  }

  // --- 电机与电池
  set('batteryV', num('batteryV', 3, 60));
  set('gearRatio', num('gearRatio', 1, 200));
  const sensors = sensorsFor(type);
  const cpr = num('cpr', 4, 200000);
  if (cpr !== undefined) { sensors.encoder.cpr = cpr; measured.add('cpr'); } else sensors.encoder.cpr = 104 * p.gearRatio;
  const spins: SpinRow[] = [];
  for (const d of [20, 40, 60, 80, 100]) {
    const left = num(`spin${d}L`, 0, 5000);
    const right = num(`spin${d}R`, 0, 5000);
    if (left === undefined || right === undefined) continue;
    const volt = num(`spin${d}V`, 2, 60);
    if (volt === undefined) notes.push(`空转 ${d}% 没有填电池电压，按标称电压计算。`);
    spins.push({ duty: d / 100, left, right, volt: volt ?? p.batteryV });
  }
  if (spins.length >= 3) {
    const s = fitSpin(spins, p.batteryV);
    set('motorRpm', s.rpm * p.gearRatio); set('deadzone', s.deadzone); set('mismatch', s.mismatch);
    notes.push(`空转转速：计算值与实测平均相差 ${s.rms.toFixed(1)} rpm（${((s.rms / s.rpm) * 100).toFixed(1)}%）。`);
  } else if (spins.length) notes.push('空转数据少于 3 档，没有使用。');
  const st = num('stallTorque', 0.001, 100);
  // 仿真中车轮端扭矩 = 电机轴扭矩 × 减速比 × 0.85
  set('motorTorque', st === undefined ? undefined : st / (p.gearRatio * 0.85));
  set('stallCurrent', num('stallCurrent', 0.05, 50));

  // --- 落地起步
  if (step.length) {
    if (cpr === undefined) throw new Error('使用起步记录需要先填写 cpr');
    if (!measured.has('motorRpm')) throw new Error('使用起步记录需要先完成空转测试');
    const raw = step.filter((r) => r.slice(0, 5).every((c) => c !== '' && Number.isFinite(Number(c)))).map((r) => r.map(Number));
    const a = raw.findIndex((r) => r[1] !== 0 || r[2] !== 0);
    if (a < 0) throw new Error('起步记录中占空比始终为 0');
    let b = raw.findIndex((r, i) => i > a && r[1] === 0 && r[2] === 0);
    if (b < 0) b = raw.length;
    const on = raw.slice(a, b);
    if (on.length < 20) throw new Error('起步记录的通电段少于 20 行');
    if (on.some((r) => r[1] !== r[2])) throw new Error('起步测试要求左右占空比相同');
    const k = (2 * Math.PI) / cpr;
    const rows = on.map((r) => ({ t: (r[0] - on[0][0]) / 1000, duty: r[1] / 100, left: (r[3] - on[0][3]) * k, right: (r[4] - on[0][4]) * k }));
    if (rows.at(-1)!.left <= 0 || rows.at(-1)!.right <= 0) throw new Error('起步记录中编码器没有增加，请检查编码器方向');
    const s = fitStep(p, rows, num('stepV', 2, 60));
    set('motorTorque', s.torque); set('motorTau', s.tau);
    const end = rows.at(-1)!;
    notes.push(`起步过程：计算值与实测平均相差 ${(s.rms * p.wheelRadius * 1000).toFixed(1)} 毫米，全程 ${(((end.left + end.right) / 2) * p.wheelRadius * 1000).toFixed(0)} 毫米。`);
    if (s.rms > 0.03 * end.left) notes.push('起步过程吻合不好，请检查车轮是否打滑、占空比和编码器数据。');
  }

  // --- 灰度阵列
  const g = sensors.gray;
  const count = num('grayCount', 3, 24);
  if (count !== undefined) { g.count = Math.round(count); measured.add('grayCount'); }
  const pitch = mm('grayPitch', 3, 40);
  if (pitch !== undefined) { g.pitch = pitch; measured.add('grayPitch'); }
  const gh = mm('grayHeight', 1, 60);
  if (gh !== undefined) { g.height = gh; measured.add('grayHeight'); }
  const ahead = mm('grayAhead', 10, 500);
  if (ahead !== undefined) { g.forward = axle + ahead; measured.add('grayForward'); }
  return { vehicle: p, sensors, measured, notes };
}

export function report({ vehicle: v, sensors: s, measured, notes }: Result): string {
  const rows: [string, string, string][] = [
    ['length', '车体尺寸 / 车身长度', `${(v.length * 1000).toFixed(0)} mm`], ['width', '车体尺寸 / 车身宽度', `${(v.width * 1000).toFixed(0)} mm`],
    ['mass', '车体尺寸 / 整车质量', `${v.mass.toFixed(2)} kg`], ['trackWidth', '车体尺寸 / 轮距', `${(v.trackWidth * 1000).toFixed(0)} mm`],
    ['wheelBase', '车体尺寸 / 轴距', `${(v.wheelBase * 1000).toFixed(0)} mm`], ['cg', '车体尺寸 / 重心前后', `${(v.cg[0] * 1000).toFixed(0)} mm`],
    ['wheelRadius', '车轮与动力 / 轮胎半径', `${(v.wheelRadius * 1000).toFixed(1)} mm`], ['mu', '车轮与动力 / 轮胎摩擦系数', v.mu.toFixed(2)],
    ['motorRpm', '车轮与动力 / 电机空载转速', `${v.motorRpm.toFixed(0)} rpm`], ['motorTorque', '车轮与动力 / 电机堵转扭矩', `${(v.motorTorque * 1000).toFixed(1)} mN·m`],
    ['gearRatio', '车轮与动力 / 减速比', `${v.gearRatio}`], ['motorTau', '误差模型 / 电机响应时间', `${(v.motorTau * 1000).toFixed(0)} ms`],
    ['deadzone', '误差模型 / 电机死区', `${(v.deadzone * 100).toFixed(1)} %`], ['mismatch', '误差模型 / 左右电机差异', `${(v.mismatch * 100).toFixed(1)} %`],
    ['batteryV', '误差模型 / 电池电压', `${v.batteryV} V`],
    ['grayCount', '传感器 / 路数', `${s.gray.count}`], ['grayPitch', '传感器 / 探头间距', `${(s.gray.pitch * 1000).toFixed(1)} mm`],
    ['grayForward', '传感器 / 前向安装位置', `${(s.gray.forward * 1000).toFixed(0)} mm`], ['grayHeight', '传感器 / 安装高度', `${(s.gray.height * 1000).toFixed(0)} mm`],
  ];
  return [`车型：${v.name}，理论最高车速 ${topSpeed(v).toFixed(2)} m/s`, ...rows.map(([k, l, x]) => `${measured.has(k) ? '实测' : '默认'}  ${l} = ${x}`), ...notes.map((n) => `说明：${n}`)].join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [form, step] = process.argv.slice(2);
  if (!form) { console.error('用法：npx tsx tools/calibrate.ts 测量表.csv [起步记录.csv]'); process.exit(1); }
  try {
    console.log(report(calibrate(parseForm(decode(readFileSync(form))), step ? cells(decode(readFileSync(step))) : [])));
  } catch (e) { console.error(`无法换算：${(e as Error).message}`); process.exit(1); }
}

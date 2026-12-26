/** 传感器模型。所有读数都由仿真环境（反射率图、障碍物几何、车辆运动）计算，再叠加误差模型。 */
import { clamp, Rng, type Vec2 } from './math';
import { sampleRaster, type Obstacle, type Raster } from './track';
import type { Vehicle } from './vehicle';

export type GrayFault = 'ok' | 'stuckHigh' | 'stuckLow' | 'weak' | 'noisy';

export interface GrayConfig {
  enabled: boolean;
  count: number;
  /** 相邻探头间距 m */
  pitch: number;
  /** 阵列中心相对车体几何中心的前向距离 */
  forward: number;
  /** 安装高度 m */
  height: number;
  /** 阵列绕竖轴的安装偏角 rad */
  angle: number;
  /** 数字量阈值 0..1（反射率） */
  threshold: number;
  noise: number;
  /** 环境光干扰 0..1 */
  ambient: number;
  period: number;
  faults: Record<number, GrayFault>;
}
export interface EncoderConfig {
  enabled: boolean;
  /** 轮端每转脉冲数（线数×倍频×减速比） */
  cpr: number;
}
export interface SonarConfig {
  enabled: boolean;
  /** 探头安装：前向、侧向、朝向角 */
  mounts: { x: number; y: number; angle: number }[];
  /** 探测半角 rad */
  halfAngle: number;
  maxRange: number;
  minRange: number;
  noise: number;
  period: number;
}
export interface ImuConfig {
  enabled: boolean;
  /** rad/s 1σ */
  gyroNoise: number;
  gyroBias: number;
  /** m/s² 1σ */
  accNoise: number;
  accBias: number;
  period: number;
}
export interface CameraConfig {
  enabled: boolean;
  width: number;
  height: number;
  fps: number;
  /** 垂直视场角（度） */
  fov: number;
  mountHeight: number;
  forward: number;
  /** 俯仰角（度，向下为正） */
  pitch: number;
  noise: number;
  /** 曝光系数，1 为标准 */
  exposure: number;
  /** 自动曝光波动幅度 */
  exposureDrift: number;
}
export interface SensorSuite {
  gray: GrayConfig;
  encoder: EncoderConfig;
  sonar: SonarConfig;
  imu: ImuConfig;
  camera: CameraConfig;
}

export const DEFAULT_SENSORS: SensorSuite = {
  gray: { enabled: true, count: 8, pitch: 0.012, forward: 0.105, height: 0.01, angle: 0, threshold: 0.5, noise: 0.015, ambient: 0.03, period: 0.002, faults: {} },
  encoder: { enabled: true, cpr: 1560 },
  sonar: {
    enabled: true,
    mounts: [
      { x: 0.095, y: 0, angle: 0 },
      { x: 0.03, y: 0.07, angle: Math.PI / 2 },
      { x: 0.03, y: -0.07, angle: -Math.PI / 2 },
    ],
    halfAngle: 0.13, maxRange: 2, minRange: 0.02, noise: 0.003, period: 0.02,
  },
  imu: { enabled: true, gyroNoise: 0.01, gyroBias: 0.008, accNoise: 0.05, accBias: 0.03, period: 0.005 },
  camera: { enabled: false, width: 320, height: 240, fps: 30, fov: 62, mountHeight: 0.15, forward: 0.07, pitch: 38, noise: 0.02, exposure: 1, exposureDrift: 0.05 },
};

/** 各探头在车体系中的位置。下标 0 为最左侧探头。 */
export function grayLayout(c: GrayConfig): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i < c.count; i++) {
    const off = ((c.count - 1) / 2 - i) * c.pitch;
    out.push([c.forward - Math.sin(c.angle) * off, Math.cos(c.angle) * off]);
  }
  return out;
}

/** 光斑内采样方向（中心 + 两圈） */
const SPOT: [number, number, number][] = [[0, 0, 2]];
for (let i = 0; i < 6; i++) SPOT.push([Math.cos((i * Math.PI) / 3) * 0.6, Math.sin((i * Math.PI) / 3) * 0.6, 1]);
for (let i = 0; i < 6; i++) SPOT.push([Math.cos((i * Math.PI) / 3 + 0.5), Math.sin((i * Math.PI) / 3 + 0.5), 0.5]);
const SPOT_W = SPOT.reduce((s, p) => s + p[2], 0);

/** 单个探头的真实反射率：对其下方光斑面积加权采样。光斑随安装高度增大。 */
export function graySpot(raster: Raster, x: number, y: number, height: number): number {
  const r = 0.0015 + height * 0.35;
  let v = 0;
  for (const [dx, dy, w] of SPOT) v += w * sampleRaster(raster, x + dx * r, y + dy * r);
  return v / SPOT_W;
}

export class GraySensor {
  analog: number[];
  digital: number[];
  constructor(readonly cfg: GrayConfig, private rng: Rng, private ideal: boolean) {
    this.analog = new Array(cfg.count).fill(1);
    this.digital = new Array(cfg.count).fill(0);
  }
  /** analog 为归一化 ADC 读数（反射率越高越大）；digital 1 表示低于阈值（深色） */
  sample(raster: Raster, veh: Vehicle, t: number) {
    const c = this.cfg;
    const pos = grayLayout(c);
    // 高度偏离最佳 10mm 时，回波信号衰减
    const gain = 1 / (1 + ((c.height - 0.01) / 0.02) ** 2);
    for (let i = 0; i < c.count; i++) {
      const [wx, wy] = veh.toWorld(pos[i][0], pos[i][1]);
      let v = graySpot(raster, wx, wy, c.height) * gain;
      if (!this.ideal) {
        v += c.ambient * (0.6 + 0.4 * Math.sin(2 * Math.PI * 100 * t + i));
        v += c.noise * this.rng.gauss();
        const f = c.faults[i] ?? 'ok';
        if (f === 'stuckHigh') v = 1;
        else if (f === 'stuckLow') v = 0;
        else if (f === 'weak') v = v * 0.45;
        else if (f === 'noisy') v += 0.35 * this.rng.gauss();
      }
      v = clamp(v, 0, 1);
      this.analog[i] = Math.round(v * 4095) / 4095; // 12 位 ADC
      this.digital[i] = v < c.threshold ? 1 : 0;
    }
  }
}

export class Encoder {
  counts: number[];
  private prev: number[];
  speeds: number[];
  constructor(readonly cfg: EncoderConfig, private wheelIdx: number[], private radius: number) {
    this.counts = wheelIdx.map(() => 0);
    this.prev = wheelIdx.map(() => 0);
    this.speeds = wheelIdx.map(() => 0);
  }
  /** 按采样周期读取：脉冲数取整，速度由脉冲差分得到，带有量化误差 */
  sample(veh: Vehicle, dt: number) {
    const k = this.cfg.cpr / (2 * Math.PI);
    for (let i = 0; i < this.wheelIdx.length; i++) {
      const c = Math.floor(veh.ws[this.wheelIdx[i]].angle * k);
      this.speeds[i] = (((c - this.prev[i]) / k) * this.radius) / dt;
      this.prev[i] = c;
      this.counts[i] = c;
    }
  }
  distance(i: number) {
    return (this.counts[i] / this.cfg.cpr) * 2 * Math.PI * this.radius;
  }
}

export interface RayTarget {
  kind: 'circle' | 'box';
  x: number;
  y: number;
  heading: number;
  hx: number;
  hy: number;
}

export function rayHit(ox: number, oy: number, dx: number, dy: number, t: RayTarget): number {
  if (t.kind === 'circle') {
    const fx = ox - t.x;
    const fy = oy - t.y;
    const b = fx * dx + fy * dy;
    const c = fx * fx + fy * fy - t.hx * t.hx;
    if (c <= 0) return 0;
    const D = b * b - c;
    if (D < 0) return Infinity;
    const d = -b - Math.sqrt(D);
    return d >= 0 ? d : Infinity;
  }
  const c = Math.cos(t.heading);
  const s = Math.sin(t.heading);
  const px = (ox - t.x) * c + (oy - t.y) * s;
  const py = -(ox - t.x) * s + (oy - t.y) * c;
  const vx = dx * c + dy * s;
  const vy = -dx * s + dy * c;
  let t0 = -Infinity;
  let t1 = Infinity;
  for (const [p, v, h] of [[px, vx, t.hx], [py, vy, t.hy]]) {
    if (Math.abs(v) < 1e-12) {
      if (Math.abs(p) > h) return Infinity;
      continue;
    }
    const a = (-h - p) / v;
    const b = (h - p) / v;
    t0 = Math.max(t0, Math.min(a, b));
    t1 = Math.min(t1, Math.max(a, b));
  }
  if (t0 > t1 || t1 < 0) return Infinity;
  return Math.max(0, t0);
}

export function obstacleTarget(o: Obstacle, t: number): RayTarget {
  let { x, y } = o;
  if (o.motion && o.motion.period > 0) {
    const k = Math.sin((2 * Math.PI * t) / o.motion.period);
    x += o.motion.ax * k;
    y += o.motion.ay * k;
  }
  if (o.type === 'cone' || o.type === 'cylinder') return { kind: 'circle', x, y, heading: o.heading, hx: o.w / 2, hy: o.w / 2 };
  return { kind: 'box', x, y, heading: o.heading, hx: o.l / 2, hy: o.w / 2 };
}

export class Sonar {
  range: number[];
  constructor(readonly cfg: SonarConfig, private rng: Rng, private ideal: boolean) {
    this.range = cfg.mounts.map(() => cfg.maxRange);
  }
  /** 锥形波束：9 条射线取最近回波；入射角过大时回波丢失 */
  sample(veh: Vehicle, targets: RayTarget[]) {
    const c = this.cfg;
    c.mounts.forEach((m, k) => {
      const [ox, oy] = veh.toWorld(m.x, m.y);
      let best = Infinity;
      for (let i = -4; i <= 4; i++) {
        const a = veh.st.yaw + m.angle + (i / 4) * c.halfAngle;
        const dx = Math.cos(a);
        const dy = Math.sin(a);
        for (const t of targets) best = Math.min(best, rayHit(ox, oy, dx, dy, t));
      }
      let r = Math.min(best, c.maxRange);
      if (!this.ideal && r < c.maxRange) {
        r += (c.noise + 0.004 * r) * this.rng.gauss();
        if (this.rng.next() < 0.003) r = c.maxRange; // 偶发丢波
      }
      this.range[k] = clamp(r, c.minRange, c.maxRange);
    });
  }
}

export class Imu {
  ax = 0;
  ay = 0;
  az = 9.81;
  gz = 0;
  yaw = 0;
  roll = 0;
  pitch = 0;
  private bg: number;
  private ba: number;
  constructor(readonly cfg: ImuConfig, private rng: Rng, private ideal: boolean) {
    this.bg = ideal ? 0 : cfg.gyroBias * (rng.next() < 0.5 ? -1 : 1);
    this.ba = ideal ? 0 : cfg.accBias;
  }
  sample(veh: Vehicle, dt: number) {
    const c = this.cfg;
    const n = this.ideal ? 0 : 1;
    this.ax = veh.st.ax + this.ba + n * c.accNoise * this.rng.gauss();
    this.ay = veh.st.ay + this.ba + n * c.accNoise * this.rng.gauss();
    this.az = 9.81 + n * c.accNoise * this.rng.gauss();
    this.gz = veh.st.w + this.bg + n * c.gyroNoise * this.rng.gauss();
    this.yaw += this.gz * dt; // 姿态角由陀螺积分得到，会随零偏漂移
    this.roll = veh.roll + n * 0.002 * this.rng.gauss();
    this.pitch = veh.pitch + n * 0.002 * this.rng.gauss();
  }
}

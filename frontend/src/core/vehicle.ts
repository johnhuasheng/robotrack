/**
 * 车辆动力学。
 *
 * 平面三自由度刚体（纵向、横向、横摆）+ 每个车轮独立转动自由度 + 直流电机模型。
 * 车身受到的力只来自轮胎与地面的滑移摩擦、滚动阻力和碰撞冲量，
 * 不存在任何直接改写车身位姿的寻迹逻辑。
 *
 * 车体坐标系：x 向前，y 向左，z 向上；状态量位于质心。
 */
import { clamp, solveLinear, type Vec2 } from './math';

export type VehicleType = 'diff2' | 'diff4' | 'ackermann' | 'mecanum' | 'agv';

export interface VehicleParams {
  type: VehicleType;
  name: string;
  length: number;
  width: number;
  /** 整车质量 kg */
  mass: number;
  wheelRadius: number;
  wheelWidth: number;
  /** 左右轮距 */
  trackWidth: number;
  /** 前后轴距 */
  wheelBase: number;
  /** 电机轴空载转速 rpm（标称电压下） */
  motorRpm: number;
  /** 电机轴堵转扭矩 N·m */
  motorTorque: number;
  gearRatio: number;
  /** 轮胎摩擦系数，与地面系数相乘 */
  mu: number;
  /** 质心相对车体几何中心 [前, 左, 离地高] */
  cg: [number, number, number];
  color: string;
  /** 电机电气+驱动响应时间常数 s */
  motorTau: number;
  /** 占空比死区 */
  deadzone: number;
  /** 左右电机增益差异：左 (1+m)，右 (1-m) */
  mismatch: number;
  batteryV: number;
  batteryR: number;
  batteryMah: number;
  /** 单电机堵转电流 A */
  stallCurrent: number;
  /** 滚动阻力系数 */
  crr: number;
  maxSteer: number;
  steerRate: number;
}

const base = {
  mu: 0.95,
  motorTau: 0.02,
  deadzone: 0.04,
  mismatch: 0.03,
  batteryV: 7.4,
  batteryR: 0.12,
  batteryMah: 2200,
  stallCurrent: 2.4,
  crr: 0.015,
  maxSteer: 0.55,
  steerRate: 6,
};

export const VEHICLE_PRESETS: Record<VehicleType, VehicleParams> = {
  diff2: {
    ...base, type: 'diff2', name: '两轮差速小车', length: 0.2, width: 0.15, mass: 0.85, wheelRadius: 0.0325, wheelWidth: 0.026,
    trackWidth: 0.145, wheelBase: 0.11, motorRpm: 9000, motorTorque: 0.02, gearRatio: 15, cg: [-0.02, 0, 0.035], color: '#e8751a',
  },
  diff4: {
    ...base, type: 'diff4', name: '四轮差速小车', length: 0.23, width: 0.16, mass: 1.25, wheelRadius: 0.0325, wheelWidth: 0.026,
    trackWidth: 0.16, wheelBase: 0.115, motorRpm: 9000, motorTorque: 0.022, gearRatio: 18, cg: [0, 0, 0.04], color: '#2f7fe0', batteryV: 11.1,
  },
  ackermann: {
    ...base, type: 'ackermann', name: '阿克曼转向小车', length: 0.27, width: 0.17, mass: 1.3, wheelRadius: 0.0325, wheelWidth: 0.027,
    trackWidth: 0.155, wheelBase: 0.17, motorRpm: 11000, motorTorque: 0.024, gearRatio: 14, cg: [-0.01, 0, 0.035], color: '#c8342b',
  },
  mecanum: {
    ...base, type: 'mecanum', name: '麦克纳姆轮小车', length: 0.25, width: 0.17, mass: 1.6, wheelRadius: 0.0375, wheelWidth: 0.034,
    trackWidth: 0.18, wheelBase: 0.15, motorRpm: 9000, motorTorque: 0.026, gearRatio: 20, cg: [0, 0, 0.045], color: '#3b8f5a', mu: 0.8, batteryV: 11.1,
  },
  agv: {
    ...base, type: 'agv', name: '工业 AGV 运输车', length: 0.38, width: 0.26, mass: 6.5, wheelRadius: 0.045, wheelWidth: 0.03,
    trackWidth: 0.22, wheelBase: 0.28, motorRpm: 6000, motorTorque: 0.06, gearRatio: 25, cg: [0, 0, 0.07], color: '#e0b01f', batteryV: 24, stallCurrent: 4, batteryR: 0.08, batteryMah: 6000, crr: 0.012,
  },
};

export interface WheelDef {
  id: string;
  /** 相对车体几何中心 */
  x: number;
  y: number;
  kind: 'drive' | 'free' | 'caster';
  /** 电机编号，-1 为无 */
  motor: number;
  steer: boolean;
  /** 麦轮辊子轴角度，普通轮为 null */
  roller: number | null;
}

export function wheelLayout(p: VehicleParams): WheelDef[] {
  const w = p.trackWidth / 2;
  const b = p.wheelBase / 2;
  const mk = (id: string, x: number, y: number, kind: WheelDef['kind'], motor: number, steer = false, roller: number | null = null): WheelDef => ({ id, x, y, kind, motor, steer, roller });
  const q = Math.PI / 4;
  switch (p.type) {
    case 'diff2':
      return [mk('左轮', -b * 0.75, w, 'drive', 0), mk('右轮', -b * 0.75, -w, 'drive', 1), mk('万向轮', b * 1.25, 0, 'caster', -1)];
    case 'agv':
      return [
        mk('左轮', 0, w, 'drive', 0), mk('右轮', 0, -w, 'drive', 1),
        mk('脚轮1', b, w * 0.7, 'caster', -1), mk('脚轮2', b, -w * 0.7, 'caster', -1),
        mk('脚轮3', -b, w * 0.7, 'caster', -1), mk('脚轮4', -b, -w * 0.7, 'caster', -1),
      ];
    case 'diff4':
      return [mk('左前', b, w, 'drive', 0), mk('右前', b, -w, 'drive', 1), mk('左后', -b, w, 'drive', 2), mk('右后', -b, -w, 'drive', 3)];
    case 'ackermann':
      return [mk('左后', -b, w, 'drive', 0), mk('右后', -b, -w, 'drive', 1), mk('左前', b, w, 'free', -1, true), mk('右前', b, -w, 'free', -1, true)];
    case 'mecanum':
      return [
        mk('左前', b, w, 'drive', 0, false, -q), mk('右前', b, -w, 'drive', 1, false, q),
        mk('左后', -b, w, 'drive', 2, false, q), mk('右后', -b, -w, 'drive', 3, false, -q),
      ];
  }
}

/** 理论最高车速 m/s */
export function topSpeed(p: VehicleParams) {
  return ((p.motorRpm / 60) * 2 * Math.PI * p.wheelRadius) / p.gearRatio;
}

export interface VehicleState {
  /** 质心世界坐标 */
  x: number;
  y: number;
  yaw: number;
  /** 车体系速度 */
  vx: number;
  vy: number;
  w: number;
  /** 车体系加速度（上一步） */
  ax: number;
  ay: number;
}

export interface WheelState {
  omega: number;
  angle: number;
  steer: number;
  load: number;
  slip: number;
  fx: number;
  fy: number;
}

const G = 9.81;

export class Vehicle {
  readonly wheels: WheelDef[];
  readonly nMotors: number;
  st: VehicleState = { x: 0, y: 0, yaw: 0, vx: 0, vy: 0, w: 0, ax: 0, ay: 0 };
  ws: WheelState[];
  /** 滤波后的实际占空比 */
  duty: number[];
  /** 指令占空比 */
  cmd: number[];
  steerCmd = 0;
  steer = 0;
  battV: number;
  current = 0;
  /** 已消耗电荷 C */
  charge = 0;
  energy = 0;
  inertia: number;
  roll = 0;
  pitch = 0;
  private axF = 0;
  private ayF = 0;
  private staticInv: number[][] | null = null;

  constructor(readonly p: VehicleParams, readonly ideal = false) {
    this.wheels = wheelLayout(p);
    this.nMotors = Math.max(...this.wheels.map((w) => w.motor)) + 1;
    this.ws = this.wheels.map(() => ({ omega: 0, angle: 0, steer: 0, load: 0, slip: 0, fx: 0, fy: 0 }));
    this.duty = new Array(this.nMotors).fill(0);
    this.cmd = new Array(this.nMotors).fill(0);
    this.battV = p.batteryV;
    this.inertia = (p.mass * (p.length ** 2 + p.width ** 2)) / 12;
    this.prepareLoads();
    this.updateLoads(0, 0);
  }

  /** 设置车体几何中心位姿（仅用于发车摆放与裁判复位） */
  place(x: number, y: number, yaw: number) {
    const [cx, cy] = this.p.cg;
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    this.st = { x: x + c * cx - s * cy, y: y + s * cx + c * cy, yaw, vx: 0, vy: 0, w: 0, ax: 0, ay: 0 };
    for (const w of this.ws) { w.omega = 0; w.slip = 0; }
    this.duty.fill(0);
    this.cmd.fill(0);
    this.steer = this.steerCmd = this.axF = this.ayF = 0;
  }

  /** 车体几何中心世界坐标 */
  center(): Vec2 {
    return this.toWorld(0, 0);
  }
  /** 车体系点 → 世界 */
  toWorld(bx: number, by: number): Vec2 {
    const c = Math.cos(this.st.yaw);
    const s = Math.sin(this.st.yaw);
    const x = bx - this.p.cg[0];
    const y = by - this.p.cg[1];
    return [this.st.x + c * x - s * y, this.st.y + s * x + c * y];
  }
  /** 车体几何中心处的车体系速度 */
  centerVel(): Vec2 {
    return [this.st.vx + this.st.w * this.p.cg[1], this.st.vy - this.st.w * this.p.cg[0]];
  }

  private prepareLoads() {
    // 法向载荷取 N_i = a + b x_i + c y_i（最小范数平衡解），满足力与力矩平衡
    const { cg } = this.p;
    const r = this.wheels.map((w) => [1, w.x - cg[0], w.y - cg[1]]);
    const A = [0, 1, 2].map((i) => [0, 1, 2].map((j) => r.reduce((s, q) => s + q[i] * q[j], 0)));
    const inv = [0, 1, 2].map((k) => solveLinear(A, [0, 1, 2].map((i) => (i === k ? 1 : 0))));
    this.staticInv = inv;
  }

  private updateLoads(ax: number, ay: number) {
    const { mass, cg } = this.p;
    const b = [mass * G, -mass * ax * cg[2], -mass * ay * cg[2]];
    const inv = this.staticInv!;
    const c = [0, 1, 2].map((i) => inv[0][i] * b[0] + inv[1][i] * b[1] + inv[2][i] * b[2]);
    let sum = 0;
    this.wheels.forEach((w, i) => {
      const n = Math.max(0, c[0] + c[1] * (w.x - cg[0]) + c[2] * (w.y - cg[1]));
      this.ws[i].load = n;
      sum += n;
    });
    const k = (mass * G) / (sum || 1);
    for (const w of this.ws) w.load *= k;
  }

  /** 前进一个物理步。groundMu 为地面摩擦系数。 */
  step(dt: number, groundMu: number) {
    const p = this.p;
    const st = this.st;
    // --- 电机驱动响应
    const tau = this.ideal ? 0 : p.motorTau;
    for (let m = 0; m < this.nMotors; m++) {
      let u = clamp(this.cmd[m], -1, 1);
      if (!this.ideal) {
        u = Math.abs(u) < p.deadzone ? 0 : (Math.sign(u) * (Math.abs(u) - p.deadzone)) / (1 - p.deadzone);
        u *= this.wheels[this.wheels.findIndex((w) => w.motor === m)].y > 0 ? 1 + p.mismatch : 1 - p.mismatch;
        u = clamp(u, -1, 1);
      }
      this.duty[m] += tau > 0 ? (u - this.duty[m]) * Math.min(1, dt / tau) : u - this.duty[m];
    }
    // --- 舵机
    const ds = clamp(clamp(this.steerCmd, -p.maxSteer, p.maxSteer) - this.steer, -p.steerRate * dt, p.steerRate * dt);
    this.steer += this.ideal ? clamp(this.steerCmd, -p.maxSteer, p.maxSteer) - this.steer : ds;

    this.updateLoads(this.axF, this.ayF);

    const volt = this.ideal ? 1 : this.battV / p.batteryV;
    const n = p.gearRatio;
    const w0 = (p.motorRpm / 60) * 2 * Math.PI;
    const Ts = p.motorTorque * n * 0.85;
    const bEmf = (Ts * n) / w0;
    // 轮系等效惯量 = 车轮 + 减速比平方 × 电机转子
    const mWheel = 0.035 * (p.wheelRadius / 0.0325) ** 3;
    const Jw = 0.5 * mWheel * p.wheelRadius ** 2;
    const Jd = Jw + n * n * 4e-7 * (p.motorTorque / 0.02);
    const r = p.wheelRadius;
    const mu = p.mu * groundMu;
    const speed = Math.hypot(st.vx, st.vy);
    const s0 = Math.max(0.03, 0.06 * speed);

    let Fx = 0;
    let Fy = 0;
    let Mz = 0;
    let I = 0;
    for (let i = 0; i < this.wheels.length; i++) {
      const d = this.wheels[i];
      const w = this.ws[i];
      const rx = d.x - p.cg[0];
      const ry = d.y - p.cg[1];
      const ux = st.vx - st.w * ry;
      const uy = st.vy + st.w * rx;
      let fx = 0;
      let fy = 0;
      if (d.kind === 'caster') {
        const v = Math.hypot(ux, uy);
        const f = (0.02 * w.load) / Math.sqrt(v * v + 0.02 * 0.02);
        fx = -f * ux;
        fy = -f * uy;
        w.omega = v / 0.01;
        if (v > 0.01) w.steer = Math.atan2(uy, ux);
      } else {
        let delta = 0;
        if (d.steer) {
          const t = Math.tan(this.steer);
          delta = Math.atan((p.wheelBase * t) / (p.wheelBase - d.y * t));
        }
        w.steer = delta;
        const c = Math.cos(delta);
        const s = Math.sin(delta);
        const vl = ux * c + uy * s;
        const vt = -ux * s + uy * c;
        let J = Jw;
        let T0 = 0;
        let b = 0;
        if (d.motor >= 0) {
          J = Jd;
          T0 = Ts * this.duty[d.motor] * volt;
          b = bEmf;
        }
        // 滚动阻力矩（平滑符号函数，低速线性化）
        const Trr = p.crr * w.load * r;
        const brr = Trr / Math.sqrt(w.omega * w.omega + 1);
        let fl: number;
        let ft: number;
        if (d.roller === null) {
          const sl = w.omega * r - vl;
          const sn = Math.hypot(sl, vt);
          const k = (mu * w.load) / Math.sqrt(s0 * s0 + sn * sn);
          // 半隐式更新轮速，保证大滑移刚度下稳定
          let om = (J * w.omega + dt * (T0 + r * k * vl)) / (J + dt * (b + brr + r * r * k));
          fl = k * (om * r - vl);
          ft = -k * vt;
          // 合力不得超出摩擦圆；超出时按极限摩擦力重新计算轮速
          const lim = mu * w.load;
          const mag = Math.hypot(fl, ft);
          if (mag > lim) {
            fl *= lim / mag;
            ft *= lim / mag;
            om = (J * w.omega + dt * (T0 - r * fl)) / (J + dt * (b + brr));
          }
          w.omega = om;
          w.slip = sn;
        } else {
          const el = Math.cos(d.roller);
          const et = Math.sin(d.roller);
          const ve = vl * el + vt * et;
          const sl = w.omega * r * el - ve;
          const k = (mu * w.load) / Math.sqrt(s0 * s0 + sl * sl);
          let om = (J * w.omega + dt * (T0 + r * el * k * ve)) / (J + dt * (b + brr + r * r * el * el * k));
          let f = k * (om * r * el - ve);
          const lim = mu * w.load;
          if (Math.abs(f) > lim) {
            f = Math.sign(f) * lim;
            om = (J * w.omega + dt * (T0 - r * el * f)) / (J + dt * (b + brr));
          }
          // 辊子自身滚动的小阻力
          const vf = -vl * et + vt * el;
          const fr = (-0.03 * w.load * vf) / Math.sqrt(vf * vf + 0.0004);
          fl = f * el - fr * et;
          ft = f * et + fr * el;
          w.omega = om;
          w.slip = Math.abs(sl);
        }
        if (d.motor >= 0) I += p.stallCurrent * Math.abs(this.duty[d.motor]) * Math.abs(this.duty[d.motor] * volt - (w.omega * n) / w0);
        fx = fl * c - ft * s;
        fy = fl * s + ft * c;
      }
      w.angle += w.omega * dt;
      w.fx = fx;
      w.fy = fy;
      Fx += fx;
      Fy += fy;
      Mz += rx * fy - ry * fx;
    }
    const ax = Fx / p.mass;
    const ay = Fy / p.mass;
    st.ax = ax;
    st.ay = ay;
    // 载荷转移低通，避免代数环
    const kf = Math.min(1, dt / 0.01);
    this.axF += (ax - this.axF) * kf;
    this.ayF += (ay - this.ayF) * kf;
    const kp = Math.min(1, dt / 0.05);
    this.pitch += (-ax * 0.006 - this.pitch) * kp;
    this.roll += (ay * 0.006 - this.roll) * kp;

    st.w += (Mz / this.inertia) * dt;
    // 旋转坐标系下的速度更新
    const nvx = st.vx + (ax + st.w * st.vy) * dt;
    const nvy = st.vy + (ay - st.w * st.vx) * dt;
    st.vx = nvx;
    st.vy = nvy;
    const yawMid = st.yaw + st.w * dt * 0.5;
    const c = Math.cos(yawMid);
    const s = Math.sin(yawMid);
    st.x += (c * st.vx - s * st.vy) * dt;
    st.y += (s * st.vx + c * st.vy) * dt;
    st.yaw += st.w * dt;

    // --- 电池
    this.current = I + 0.15;
    this.charge += this.current * dt;
    this.energy += this.battV * this.current * dt;
    const soc = clamp(1 - this.charge / (p.batteryMah * 3.6), 0, 1);
    const voc = p.batteryV * (0.86 + 0.27 * soc);
    this.battV = this.ideal ? p.batteryV : voc - p.batteryR * this.current;
  }

  /** 施加冲量（世界系），作用点为世界坐标 */
  impulse(jx: number, jy: number, px: number, py: number) {
    const st = this.st;
    const c = Math.cos(st.yaw);
    const s = Math.sin(st.yaw);
    st.vx += (c * jx + s * jy) / this.p.mass;
    st.vy += (-s * jx + c * jy) / this.p.mass;
    st.w += ((px - st.x) * jy - (py - st.y) * jx) / this.inertia;
  }
  velAt(px: number, py: number): Vec2 {
    const st = this.st;
    const c = Math.cos(st.yaw);
    const s = Math.sin(st.yaw);
    return [c * st.vx - s * st.vy - st.w * (py - st.y), s * st.vx + c * st.vy + st.w * (px - st.x)];
  }
}

/** 车体速度指令 → 各电机轮目标线速度（逆运动学） */
export function mixWheels(p: VehicleParams, v: number, w: number, vy = 0): { wheels: number[]; steer: number } {
  const h = p.trackWidth / 2;
  const l = p.wheelBase / 2;
  switch (p.type) {
    case 'diff2':
    case 'agv':
      return { wheels: [v - w * h, v + w * h], steer: 0 };
    case 'diff4':
      return { wheels: [v - w * h, v + w * h, v - w * h, v + w * h], steer: 0 };
    case 'mecanum': {
      const k = (h + l) * w;
      return { wheels: [v - vy - k, v + vy + k, v + vy - k, v - vy + k], steer: 0 };
    }
    case 'ackermann': {
      const vv = Math.abs(v) < 0.05 ? 0.05 * (v < 0 ? -1 : 1) : v;
      const steer = clamp(Math.atan((p.wheelBase * w) / vv), -p.maxSteer, p.maxSteer);
      const wr = (v * Math.tan(steer)) / p.wheelBase;
      return { wheels: [v - wr * h, v + wr * h], steer };
    }
  }
}

/** 差速/麦轮正运动学：轮速 → (vx, vy, w) */
export function forwardKinematics(p: VehicleParams, wheels: number[]): { vx: number; vy: number; w: number } {
  const h = p.trackWidth / 2;
  const l = p.wheelBase / 2;
  if (p.type === 'mecanum') {
    const [a, b, c, d] = wheels;
    return { vx: (a + b + c + d) / 4, vy: (-a + b + c - d) / 4, w: (-a + b - c + d) / (4 * (h + l)) };
  }
  const L = p.type === 'diff4' ? (wheels[0] + wheels[2]) / 2 : wheels[0];
  const R = p.type === 'diff4' ? (wheels[1] + wheels[3]) / 2 : wheels[1];
  return { vx: (L + R) / 2, vy: 0, w: (R - L) / (2 * h) };
}

/**
 * 内置控制算法。
 *
 * 每个算法声明所需的数据来源（requires），引擎只把声明过的数据放进 ControlFrame。
 * 传感器类算法拿不到 map / pose 字段。
 */
import { clamp, wrapAngle, type Vec2 } from './math';
import { LineTracker, LINE_STATE_CN, Pid, type LineConfig, type PidTerms } from './control';
import type { Obstacle, Polyline } from './track';
import { project, pointAt } from './track';
import { obstacleTarget } from './sensors';

export type Requirement = 'gray' | 'encoder' | 'imu' | 'sonar' | 'camera' | 'map' | 'pose';
export const REQ_CN: Record<Requirement, string> = { gray: '灰度阵列', encoder: '编码器', imu: 'IMU', sonar: '超声波', camera: '摄像头', map: '赛道地图', pose: '定位系统' };

export interface VisionResult {
  seq: number;
  ok: boolean;
  /** 归一化横向偏差，线在右为正 */
  error: number;
  /** 引导线方向角 rad，向右为正 */
  heading: number;
  curvature: number;
  confidence: number;
  junction: string;
  /** 停止带前沿到车体中心的距离 m，未识别到时没有该字段 */
  stop?: number;
  ms: number;
}
export interface MapInfo {
  x: ArrayLike<number>;
  y: ArrayLike<number>;
  main: Polyline;
  obstacles: Obstacle[];
}
export interface ControlFrame {
  t: number;
  dt: number;
  gray?: { analog: number[]; digital: number[] };
  encoder?: { counts: number[]; left: number; right: number; speed: number; distance: number };
  imu?: { ax: number; ay: number; az: number; gz: number; yaw: number; roll: number; pitch: number };
  sonar?: { front: number; left: number; right: number };
  vision?: VisionResult | null;
  map?: MapInfo;
  /** 定位系统给出的车体中心位姿（含噪声） */
  pose?: { x: number; y: number; yaw: number };
}
export interface ControlOutput {
  /** 车速指令 m/s */
  v: number;
  /** 转向控制量（左右轮差速的一半），正为右转，m/s */
  u: number;
  vy?: number;
  /** 算法自己测得的偏差（用于显示） */
  error: number;
  terms: PidTerms;
  state: string;
  path?: Vec2[];
}
export interface Controller {
  update(f: ControlFrame): ControlOutput;
}
export interface CarInfo {
  track: number;
  wheelBase: number;
  ackermann: boolean;
  maxSteer: number;
  topSpeed: number;
  length: number;
  width: number;
  /** 赛规是否要求停在停止带前 */
  stopOnBar?: boolean;
}
export type Params = Record<string, number>;
export interface ParamSpec { key: string; label: string; min: number; max: number; step: number; def: number; unit?: string; tip?: string; options?: string[] }

const P = (key: string, label: string, def: number, min: number, max: number, step: number, unit = '', tip = ''): ParamSpec => ({ key, label, def, min, max, step, unit, tip });

const SPEED = P('speed', '基础速度', 0.6, 0.1, 2.5, 0.01, 'm/s', '直道上的目标车速');
const SLOW = P('slow', '弯道减速系数', 0.55, 0, 0.95, 0.01, '', '偏差越大减速越多，0 为不减速');
const ACCEL = P('accel', '加速度上限', 2.5, 0.3, 10, 0.1, 'm/s²');
const GAP = P('gapHold', '断线保持距离', 0.22, 0, 0.6, 0.01, 'm', '丢线后按原方向直行的最大距离');
const OUT = P('outMax', '最大输出', 0.9, 0.1, 2.5, 0.01, 'm/s');
const ILIM = P('iLimit', '积分限幅', 0.2, 0, 1, 0.01, 'm/s');
const DTAU = P('dTau', '微分滤波时间常数', 0.01, 0, 0.1, 0.001, 's');
const SEARCH = P('search', '搜索角速度', 5, 1, 12, 0.1, 'rad/s');
export const PERIOD = P('period', '控制周期', 0.01, 0.002, 0.05, 0.001, 's', '控制算法采样周期，独立于物理步长');
const pid = (kp: number, ki: number, kd: number): ParamSpec[] => [P('kp', 'Kp', kp, 0, 4, 0.01), P('ki', 'Ki', ki, 0, 5, 0.01), P('kd', 'Kd', kd, 0, 0.3, 0.001)];

export interface AlgorithmInfo {
  id: string;
  name: string;
  requires: Requirement[];
  params: ParamSpec[];
  summary: string;
  formula: string[];
  pros: string;
  cons: string;
  condition: string;
  /** 推荐的示例赛道 */
  demo: string;
  /** 自动调参的默认搜索变量 */
  tune: string[];
}

const COMMON = [SPEED, SLOW, ACCEL, GAP, SEARCH, PERIOD];

export const ALGORITHMS: AlgorithmInfo[] = [
  {
    id: 'bang', name: '基础逻辑判断寻迹', requires: ['gray'], params: [P('speed', '基础速度', 0.35, 0.1, 1.5, 0.01, 'm/s'), P('small', '小转向量', 0.12, 0, 1, 0.01, 'm/s'), P('big', '大转向量', 0.3, 0, 1.5, 0.01, 'm/s'), GAP, SEARCH, ACCEL, PERIOD],
    summary: '只使用数字量。中间探头压线直行，内侧探头压线小幅修正，外侧探头压线大幅修正。', formula: ['u = 0 / ±u_{小} / ±u_{大}'],
    pros: '逻辑直观，不需要标定模拟量，适合入门。', cons: '控制量不连续，车身左右摆动，速度难以提高。', condition: '灰度阵列，速度建议低于 0.5 m/s。', demo: 'oval', tune: ['speed', 'small', 'big'],
  },
  {
    id: 'weighted', name: '灰度加权平均寻迹', requires: ['gray'], params: [P('kp', 'Kp', 0.5, 0, 4, 0.01), OUT, ...COMMON],
    summary: '以各探头的深度值为权重求引导线的重心位置，再用比例控制转向。', formula: ['e = Σ(wᵢ·xᵢ) / Σwᵢ', 'u = Kp·e'],
    pros: '偏差连续，精度优于探头间距。', cons: '没有阻尼，增益偏大时会振荡。', condition: '灰度阵列（模拟量）。', demo: 'rounded', tune: ['kp', 'speed'],
  },
  {
    id: 'pd', name: 'PD 寻迹', requires: ['gray'], params: [...pid(0.5, 0, 0.015).filter((p) => p.key !== 'ki'), DTAU, OUT, ...COMMON],
    summary: '在比例控制上加入偏差变化率，提前抑制摆动。', formula: ['u = Kp·e + Kd·de/dt'],
    pros: '响应快，阻尼好，是循迹小车最常用的方案。', cons: '微分项放大噪声；左右电机差异会留下稳态偏差。', condition: '灰度阵列。', demo: 'sbend', tune: ['kp', 'kd', 'speed'],
  },
  {
    id: 'pid', name: 'PID 寻迹', requires: ['gray'], params: [...pid(0.5, 0.3, 0.015), { ...P('incremental', '算式', 0, 0, 1, 1), options: ['位置式', '增量式'] }, ILIM, DTAU, OUT, ...COMMON],
    summary: '比例、积分、微分共同作用。Ki 或 Kd 设为 0 即得到 P、PI、PD 控制。', formula: ['u = Kp·e + Ki·∫e dt + Kd·de/dt', 'Δu = Kp(eₖ−eₖ₋₁) + Ki·eₖT + Kd(eₖ−2eₖ₋₁+eₖ₋₂)/T'],
    pros: '可消除电机差异造成的稳态偏差。', cons: '参数耦合，积分过大会在弯道后超调。', condition: '灰度阵列。', demo: 'rounded', tune: ['kp', 'ki', 'kd', 'speed'],
  },
  {
    id: 'cascade', name: '串级 PID 寻迹', requires: ['gray', 'imu'], params: [P('kp', '外环 Kp', 7, 0, 40, 0.1), P('ki', '外环 Ki', 0, 0, 20, 0.1), P('kd', '外环 Kd', 0.22, 0, 3, 0.01), P('kpw', '内环 Kp', 0.015, 0, 0.3, 0.001), P('kiw', '内环 Ki', 0.15, 0, 3, 0.01), ILIM, DTAU, OUT, ...COMMON],
    summary: '外环由线偏差给出目标角速度，内环用陀螺仪闭环跟踪该角速度。', formula: ['ω* = PID(e)', 'u = ω*·B/2 + PI(ω* − ω)'],
    pros: '内环抑制打滑、电压与电机差异，直线更稳。', cons: '需要 IMU，参数更多。', condition: '灰度阵列与 IMU。', demo: 'fast', tune: ['kp', 'kd', 'kpw', 'speed'],
  },
  {
    id: 'vision', name: '摄像头视觉寻迹', requires: ['camera'], params: [P('kp', 'Kp', 0.25, 0, 4, 0.01), P('ki', 'Ki', 0, 0, 5, 0.01), P('kd', 'Kd', 0.02, 0, 0.3, 0.001), P('kh', '航向增益', 0.1, 0, 2, 0.01), ILIM, P('dTau', '微分滤波时间常数', 0.03, 0, 0.2, 0.001, 's'), OUT, P('speed', '基础速度', 0.4, 0.1, 1.5, 0.01, 'm/s'), SLOW, ACCEL, GAP, SEARCH, PERIOD],
    summary: 'OpenCV 处理车载摄像头的实际渲染图像，提取中心线偏差与方向，再做 PID 控制。', formula: ['u = PID(e) + Kh·ψ'],
    pros: '可以看到前方线形，能提前减速。', cons: '受光照、视场与图像延迟影响，计算量大。', condition: '摄像头，需要后端视觉服务运行。', demo: 'rounded', tune: [],
  },
  {
    id: 'pursuit', name: 'Pure Pursuit 路径跟踪', requires: ['map', 'pose'], params: [P('look', '基础前视距离', 0.09, 0.03, 0.6, 0.005, 'm'), P('kv', '速度前视系数', 0.1, 0, 0.6, 0.01, 's'), P('speed', '基础速度', 0.8, 0.1, 2.5, 0.01, 'm/s'), P('alat', '侧向加速度上限', 3, 0.5, 8, 0.1, 'm/s²'), ACCEL, OUT, PERIOD],
    summary: '在已知路径上取前视点，按过该点的圆弧行驶。', formula: ['Ld = L₀ + kᵥ·v', 'κ = 2·sin(α) / Ld', 'ω = v·κ'],
    pros: '几何意义清楚，对定位噪声不敏感。', cons: '弯道会切内线，前视距离需要折中。', condition: '需要完整赛道地图与定位系统，不属于传感器寻迹。', demo: 'gp', tune: ['look', 'kv', 'speed'],
  },
  {
    id: 'stanley', name: 'Stanley 路径跟踪', requires: ['map', 'pose'], params: [P('k', '横向增益', 4, 0.2, 15, 0.1), P('soft', '软化速度', 0.2, 0.01, 1, 0.01, 'm/s'), P('speed', '基础速度', 0.8, 0.1, 2.5, 0.01, 'm/s'), P('alat', '侧向加速度上限', 3, 0.5, 8, 0.1, 'm/s²'), ACCEL, OUT, PERIOD],
    summary: '以前轴位置计算横向误差，与航向误差合成转向角。', formula: ['δ = ψₑ + arctan(k·eₑ / (v + vₛ))'],
    pros: '收敛性好，稳态误差小。', cons: '曲率突变时有滞后，低速易抖动。', condition: '需要完整赛道地图与定位系统。为阿克曼车设计，差速车使用等效轴距。', demo: 'gp', tune: ['k', 'speed'],
  },
  {
    id: 'lqr', name: 'LQR 控制', requires: ['map', 'pose'], params: [P('qe', '横向误差权重', 60, 1, 500, 1), P('qh', '航向误差权重', 4, 0.1, 50, 0.1), P('r', '控制权重', 0.12, 0.01, 5, 0.01), P('speed', '基础速度', 0.8, 0.1, 2.5, 0.01, 'm/s'), P('alat', '侧向加速度上限', 3, 0.5, 8, 0.1, 'm/s²'), ACCEL, OUT, PERIOD],
    summary: '对误差模型求解离散黎卡提方程得到最优反馈，并加曲率前馈。', formula: ['x = [eₑ, ψₑ]ᵀ', 'min Σ xᵀQx + R·Δω²', 'ω = v·κ − K·x'],
    pros: '增益由权重自动得到，随速度调度。', cons: '依赖模型与状态测量，未考虑打滑。', condition: '需要完整赛道地图与定位系统。', demo: 'gp', tune: ['qe', 'qh', 'r', 'speed'],
  },
  {
    id: 'astar', name: 'A* 路径规划', requires: ['map', 'pose'], params: [P('horizon', '规划距离', 1.1, 0.5, 2.5, 0.05, 'm'), P('margin', '障碍膨胀', 0.03, 0, 0.15, 0.005, 'm'), P('look', '前视距离', 0.13, 0.05, 0.5, 0.005, 'm'), P('speed', '基础速度', 0.5, 0.1, 1.5, 0.01, 'm/s'), P('alat', '侧向加速度上限', 2, 0.5, 8, 0.1, 'm/s²'), ACCEL, OUT, PERIOD],
    summary: '在代价栅格上用启发函数搜索绕开障碍的路径，再用 Pure Pursuit 跟踪。', formula: ['f(n) = g(n) + h(n)', 'h(n) = 到目标的欧氏距离'],
    pros: '展开节点少，结果仍为最优。', cons: '需要栅格地图；路径有折线感，需要平滑。', condition: '需要地图（含障碍物）与定位系统。', demo: 'avoid', tune: [],
  },
  {
    id: 'dijkstra', name: 'Dijkstra 路径规划', requires: ['map', 'pose'], params: [P('horizon', '规划距离', 1.1, 0.5, 2.5, 0.05, 'm'), P('margin', '障碍膨胀', 0.03, 0, 0.15, 0.005, 'm'), P('look', '前视距离', 0.13, 0.05, 0.5, 0.005, 'm'), P('speed', '基础速度', 0.5, 0.1, 1.5, 0.01, 'm/s'), P('alat', '侧向加速度上限', 2, 0.5, 8, 0.1, 'm/s²'), ACCEL, OUT, PERIOD],
    summary: '按累计代价由近到远扩展全部方向，直到到达目标。', formula: ['g(m) = min(g(n) + c(n, m))'],
    pros: '不需要启发函数，保证最优。', cons: '展开节点明显多于 A*。', condition: '需要地图（含障碍物）与定位系统。', demo: 'avoid', tune: [],
  },
  {
    id: 'avoid', name: '超声波动态避障', requires: ['gray', 'encoder', 'imu', 'sonar'], params: [...pid(0.5, 0.2, 0.015), ILIM, DTAU, OUT, P('trigger', '触发距离', 0.24, 0.1, 0.6, 0.01, 'm'), P('wait', '等待时间', 0.6, 0, 3, 0.1, 's', '先停车等待，移动障碍离开后继续直行'), P('side', '绕行侧移', 0.25, 0.12, 0.5, 0.01, 'm'), { ...SPEED, def: 0.45 }, SLOW, ACCEL, GAP, SEARCH, PERIOD],
    summary: '平时灰度循迹；前方超声波触发后停车等待，障碍未离开则用陀螺仪与编码器绕行，侧向超声波确认越过后回到引导线。', formula: ['d < d₀ → 停车 → 转出 → 平行通过 → 转回 → 重新循线'],
    pros: '完全依靠传感器，不需要地图，可应对移动障碍。', cons: '绕行固定从左侧，弯道内的障碍可能绕行失败。', condition: '灰度、超声波、IMU、编码器。仅支持能原地转向的车型。', demo: 'avoid', tune: [],
  },
];
export const algoById = (id: string) => ALGORITHMS.find((a) => a.id === id);
export function defaultParams(id: string): Params {
  const a = algoById(id);
  return Object.fromEntries((a?.params ?? [SPEED, PERIOD]).map((p) => [p.key, p.def]));
}

// ============================================================ 实现

const NOTERM: PidTerms = { p: 0, i: 0, d: 0, u: 0 };

class SpeedPlan {
  v = 0;
  to(target: number, accel: number, dt: number) {
    // 减速允许更快
    this.v += clamp(target - this.v, -accel * 2.5 * dt, accel * dt);
    return this.v;
  }
}

abstract class GrayBase implements Controller {
  line: LineTracker;
  sp = new SpeedPlan();
  eF = 0;
  constructor(public p: Params, line: LineConfig, protected car: CarInfo) {
    this.line = new LineTracker(line);
  }
  abstract steer(e: number, f: ControlFrame): { u: number; terms: PidTerms };
  reset() {}
  update(f: ControlFrame): ControlOutput {
    const { p } = this;
    this.line.c.gapHold = p.gapHold;
    this.line.update(f.gray!.analog, this.sp.v * f.dt);
    const e = this.line.error;
    const st = this.line.state;
    if (st === 'stop') {
      this.sp.v = 0;
      return { v: 0, u: 0, error: 0, terms: NOTERM, state: LINE_STATE_CN.stop };
    }
    if (st === 'lost') {
      this.reset();
      this.eF = 1;
      const v = this.sp.to(this.car.ackermann ? 0.22 : 0.0, p.accel * 3, f.dt);
      const w = this.car.ackermann ? 20 : p.search;
      const u = (this.line.searchDir * w * this.car.track) / 2;
      return { v, u, error: e, terms: { ...NOTERM, u }, state: LINE_STATE_CN.lost };
    }
    const { u, terms } = this.steer(e, f);
    const a = Math.abs(e);
    this.eF = a > this.eF ? a : this.eF + (a - this.eF) * Math.min(1, f.dt / 0.12);
    const v = this.sp.to(p.speed * Math.max(0.25, 1 - (p.slow ?? 0) * this.eF), p.accel, f.dt);
    return { v, u, error: e, terms, state: LINE_STATE_CN[st] };
  }
}

class Bang extends GrayBase {
  steer(e: number, f: ControlFrame) {
    const p = this.p;
    // 只用数字量：按压线探头所在区域分级
    const n = f.gray!.digital.length;
    const on = f.gray!.digital.map((d, i) => (this.line.c.lineDark ? d : 1 - d) * (i - (n - 1) / 2));
    const act = f.gray!.digital.filter((d) => (this.line.c.lineDark ? d : 1 - d)).length;
    let k = act && this.line.state === 'line' ? on.reduce((a, b) => a + b, 0) / act / ((n - 1) / 2) : e;
    k = Math.abs(k) < 0.18 ? 0 : k;
    const u = k === 0 ? 0 : Math.sign(k) * (Math.abs(k) < 0.5 ? p.small : p.big);
    return { u, terms: { p: u, i: 0, d: 0, u } };
  }
}
class GrayPid extends GrayBase {
  pid = new Pid({ kp: 0, ki: 0, kd: 0, iLimit: 0, outMax: 1, dTau: 0 });
  reset() { this.pid.reset(); }
  steer(e: number, f: ControlFrame) {
    const p = this.p;
    this.pid.mode = p.incremental ? 'increment' : 'position';
    this.pid.g = { kp: p.kp ?? 0, ki: p.ki ?? 0, kd: p.kd ?? 0, iLimit: p.iLimit ?? 0, outMax: p.outMax, dTau: p.dTau ?? 0 };
    const u = this.pid.update(e, f.dt);
    return { u, terms: this.pid.terms };
  }
}
class Cascade extends GrayBase {
  outer = new Pid({ kp: 0, ki: 0, kd: 0, iLimit: 3, outMax: 25, dTau: 0 });
  inner = new Pid({ kp: 0, ki: 0, kd: 0, iLimit: 0, outMax: 1, dTau: 0 });
  reset() { this.outer.reset(); this.inner.reset(); }
  steer(e: number, f: ControlFrame) {
    const p = this.p;
    this.outer.g = { kp: p.kp, ki: p.ki, kd: p.kd, iLimit: 4, outMax: 25, dTau: p.dTau };
    this.inner.g = { kp: p.kpw, ki: p.kiw, kd: 0, iLimit: p.iLimit, outMax: p.outMax, dTau: 0 };
    const w = this.outer.update(e, f.dt); // 目标角速度，右转为正
    const fb = this.inner.update(w - -f.imu!.gz, f.dt);
    const u = clamp((w * this.car.track) / 2 + fb, -p.outMax, p.outMax);
    const k = this.car.track / 2;
    const t = this.outer.terms;
    return { u, terms: { p: t.p * k, i: t.i * k + fb, d: t.d * k, u } };
  }
}

class Vision implements Controller {
  pid = new Pid({ kp: 0, ki: 0, kd: 0, iLimit: 0, outMax: 1, dTau: 0 });
  sp = new SpeedPlan();
  seq = -1;
  tLast = 0;
  u = 0;
  e = 0;
  lost = 0;
  corner = 0;
  cornerD = 9;
  stopD = Infinity;
  constructor(public p: Params, private car: CarInfo) {}
  update(f: ControlFrame): ControlOutput {
    const p = this.p;
    const r = f.vision;
    if (!r) return { v: 0, u: 0, error: 0, terms: NOTERM, state: '等待图像' };
    let state = r.junction || '循线';
    if (r.seq !== this.seq) {
      const dt = Math.max(f.dt, f.t - this.tLast);
      this.seq = r.seq;
      this.tLast = f.t;
      if (this.car.stopOnBar && r.stop !== undefined) this.stopD = r.stop;
      if (r.ok) {
        this.pid.g = { kp: p.kp, ki: p.ki, kd: p.kd, iLimit: p.iLimit, outMax: p.outMax, dTau: p.dTau };
        this.e = r.error;
        this.u = clamp(this.pid.update(r.error, dt) + p.kh * r.heading, -p.outMax, p.outMax);
        this.lost = 0;
        // 直角会在车头越过后离开画面，记住转向供丢线后使用
        if (r.junction === '左直角' || r.junction === '右直角') { this.corner = r.junction === '左直角' ? -1 : 1; this.cornerD = 0; }
      }
    }
    if (this.stopD < Infinity) {
      // 停止带进入画面近端盲区后，用已行驶距离推算剩余距离
      this.stopD -= this.sp.v * f.dt;
      const left = this.stopD - this.car.length / 2;
      const v = left <= 0 ? this.sp.to(0, p.accel * 3, f.dt) : this.sp.to(Math.min(p.speed, Math.max(0.08, Math.sqrt(p.accel * left))), p.accel * 2, f.dt);
      if (!r.ok || left <= 0) this.u *= 0.9;
      return { v, u: v > 0 ? this.u : 0, error: this.e, terms: { ...this.pid.terms, u: this.u }, state: left <= 0 ? '停车' : '接近停止带' };
    }
    this.cornerD += this.sp.v * f.dt;
    if (this.cornerD > 0.35) this.corner = 0;
    if (!r.ok) {
      this.lost += this.sp.v * f.dt;
      state = '断线直行';
      if (this.lost > (this.corner ? 0.02 : p.gapHold) || Math.abs(this.e) > 0.6 || this.sp.v < 0.01) {
        this.lost = 1;
        const v = this.sp.to(this.car.ackermann ? 0.2 : 0, p.accel * 2, f.dt);
        const u = ((this.corner || Math.sign(this.e) || 1) * p.search * 0.6 * this.car.track) / 2;
        return { v, u, error: this.e, terms: { ...NOTERM, u }, state: '丢线搜索' };
      }
      this.u *= 0.9;
    }
    const sev = Math.min(1, Math.max(Math.abs(this.e), Math.abs(r.heading) * 0.9));
    const v = this.sp.to(p.speed * Math.max(0.3, Math.min(this.corner ? 0.6 : 1, 1 - p.slow * sev)), p.accel, f.dt);
    return { v, u: this.u, error: this.e, terms: { ...this.pid.terms, u: this.u }, state };
  }
}

/** 地图类跟踪算法公共部分 */
abstract class MapBase implements Controller {
  sp = new SpeedPlan();
  s: number | undefined;
  constructor(public p: Params, protected car: CarInfo) {}
  protected locate(f: ControlFrame, fwd: number) {
    const q = f.pose!;
    const x = q.x + Math.cos(q.yaw) * fwd;
    const y = q.y + Math.sin(q.yaw) * fwd;
    const pr = project(f.map!.main, x, y, this.s);
    this.s = pr.s;
    return pr;
  }
  /** 根据前方曲率与制动距离规划速度 */
  protected planSpeed(f: ControlFrame, s: number) {
    const p = this.p;
    const m = f.map!.main;
    let v = p.speed;
    const horizon = 0.1 + (this.sp.v * this.sp.v) / p.accel;
    for (let d = 0; d <= horizon; d += 0.03) {
      if (!m.closed && s + d > m.length) break;
      const k = Math.abs(pointAt(m, s + d).curvature);
      const vc = Math.max(0.18, Math.sqrt(p.alat / Math.max(k, 0.05)));
      v = Math.min(v, Math.sqrt(vc * vc + 2 * p.accel * d));
    }
    return this.sp.to(v, p.accel, f.dt);
  }
  /** 曲率 → 差速量 */
  protected out(v: number, w: number, e: number, state: string, path?: Vec2[]): ControlOutput {
    const u = clamp((-w * this.car.track) / 2, -this.p.outMax, this.p.outMax);
    return { v, u, error: clamp(e / 0.042, -3, 3), terms: { p: u, i: 0, d: 0, u }, state, path };
  }
  abstract update(f: ControlFrame): ControlOutput;
}
class Pursuit extends MapBase {
  update(f: ControlFrame) {
    const pr = this.locate(f, 0);
    const v = this.planSpeed(f, pr.s);
    const Ld = this.p.look + this.p.kv * v;
    const g = pointAt(f.map!.main, pr.s + Ld);
    const q = f.pose!;
    const a = wrapAngle(Math.atan2(g.y - q.y, g.x - q.x) - q.yaw);
    const L = Math.hypot(g.x - q.x, g.y - q.y);
    return this.out(v, (2 * v * Math.sin(a)) / Math.max(L, 0.03), pr.d, '跟踪', [[q.x, q.y], [g.x, g.y]]);
  }
}
class Stanley extends MapBase {
  update(f: ControlFrame) {
    const L = this.car.wheelBase;
    const pr = this.locate(f, L / 2);
    const v = this.planSpeed(f, pr.s);
    const psi = wrapAngle(pr.heading - f.pose!.yaw);
    const lim = this.car.ackermann ? this.car.maxSteer : 1.2;
    const d = clamp(psi + Math.atan2(-this.p.k * pr.d, v + this.p.soft), -lim, lim);
    return this.out(v, (v * Math.tan(d)) / L, pr.d, '跟踪');
  }
}

/** 二维离散 LQR：x=[e,ψ], e'=e+v·dt·ψ, ψ'=ψ+dt·Δω，迭代求解黎卡提方程 */
export function solveLqr(v: number, dt: number, qe: number, qh: number, r: number): [number, number] {
  const a = v * dt;
  let p11 = qe, p12 = 0, p22 = qh;
  let k1 = 0, k2 = 0;
  for (let i = 0; i < 400; i++) {
    // A=[[1,a],[0,1]], B=[0,dt]
    const s = r + dt * dt * p22;
    k1 = (dt * p12) / s;
    k2 = (dt * (p12 * a + p22)) / s;
    const n11 = qe + p11 - k1 * k1 * s;
    const n12 = p11 * a + p12 - k1 * k2 * s;
    const n22 = qh + a * a * p11 + 2 * a * p12 + p22 - k2 * k2 * s;
    const diff = Math.abs(n11 - p11) + Math.abs(n12 - p12) + Math.abs(n22 - p22);
    p11 = n11; p12 = n12; p22 = n22;
    if (diff < 1e-9 * (1 + p11)) break;
  }
  return [k1, k2];
}
class Lqr extends MapBase {
  private key = '';
  private K: [number, number] = [0, 0];
  update(f: ControlFrame) {
    const p = this.p;
    const pr = this.locate(f, 0);
    const v = this.planSpeed(f, pr.s);
    const vq = Math.max(0.15, Math.round(v * 20) / 20);
    const key = [vq, f.dt, p.qe, p.qh, p.r].join();
    if (key !== this.key) {
      this.K = solveLqr(vq, f.dt, p.qe, p.qh, p.r);
      this.key = key;
    }
    const psi = wrapAngle(f.pose!.yaw - pr.heading);
    const k = pointAt(f.map!.main, pr.s + v * 0.04).curvature;
    const w = v * k - this.K[0] * pr.d - this.K[1] * psi;
    return this.out(v, w, pr.d, '跟踪');
  }
}

export interface GridPlan { path: Vec2[]; expanded: number; cost: number }
/** 栅格最短路。useH 为真时是 A*，否则为 Dijkstra。cost 返回单元代价（Infinity 为障碍）。 */
export function gridSearch(w: number, h: number, start: [number, number], goal: [number, number], cost: (i: number, j: number) => number, useH: boolean): GridPlan | null {
  const n = w * h;
  const g = new Float64Array(n).fill(Infinity);
  const from = new Int32Array(n).fill(-1);
  const done = new Uint8Array(n);
  const heapK: number[] = [];
  const heapF: number[] = [];
  const push = (k: number, f: number) => {
    let i = heapK.length;
    heapK.push(k); heapF.push(f);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heapF[p] <= heapF[i]) break;
      [heapF[p], heapF[i]] = [heapF[i], heapF[p]];
      [heapK[p], heapK[i]] = [heapK[i], heapK[p]];
      i = p;
    }
  };
  const pop = () => {
    const k = heapK[0];
    const lk = heapK.pop()!;
    const lf = heapF.pop()!;
    if (heapK.length) {
      heapK[0] = lk; heapF[0] = lf;
      let i = 0;
      for (;;) {
        let m = i;
        const a = 2 * i + 1;
        if (a < heapF.length && heapF[a] < heapF[m]) m = a;
        if (a + 1 < heapF.length && heapF[a + 1] < heapF[m]) m = a + 1;
        if (m === i) break;
        [heapF[m], heapF[i]] = [heapF[i], heapF[m]];
        [heapK[m], heapK[i]] = [heapK[i], heapK[m]];
        i = m;
      }
    }
    return k;
  };
  const H = (i: number, j: number) => (useH ? Math.hypot(i - goal[0], j - goal[1]) : 0);
  const s = start[1] * w + start[0];
  const e = goal[1] * w + goal[0];
  g[s] = 0;
  push(s, H(...start));
  let expanded = 0;
  while (heapK.length) {
    const k = pop();
    if (done[k]) continue;
    done[k] = 1;
    expanded++;
    if (k === e) {
      const path: Vec2[] = [];
      for (let q = k; q !== -1; q = from[q]) path.push([q % w, (q / w) | 0]);
      return { path: path.reverse(), expanded, cost: g[e] };
    }
    const i = k % w;
    const j = (k / w) | 0;
    for (let dj = -1; dj <= 1; dj++)
      for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue;
        const a = i + di;
        const b = j + dj;
        if (a < 0 || b < 0 || a >= w || b >= h) continue;
        const q = b * w + a;
        if (done[q]) continue;
        const c = cost(a, b);
        if (!isFinite(c)) continue;
        const ng = g[k] + Math.hypot(di, dj) * c;
        if (ng < g[q]) {
          g[q] = ng;
          from[q] = k;
          push(q, ng + H(a, b));
        }
      }
  }
  return null;
}

const KEEP_COST = 5; // 每米偏离上次路径增加的单元代价
const KEEP_RANGE = 0.2; // 超过该距离后代价不再增加，米
const YIELD_TIME = 1.6; // 让行判断的预测时间，秒
const YIELD_GAP = 0.05; // 让行时车体与障碍之间至少保留的间隙，米
const PREDICT = 1.5; // 障碍位置最长预测时间，秒
const OBSERVE = 0.1; // 观测障碍位置的间隔，秒
class Planner extends MapBase {
  path: Vec2[] = [];
  private seen: { t: number; at: { x: number; y: number }[] }[] = [];
  private waiting = false;
  tPlan = -1;
  expanded = 0;
  fail = false;
  constructor(p: Params, car: CarInfo, private astar: boolean) { super(p, car); }
  /** 记录障碍当前位置，只保留最近三次 */
  private observe(f: ControlFrame) {
    const last = this.seen[this.seen.length - 1];
    if (last && f.t - last.t < OBSERVE - 1e-6) return;
    this.seen.push({ t: f.t, at: f.map!.obstacles.map((o) => { const { x, y } = obstacleTarget(o, f.t); return { x, y }; }) });
    if (this.seen.length > 3) this.seen.shift();
  }
  /** 由最近三次观测估计障碍当前的速度与加速度。往复运动的障碍一直在加减速，只按匀速外推误差很大 */
  private motion(k: number, t: number) {
    const h = this.seen;
    const n = h.length;
    if (n < 2) return { vx: 0, vy: 0, ax: 0, ay: 0 };
    const est = (q: 'x' | 'y') => {
      const v = (i: number) => (h[i].at[k][q] - h[i - 1].at[k][q]) / (h[i].t - h[i - 1].t);
      const v1 = v(n - 1);
      const a = n < 3 ? 0 : (v1 - v(n - 2)) / ((h[n - 1].t - h[n - 3].t) / 2);
      return [v1 + a * (t - (h[n - 1].t + h[n - 2].t) / 2), a];
    };
    const [vx, ax] = est('x');
    const [vy, ay] = est('y');
    return { vx, vy, ax, ay };
  }
  private plan(f: ControlFrame, s: number) {
    const p = this.p;
    const m = f.map!.main;
    const q = f.pose!;
    const res = 0.025;
    const R = p.horizon + 0.5;
    const n = Math.ceil((2 * R) / res);
    const ox = q.x - R;
    const oy = q.y - R;
    // 车体外接圆半径决定膨胀量
    const inflate = this.car.width / 2 + 0.03 + p.margin;
    // 按小车到达该处的时间预测障碍位置
    const obs = f.map!.obstacles.map((o, i) => ({ ...obstacleTarget(o, f.t), ...this.motion(i, f.t) })).filter((o) => Math.hypot(o.x - q.x, o.y - q.y) < R + 0.6);
    const vCar = Math.max(0.2, this.sp.v);
    const blockedAt = (x: number, y: number, extra = 0) => {
      const lim = inflate + extra;
      const tau = Math.min(PREDICT, Math.hypot(x - q.x, y - q.y) / vCar);
      for (const o of obs) {
        const px = x - o.x - (o.vx + (o.ax * tau) / 2) * tau;
        const py = y - o.y - (o.vy + (o.ay * tau) / 2) * tau;
        if (o.kind === 'circle') { if (Math.hypot(px, py) < o.hx + lim) return true; continue; }
        const c = Math.cos(o.heading), sn = Math.sin(o.heading);
        const dx = Math.abs(px * c + py * sn) - o.hx;
        const dy = Math.abs(-px * sn + py * c) - o.hy;
        if (Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) < lim) return true;
      }
      return false;
    };
    // 仅对规划窗口内的一段路径建立代价：离参考线越远代价越高
    const seg: Vec2[] = [];
    for (let d = -0.1; d <= p.horizon + 0.3; d += 0.04) { const a = pointAt(m, s + d); seg.push([a.x, a.y]); }
    // 障碍正对车头时左右两侧代价几乎相同，偏离上次路径的格子略加代价，避免每次重新规划都换边
    const prev = this.path.filter((_, i) => i % 2 === 0);
    const cache = new Float32Array(n * n).fill(-1);
    const cost = (i: number, j: number) => {
      const k = j * n + i;
      if (cache[k] >= 0) return cache[k];
      const x = ox + (i + 0.5) * res;
      const y = oy + (j + 0.5) * res;
      let c: number;
      if (blockedAt(x, y) && Math.hypot(x - q.x, y - q.y) > 0.05) c = Infinity;
      else {
        let d = Infinity;
        for (const [a, b] of seg) d = Math.min(d, Math.hypot(a - x, b - y));
        c = d > 0.6 ? Infinity : 1 + d * 14;
        if (prev.length && c < Infinity) {
          let k = KEEP_RANGE;
          for (const [a, b] of prev) k = Math.min(k, Math.hypot(a - x, b - y));
          c += k * KEEP_COST;
        }
      }
      cache[k] = c;
      return c;
    };
    let gs = p.horizon;
    let goal = pointAt(m, s + gs);
    // 目标按格子中心判断是否可达，因此多留一格余量
    while (blockedAt(goal.x, goal.y, res) && gs < p.horizon + 0.45) { gs += 0.05; goal = pointAt(m, s + gs); }
    const toC = (x: number, y: number): [number, number] => [clamp(Math.floor((x - ox) / res), 0, n - 1), clamp(Math.floor((y - oy) / res), 0, n - 1)];
    const r = gridSearch(n, n, toC(q.x, q.y), toC(goal.x, goal.y), cost, this.astar);
    if (!r) { this.fail = true; return; }
    this.fail = false;
    this.expanded = r.expanded;
    let pts: Vec2[] = r.path.map(([i, j]) => [ox + (i + 0.5) * res, oy + (j + 0.5) * res]);
    pts[0] = [q.x, q.y];
    for (let it = 0; it < 6; it++)
      pts = pts.map((a, i) => (i === 0 || i === pts.length - 1 ? a : [(pts[i - 1][0] + 2 * a[0] + pts[i + 1][0]) / 4, (pts[i - 1][1] + 2 * a[1] + pts[i + 1][1]) / 4]));
    this.path = pts;
  }
  /** 沿规划路径把车速调到 v 时，预测时间内车体矩形与各移动障碍的最小间隙 */
  private clearance(f: ControlFrame, bi: number, v: number): number {
    const q = f.pose!;
    let min = Infinity;
    f.map!.obstacles.forEach((ob, k) => {
      const m = this.motion(k, f.t);
      if (Math.hypot(m.vx, m.vy) < 0.02 && Math.hypot(m.ax, m.ay) < 0.02) return;
      const o = obstacleTarget(ob, f.t);
      if (Math.hypot(o.x - q.x, o.y - q.y) > 1.5) return;
      const r = Math.hypot(o.hx, o.kind === 'circle' ? 0 : o.hy);
      const dt = 0.05;
      let [x, y, yaw, u, i] = [q.x, q.y, q.yaw, this.sp.v, bi];
      for (let tau = 0; tau <= YIELD_TIME; tau += dt) {
        const dx = o.x + (m.vx + (m.ax * tau) / 2) * tau - x;
        const dy = o.y + (m.vy + (m.ay * tau) / 2) * tau - y;
        const c = Math.cos(yaw), s = Math.sin(yaw);
        const gx = Math.max(0, Math.abs(dx * c + dy * s) - this.car.length / 2);
        const gy = Math.max(0, Math.abs(-dx * s + dy * c) - this.car.width / 2);
        min = Math.min(min, Math.hypot(gx, gy) - r);
        u += clamp(v - u, -this.p.accel * 2.5 * dt, this.p.accel * dt);
        let run = u * dt;
        while (run > 1e-9 && i < this.path.length - 1) {
          const g = this.path[i + 1];
          const L = Math.hypot(g[0] - x, g[1] - y);
          if (L > 1e-6) yaw = Math.atan2(g[1] - y, g[0] - x);
          if (L <= run) { [x, y] = g; i++; run -= L; } else { x += (run * (g[0] - x)) / L; y += (run * (g[1] - y)) / L; run = 0; }
        }
      }
    });
    return min;
  }
  /** 继续前进会离移动障碍太近，而停车能留出更大间隙时，应停车让行 */
  private mustYield(f: ControlFrame, bi: number): boolean {
    const go = this.clearance(f, bi, this.p.speed);
    // 已经停下时多留一点间隙再起步，避免反复走走停停
    if (go >= YIELD_GAP + (this.waiting ? 0.02 : 0)) return (this.waiting = false);
    return (this.waiting = this.clearance(f, bi, 0) > go);
  }
  update(f: ControlFrame) {
    const pr = this.locate(f, 0);
    const q = f.pose!;
    this.observe(f);
    if (this.tPlan < 0 || f.t - this.tPlan > 0.25) {
      this.plan(f, pr.s);
      this.tPlan = f.t;
    }
    if (this.fail || this.path.length < 2) return this.out(this.sp.to(0, this.p.accel, f.dt), 0, pr.d, '无可行路径，等待', this.path);
    // 在规划路径上做 Pure Pursuit
    let bi = 0;
    let bd = Infinity;
    this.path.forEach((a, i) => { const d = Math.hypot(a[0] - q.x, a[1] - q.y); if (d < bd) { bd = d; bi = i; } });
    let g = this.path[this.path.length - 1];
    for (let i = bi; i < this.path.length; i++) if (Math.hypot(this.path[i][0] - q.x, this.path[i][1] - q.y) > this.p.look) { g = this.path[i]; break; }
    const a = wrapAngle(Math.atan2(g[1] - q.y, g[0] - q.x) - q.yaw);
    const L = Math.max(0.04, Math.hypot(g[0] - q.x, g[1] - q.y));
    if (this.mustYield(f, bi)) {
      const vy = this.sp.to(0, this.p.accel, f.dt);
      return this.out(vy, (2 * vy * Math.sin(a)) / L, pr.d, '停车让行', this.path);
    }
    let v = this.planSpeed(f, pr.s);
    v *= clamp(1.25 - Math.abs(a), 0.35, 1);
    return this.out(v, (2 * v * Math.sin(a)) / L, pr.d, `规划：展开 ${this.expanded} 节点`, this.path);
  }
}

/** 仅靠传感器的避障状态机 */
class Avoid extends GrayPid {
  mode: 'line' | 'wait' | 'out' | 'shift' | 'align' | 'pass' | 'back' | 'return' | 'realign' = 'line';
  t0 = 0;
  yaw0 = 0;
  d0 = 0;
  sawSide = false;
  clearD = 0;
  private hits = 0;
  private go(m: Avoid['mode'], f: ControlFrame) { this.mode = m; this.t0 = f.t; this.d0 = f.encoder!.distance; }
  update(f: ControlFrame): ControlOutput {
    const p = this.p;
    const s = f.sonar!;
    const mk = (v: number, u: number, state: string): ControlOutput => ({ v: this.sp.to(v, p.accel * 2, f.dt), u, error: this.line.error, terms: { ...NOTERM, u }, state });
    // 连续两次触发才认为有效，过滤丢波与噪声
    this.hits = s.front < p.trigger ? this.hits + 1 : 0;
    const yaw = f.imu!.yaw;
    const dist = Math.abs(f.encoder!.distance - this.d0);
    const turnTo = (target: number, next: Avoid['mode'], state: string) => {
      const e = wrapAngle(target - yaw);
      if (Math.abs(e) < 0.05) this.go(next, f);
      return mk(0, clamp(-e * 0.45, -0.32, 0.32) - Math.sign(e) * 0.03, state);
    };
    const TH = 0.95;
    switch (this.mode) {
      case 'line':
        if (this.hits >= 3 && this.line.state !== 'lost') { this.go('wait', f); this.yaw0 = yaw; return mk(0, 0, '发现障碍'); }
        return super.update(f);
      case 'wait':
        if (s.front > p.trigger * 1.35 && f.t - this.t0 > 0.15) { this.go('line', f); return super.update(f); }
        if (f.t - this.t0 > p.wait) { this.reset(); this.go('out', f); }
        return mk(0, 0, '停车等待');
      case 'out': return turnTo(this.yaw0 + TH, 'shift', '转出');
      case 'shift':
        if (dist > p.side / Math.sin(TH)) { this.go('align', f); this.sawSide = false; this.clearD = 0; }
        return mk(0.3, 0, '侧移');
      case 'align': return turnTo(this.yaw0, 'pass', '回正');
      case 'pass': {
        if (s.right < p.side + 0.12) { this.sawSide = true; this.clearD = 0; } else if (this.sawSide) this.clearD += this.sp.v * f.dt;
        const e = wrapAngle(this.yaw0 - yaw);
        if ((this.sawSide && this.clearD > 0.13) || dist > 0.9) this.go('back', f);
        return mk(0.3, clamp(-e * 0.4, -0.15, 0.15), '平行通过');
      }
      case 'back': return turnTo(this.yaw0 - TH, 'return', '转回');
      case 'return': {
        const c = this.line.clusters(f.gray!.analog);
        if (c.length && dist > 0.06) this.go('realign', f);
        if (dist > 0.9) this.go('line', f);
        return mk(0.25, 0, '寻找引导线');
      }
      case 'realign': {
        // 越过引导线少许后左转对齐，直到探头重新位于线上
        if (dist < 0.05) return mk(0.2, 0, '重新入线');
        const c = this.line.clusters(f.gray!.analog);
        const e = wrapAngle(this.yaw0 - yaw);
        if ((c.length && Math.abs(e) < 0.35) || Math.abs(e) < 0.03) { this.line = new LineTracker(this.line.c); this.line.update(f.gray!.analog, 0); if (!c.length) this.line.searchDir = -1; this.go('line', f); }
        return mk(0, -0.22, '重新入线');
      }
    }
  }
}

export function createController(id: string, params: Params, line: LineConfig, car: CarInfo): Controller {
  switch (id) {
    case 'bang': return new Bang(params, line, car);
    case 'weighted': case 'pd': case 'pid': return new GrayPid(params, line, car);
    case 'cascade': return new Cascade(params, line, car);
    case 'vision': return new Vision(params, car);
    case 'pursuit': return new Pursuit(params, car);
    case 'stanley': return new Stanley(params, car);
    case 'lqr': return new Lqr(params, car);
    case 'astar': return new Planner(params, car, true);
    case 'dijkstra': return new Planner(params, car, false);
    case 'avoid': return new Avoid(params, line, car);
  }
  throw new Error(`未知算法 ${id}`);
}

/**
 * 仿真世界：固定步长推进。实时模式、无渲染批量模式与比赛模式使用同一个类。
 *
 * 每一步：传感器采样 → 控制器（独立周期）→ 轮速环 → 动力学积分 → 碰撞 → 裁判计分。
 * 赛道中心线只由裁判（Referee 部分）和声明了 map 的算法使用。
 */
import { clamp, Rng, wrapAngle, type Vec2 } from './math';
import { compileTrack, pointAt, project, type CompiledTrack, type Track } from './track';
import { mixWheels, topSpeed, Vehicle, type VehicleParams } from './vehicle';
import { Encoder, GraySensor, Imu, obstacleTarget, Sonar, type RayTarget, type SensorSuite } from './sensors';
import { algoById, createController, type ControlFrame, type Controller, type ControlOutput, type Params, type Requirement, type VisionResult } from './algorithms';
import { boxBox, boxCircle, resolve, vehicleBox } from './collision';

export const PHYS_DT = 0.001;
export const SPEED_LOOP_DT = 0.005;
export const RECORD_DT = 0.02;

export interface EnvConfig {
  groundMu: number;
  /** 理想模型：无噪声、无延迟、无死区、无电机差异 */
  ideal: boolean;
  seed: number;
}
export interface CarConfig {
  id: string;
  name: string;
  vehicle: VehicleParams;
  sensors: SensorSuite;
  /** 内置算法编号，或 'python' */
  algo: string;
  params: Params;
  code?: string;
  /** Python 代码申请的数据来源 */
  codeCaps?: Requirement[];
  speedLoop: 'closed' | 'open';
}
export type RaceMode = 'free' | 'time' | 'multi' | 'algo' | 'obstacle' | 'parking' | 'ghost' | 'series';
export interface RaceConfig {
  mode: RaceMode;
  laps: number;
  /** 起跑倒计时 s */
  countdown: number;
  timeLimit: number;
  collide: boolean;
  /** 脱轨处理：stop 终止，rescue 裁判复位并罚时 */
  onLost: 'stop' | 'rescue';
  offPenalty: number;
  hitPenalty: number;
  rescuePenalty: number;
}
export const DEFAULT_RACE: RaceConfig = { mode: 'free', laps: 1, countdown: 0, timeLimit: 180, collide: true, onLost: 'stop', offPenalty: 1, hitPenalty: 0.5, rescuePenalty: 5 };
export interface SimConfig { track: Track; env: EnvConfig; cars: CarConfig[]; race: RaceConfig }

export type CarStatus = 'ready' | 'running' | 'finished' | 'dnf';
export interface SimEvent { t: number; car: string; kind: 'start' | 'checkpoint' | 'lap' | 'finish' | 'offtrack' | 'collision' | 'rescue' | 'dnf' | 'info' | 'error'; msg: string; x?: number; y?: number }

export interface Metrics {
  time: number;
  distance: number;
  avgSpeed: number;
  maxSpeed: number;
  mae: number;
  rmse: number;
  maxDev: number;
  offTrack: number;
  collisions: number;
  energy: number;
  /** 控制振荡：控制量变化率均值 (m/s)/s */
  oscillation: number;
  penalty: number;
  finished: boolean;
  progress: number;
}

/** 记录通道（每 20 ms 一行） */
export const REC_FIELDS = ['t', 'x', 'y', 'yaw', 'steer', 'v', 'vTarget', 'vL', 'vR', 'dev', 'err', 'u', 'p', 'i', 'd', 'batt', 'current', 'slip', 'prog', 'ax', 'ay', 'gz', 'roll', 'pitch', 'encL', 'encR', 'sF', 'sL', 'sR', 'wa0', 'wa1', 'wa2', 'wa3'] as const;
export type RecField = (typeof REC_FIELDS)[number];
export const REC = Object.fromEntries(REC_FIELDS.map((k, i) => [k, i])) as Record<RecField, number>;

export interface Recording { carId: string; name: string; stride: number; gray: number; rows: number[]; states: { t: number; s: string }[] }

export interface External {
  /** Python 控制器；返回新的控制输出 */
  python?: (car: CarSim, frame: ControlFrame) => Promise<ControlOutput>;
  /** 渲染摄像头并交给 OpenCV 处理 */
  camera?: (car: CarSim, seq: number) => Promise<VisionResult | null>;
}

const ZERO: ControlOutput = { v: 0, u: 0, error: 0, terms: { p: 0, i: 0, d: 0, u: 0 }, state: '就绪' };

export class CarSim {
  veh: Vehicle;
  gray: GraySensor;
  enc: Encoder;
  sonar: Sonar;
  imu: Imu;
  ctrl: Controller | null = null;
  requires: Set<Requirement>;
  out: ControlOutput = ZERO;
  status: CarStatus = 'ready';
  vision: VisionResult | null = null;
  visionQ: { at: number; r: VisionResult | null }[] = [];
  camSeq = 0;
  // 轮速环
  targets: number[] = [];
  measured: number[];
  integ: number[];
  // 裁判
  s = 0;
  prog = 0;
  dev = 0;
  lap = 0;
  nextCp = 0;
  lapStart = 0;
  lapTimes: number[] = [];
  sectors: number[] = [];
  finishT = 0;
  penalty = 0;
  offSince = -1;
  off = false;
  bestProg = 0;
  bestProgT = 0;
  collisions = 0;
  offCount = 0;
  lastHit = -10;
  hitting = false;
  stillSince = -1;
  // 统计
  sumDev = 0;
  sumDev2 = 0;
  maxDev = 0;
  dist = 0;
  maxV = 0;
  sumDu = 0;
  nDu = 0;
  lastU = 0;
  rec: Recording;
  rng: Rng;
  offLimit: number;
  controlPeriod: number;

  constructor(readonly cfg: CarConfig, readonly idx: number, env: EnvConfig, ct: CompiledTrack) {
    const rng = new Rng(env.seed * 7919 + idx * 104729 + 13);
    this.rng = rng;
    this.veh = new Vehicle(cfg.vehicle, env.ideal);
    const wheelIdx = Array.from({ length: this.veh.nMotors }, (_, m) => this.veh.wheels.findIndex((w) => w.motor === m));
    this.gray = new GraySensor(cfg.sensors.gray, rng, env.ideal);
    this.enc = new Encoder(cfg.sensors.encoder, wheelIdx, cfg.vehicle.wheelRadius);
    this.sonar = new Sonar(cfg.sensors.sonar, rng, env.ideal);
    this.imu = new Imu(cfg.sensors.imu, rng, env.ideal);
    this.targets = wheelIdx.map(() => 0);
    this.measured = wheelIdx.map(() => 0);
    this.integ = wheelIdx.map(() => 0);
    this.requires = new Set(cfg.algo === 'python' ? (cfg.codeCaps ?? ['gray', 'encoder', 'imu', 'sonar']) : algoById(cfg.algo)?.requires ?? []);
    this.offLimit = ct.track.obstacles.length ? 0.6 : Math.max(0.14, cfg.vehicle.width / 2 + 0.06);
    this.controlPeriod = clamp(cfg.params.period ?? 0.01, 0.001, 0.1);
    this.rec = { carId: cfg.id, name: cfg.name, stride: REC_FIELDS.length + cfg.sensors.gray.count, gray: cfg.sensors.gray.count, rows: [], states: [] };
    if (cfg.algo !== 'python') {
      const t = ct.track;
      this.ctrl = createController(
        cfg.algo,
        { ...cfg.params },
        { count: cfg.sensors.gray.count, pitch: cfg.sensors.gray.pitch, lineWidth: t.lineWidth, lineDark: !t.invert, forkHint: t.forkHint, stopOnBar: t.parking.length > 0, gapHold: cfg.params.gapHold ?? 0.2 },
        { track: cfg.vehicle.trackWidth, wheelBase: cfg.vehicle.wheelBase, ackermann: cfg.vehicle.type === 'ackermann', maxSteer: cfg.vehicle.maxSteer, topSpeed: topSpeed(cfg.vehicle), length: cfg.vehicle.length, width: cfg.vehicle.width, stopOnBar: t.parking.length > 0 },
      );
    }
  }
  /** 只包含算法声明过的数据 */
  frame(t: number, ct: CompiledTrack, env: EnvConfig): ControlFrame {
    const r = this.requires;
    const f: ControlFrame = { t, dt: this.controlPeriod };
    const sn = this.cfg.sensors;
    const m = this.measured;
    const n = m.length;
    if (r.has('gray') && sn.gray.enabled) f.gray = { analog: [...this.gray.analog], digital: [...this.gray.digital] };
    if (r.has('encoder') && sn.encoder.enabled) {
      const L = n === 4 ? (m[0] + m[2]) / 2 : m[0];
      const R = n === 4 ? (m[1] + m[3]) / 2 : m[1];
      const distance = m.reduce((s, _, i) => s + this.enc.distance(i), 0) / n;
      f.encoder = { counts: [...this.enc.counts], left: L, right: R, speed: (L + R) / 2, distance };
    }
    if (r.has('imu') && sn.imu.enabled) {
      const i = this.imu;
      f.imu = { ax: i.ax, ay: i.ay, az: i.az, gz: i.gz, yaw: i.yaw, roll: i.roll, pitch: i.pitch };
    }
    if (r.has('sonar') && sn.sonar.enabled) f.sonar = { front: this.sonar.range[0], left: this.sonar.range[1] ?? sn.sonar.maxRange, right: this.sonar.range[2] ?? sn.sonar.maxRange };
    if (r.has('camera')) f.vision = this.vision;
    if (r.has('map')) f.map = { x: ct.main.x, y: ct.main.y, main: ct.main, obstacles: ct.track.obstacles };
    if (r.has('pose')) {
      const [x, y] = this.veh.center();
      const k = env.ideal ? 0 : 1;
      f.pose = { x: x + k * 0.002 * this.rng.gauss(), y: y + k * 0.002 * this.rng.gauss(), yaw: wrapAngle(this.veh.st.yaw + k * 0.0035 * this.rng.gauss()) };
    }
    return f;
  }
  missing(): Requirement[] {
    const sn = this.cfg.sensors;
    return [...this.requires].filter((r) => (r === 'gray' || r === 'encoder' || r === 'imu' || r === 'sonar' || r === 'camera') && !sn[r].enabled);
  }
  metrics(now: number, go: number): Metrics {
    const end = this.status === 'finished' || this.status === 'dnf' ? this.finishT : now;
    const time = Math.max(0, end - go);
    return {
      time, distance: this.dist, avgSpeed: time > 0 ? this.dist / time : 0, maxSpeed: this.maxV,
      mae: this.dist > 0 ? this.sumDev / this.dist : 0, rmse: this.dist > 0 ? Math.sqrt(this.sumDev2 / this.dist) : 0, maxDev: this.maxDev,
      offTrack: this.offCount, collisions: this.collisions, energy: this.veh.energy, oscillation: this.nDu ? this.sumDu / this.nDu : 0,
      penalty: this.penalty, finished: this.status === 'finished', progress: this.prog,
    };
  }
}

export class World {
  readonly ct: CompiledTrack;
  cars: CarSim[];
  /** 仿真步计数；时间由整数步数换算，避免浮点累积误差 */
  tick = 0;
  events: SimEvent[] = [];
  go: number;
  total: number;
  targets: RayTarget[] = [];
  constructor(readonly cfg: SimConfig, compiled?: CompiledTrack, readonly ext: External = {}) {
    this.ct = compiled ?? compileTrack(cfg.track);
    this.cars = cfg.cars.map((c, i) => new CarSim(c, i, cfg.env, this.ct));
    this.go = cfg.race.countdown;
    const L = this.ct.main.length;
    this.total = this.ct.main.closed ? L * cfg.race.laps : cfg.track.parking.length ? Infinity : L - 0.2;
    this.cars.forEach((c, i) => this.grid(c, i));
    this.targets = cfg.track.obstacles.map((o) => obstacleTarget(o, 0));
  }
  get t() { return this.tick * PHYS_DT; }
  get done() { return this.cars.every((c) => c.status === 'finished' || c.status === 'dnf'); }
  /** 起跑时间起算的比赛时钟 */
  get clock() { return this.t - this.go; }

  private log(c: CarSim, kind: SimEvent['kind'], msg: string, pos = true) {
    const [x, y] = c.veh.center();
    this.events.push({ t: this.t, car: c.cfg.id, kind, msg, ...(pos ? { x, y } : {}) });
  }

  /** 发车位：沿赛道向后错开 */
  private grid(c: CarSim, i: number) {
    const back = this.cfg.race.collide && this.ct.main.closed ? i * (Math.max(...this.cfg.cars.map((k) => k.vehicle.length)) + 0.12) : 0;
    const s0 = this.cfg.track.startS;
    const a = pointAt(this.ct.main, s0 - back);
    // 含误差模型下摆放也有毫米级误差
    const k = this.cfg.env.ideal ? 0 : 1;
    const off = k * 0.004 * c.rng.gauss();
    c.veh.place(a.x - Math.sin(a.heading) * off, a.y + Math.cos(a.heading) * off, a.heading + k * 0.02 * c.rng.gauss());
    c.s = this.ct.main.closed ? (((s0 - back) % this.ct.main.length) + this.ct.main.length) % this.ct.main.length : s0;
    c.prog = c.bestProg = -back;
  }

  /** 推进一个物理步；若本步需要等待外部控制器则返回 Promise。 */
  step(): void | Promise<void> {
    const wait = this.sense();
    if (wait) return wait.then(() => this.integrate());
    this.integrate();
  }

  private due(period: number, phase = 0) {
    const n = Math.max(1, Math.round(period / PHYS_DT));
    return (this.tick + phase) % n === 0;
  }

  private sense(): Promise<void> | null {
    const t = this.t;
    const jobs: Promise<void>[] = [];
    this.targets = this.cfg.track.obstacles.map((o) => obstacleTarget(o, t));
    const boxes = this.cars.length > 1 && this.cfg.race.collide ? this.cars.map((c) => (c.status === 'finished' || c.status === 'dnf' ? null : vehicleBox(c.veh))) : null;
    for (const c of this.cars) {
      if (c.status === 'finished' || c.status === 'dnf') continue;
      const sn = c.cfg.sensors;
      if (sn.gray.enabled && this.due(sn.gray.period)) c.gray.sample(this.ct.raster, c.veh, t);
      if (sn.imu.enabled && this.due(sn.imu.period)) c.imu.sample(c.veh, Math.max(1, Math.round(sn.imu.period / PHYS_DT)) * PHYS_DT);
      if (sn.sonar.enabled && this.due(sn.sonar.period)) {
        const tg = [...this.targets];
        boxes?.forEach((b, i) => { if (b && i !== c.idx) tg.push(b); });
        c.sonar.sample(c.veh, tg);
      }
      if (c.requires.has('camera') && sn.camera.enabled && this.ext.camera && this.due(1 / sn.camera.fps)) {
        const seq = ++c.camSeq;
        jobs.push(this.ext.camera(c, seq).then((r) => { c.visionQ.push({ at: t + 0.012, r }); }));
      }
      if (c.status === 'ready' && t >= this.go) {
        const miss = c.missing();
        if (miss.length) {
          c.status = 'dnf';
          c.finishT = t;
          this.log(c, 'error', `算法需要的传感器未启用：${miss.join('、')}`);
          continue;
        }
        if (c.requires.has('camera') && !this.ext.camera) {
          c.status = 'dnf';
          c.finishT = t;
          this.log(c, 'error', '视觉算法需要渲染画面与后端视觉服务，当前模式不可用');
          continue;
        }
        c.status = 'running';
        c.lapStart = t;
        c.bestProgT = t;
        this.log(c, 'start', '出发');
      }
    }
    const after = () => {
      const more: Promise<void>[] = [];
      for (const c of this.cars) {
        while (c.visionQ.length && c.visionQ[0].at <= t) { const q = c.visionQ.shift()!; if (q.r) c.vision = q.r; }
        if (c.status === 'running' && this.due(c.controlPeriod)) {
          const f = c.frame(t, this.ct, this.cfg.env);
          if (c.ctrl) this.apply(c, c.ctrl.update(f));
          else if (this.ext.python)
            more.push(this.ext.python(c, f).then((o) => this.apply(c, o)).catch((e: Error) => {
              c.status = 'dnf';
              c.finishT = t;
              this.log(c, 'error', e.message);
            }));
        }
        if (this.due(SPEED_LOOP_DT)) this.speedLoop(c);
      }
      return more.length ? Promise.all(more).then(() => undefined) : null;
    };
    if (jobs.length) return Promise.all(jobs).then(() => after() ?? undefined);
    return after();
  }

  private apply(c: CarSim, o: ControlOutput) {
    const vmax = topSpeed(c.cfg.vehicle);
    const v = clamp(Number.isFinite(o.v) ? o.v : 0, -vmax, vmax);
    const u = clamp(Number.isFinite(o.u) ? o.u : 0, -vmax, vmax);
    const w = (-2 * u) / c.cfg.vehicle.trackWidth;
    const m = mixWheels(c.cfg.vehicle, v, w, o.vy ?? 0);
    c.targets = m.wheels;
    c.veh.steerCmd = m.steer;
    if (o.state !== c.out.state) c.rec.states.push({ t: this.t, s: o.state });
    c.sumDu += Math.abs(u - c.lastU) / c.controlPeriod;
    c.nDu++;
    c.lastU = u;
    c.out = { ...o, v, u };
  }

  /** 每个电机一个 PI 速度环，反馈来自编码器 */
  private speedLoop(c: CarSim) {
    c.enc.sample(c.veh, SPEED_LOOP_DT);
    const vmax = topSpeed(c.cfg.vehicle);
    const run = c.status === 'running';
    for (let i = 0; i < c.targets.length; i++) {
      c.measured[i] += (c.enc.speeds[i] - c.measured[i]) * 0.5;
      const tg = run ? c.targets[i] : 0;
      if (c.cfg.speedLoop === 'open') { c.veh.cmd[i] = tg / vmax; continue; }
      const e = tg - c.measured[i];
      let u = (tg + 1.6 * e) / vmax + c.integ[i];
      if (Math.abs(u) < 1 || Math.sign(u) !== Math.sign(e)) c.integ[i] = clamp(c.integ[i] + ((14 * e) / vmax) * SPEED_LOOP_DT, -0.6, 0.6);
      if (tg === 0 && Math.abs(c.measured[i]) < 0.01) { c.integ[i] = 0; u = 0; }
      c.veh.cmd[i] = clamp(u, -1, 1);
    }
  }

  private integrate() {
    const { race, env, track } = this.cfg;
    for (const c of this.cars) c.veh.step(PHYS_DT, env.groundMu);
    this.tick++;
    const t = this.t;
    // 碰撞
    const bx = track.board.w / 2 + 0.45;
    const by = track.board.h / 2 + 0.45;
    const active = this.cars.map((c) => c.status === 'running' || c.status === 'ready');
    for (let i = 0; i < this.cars.length; i++) {
      const c = this.cars[i];
      if (!active[i]) continue;
      let hit = '';
      const box = vehicleBox(c.veh);
      const rad = Math.hypot(box.hx, box.hy);
      for (let k = 0; k < this.targets.length; k++) {
        const o = this.targets[k];
        if (Math.hypot(o.x - box.x, o.y - box.y) > rad + Math.hypot(o.hx, o.hy)) continue;
        const ct = o.kind === 'circle' ? boxCircle(box, o) : boxBox(box, o);
        if (ct) {
          const mo = track.obstacles[k].motion;
          let vb: Vec2 = [0, 0];
          if (mo && mo.period > 0) { const w = (2 * Math.PI) / mo.period; const q = w * Math.cos(w * t); vb = [mo.ax * q, mo.ay * q]; }
          resolve(c.veh, null, ct, vb);
          hit = '障碍物';
        }
      }
      if (Math.abs(box.x) + rad > bx || Math.abs(box.y) + rad > by)
        for (const [nx, ny, d] of [[1, 0, bx], [-1, 0, bx], [0, 1, by], [0, -1, by]]) {
          const ct = boxBox(box, { kind: 'box', x: -nx * (d + 0.5), y: -ny * (d + 0.5), heading: 0, hx: nx ? 0.5 : 20, hy: ny ? 0.5 : 20 });
          if (ct) { resolve(c.veh, null, ct); hit = '围栏'; }
        }
      if (race.collide)
        for (let j = i + 1; j < this.cars.length; j++) {
          if (!active[j]) continue;
          const b2 = vehicleBox(this.cars[j].veh);
          if (Math.hypot(b2.x - box.x, b2.y - box.y) > rad + Math.hypot(b2.hx, b2.hy)) continue;
          const ct = boxBox(box, b2);
          if (ct) { resolve(c.veh, this.cars[j].veh, ct); hit = this.cars[j].cfg.name; this.hit(this.cars[j], c.cfg.name, t); }
        }
      if (hit) this.hit(c, hit, t);
    }
    for (const c of this.cars) {
      if (c.status === 'running') this.referee(c, t);
      if (this.tick % Math.round(RECORD_DT / PHYS_DT) === 0 && (c.status !== 'finished' && c.status !== 'dnf' || t < c.finishT + 1)) this.record(c, t);
    }
    if (t - this.go > race.timeLimit)
      for (const c of this.cars) if (c.status === 'running' || c.status === 'ready') this.fail(c, t, '超过时间限制');
  }

  private hit(c: CarSim, what: string, t: number) {
    if (t - c.lastHit > 0.5 && c.status === 'running') {
      c.collisions++;
      c.penalty += this.cfg.race.hitPenalty;
      this.log(c, 'collision', `与${what}发生碰撞`);
    }
    c.lastHit = t;
  }
  private fail(c: CarSim, t: number, why: string) {
    c.status = 'dnf';
    c.finishT = t;
    this.log(c, 'dnf', `未完成：${why}`);
  }

  private referee(c: CarSim, t: number) {
    const { race } = this.cfg;
    const m = this.ct.main;
    const [x, y] = c.veh.center();
    const pr = project(m, x, y, c.s);
    let ds = pr.s - c.s;
    if (m.closed) { if (ds > m.length / 2) ds -= m.length; else if (ds < -m.length / 2) ds += m.length; }
    c.s = pr.s;
    c.prog += ds;
    c.dev = pr.d;
    const [vx, vy] = c.veh.centerVel();
    const v = Math.hypot(vx, vy);
    const dl = v * PHYS_DT;
    const ad = Math.abs(pr.d);
    c.dist += dl;
    c.sumDev += ad * dl; // 按路程加权
    c.sumDev2 += ad * ad * dl;
    if (ad > c.maxDev) c.maxDev = ad;
    if (v > c.maxV) c.maxV = v;
    // 脱轨
    if (ad > c.offLimit) {
      if (c.offSince < 0) c.offSince = t;
      if (!c.off && t - c.offSince > 0.15) {
        c.off = true;
        c.offCount++;
        c.penalty += race.offPenalty;
        this.log(c, 'offtrack', `脱离赛道，偏差 ${(ad * 100).toFixed(1)} cm`);
      }
      if (t - c.offSince > 3) { this.lost(c, t, '脱离赛道超过 3 秒'); return; }
    } else if (ad < c.offLimit * 0.8) {
      c.offSince = -1;
      c.off = false;
    }
    if (c.prog > c.bestProg + 0.02) { c.bestProg = c.prog; c.bestProgT = t; }
    else if (t - c.bestProgT > 12) { this.lost(c, t, '12 秒内没有前进'); return; }
    // 检查点与分段计时
    const nCp = this.cfg.track.checkpoints;
    const lapLen = m.closed ? m.length : Math.min(this.total, m.length - 0.25);
    const cpAt = c.lap * lapLen + ((c.nextCp + 1) * lapLen) / (nCp + 1);
    if (c.nextCp < nCp && c.prog >= cpAt && ad <= c.offLimit) {
      c.nextCp++;
      c.sectors.push(t - this.go);
      this.log(c, 'checkpoint', `通过检查点 ${c.nextCp}/${nCp}，用时 ${(t - this.go).toFixed(3)} s`);
    }
    if (this.cfg.track.parking.length && !m.closed) {
      const z = this.cfg.track.parking[0];
      const h = z.heading, dx = x - z.x, dy = y - z.y;
      const inZ = Math.abs(dx * Math.cos(h) + dy * Math.sin(h)) < z.l / 2 - c.cfg.vehicle.length / 2 + 0.06 && Math.abs(-dx * Math.sin(h) + dy * Math.cos(h)) < z.w / 2 - c.cfg.vehicle.width / 2 + 0.03;
      if (inZ && v < 0.02 && c.nextCp >= nCp) {
        if (c.stillSince < 0) c.stillSince = t;
        if (t - c.stillSince > 0.5) this.finish(c, c.stillSince, '停车入位');
      } else c.stillSince = -1;
      return;
    }
    if (c.nextCp >= nCp && c.prog >= (c.lap + 1) * lapLen) {
      const lt = t - Math.max(this.go, c.lapStart);
      c.lapTimes.push(lt);
      c.lapStart = t;
      c.lap++;
      c.nextCp = 0;
      if (!m.closed || c.lap >= race.laps) this.finish(c, t, '冲线');
      else this.log(c, 'lap', `完成第 ${c.lap} 圈，单圈 ${lt.toFixed(3)} s`);
    }
  }
  private finish(c: CarSim, t: number, how: string) {
    c.status = 'finished';
    c.finishT = t;
    this.log(c, 'finish', `${how}，用时 ${(t - this.go).toFixed(3)} s${c.penalty ? `，罚时 ${c.penalty.toFixed(1)} s` : ''}`);
  }
  /** 裁判把车放回最近通过的位置并罚时，等同现场人工扶正；仅比赛模式启用 */
  private lost(c: CarSim, t: number, why: string) {
    if (this.cfg.race.onLost === 'stop') return this.fail(c, t, why);
    const at = Math.max(0, c.bestProg - 0.15);
    const a = pointAt(this.ct.main, this.cfg.track.startS + at);
    c.veh.place(a.x, a.y, a.heading);
    c.s = this.ct.main.closed ? (this.cfg.track.startS + at) % this.ct.main.length : at;
    c.prog = at;
    c.bestProg = at;
    c.bestProgT = t;
    c.offSince = -1;
    c.off = false;
    c.penalty += this.cfg.race.rescuePenalty;
    c.integ.fill(0);
    if (c.ctrl) c.ctrl = new CarSim(c.cfg, c.idx, this.cfg.env, this.ct).ctrl;
    this.log(c, 'rescue', `${why}，裁判复位，罚时 ${this.cfg.race.rescuePenalty} s`);
  }

  private record(c: CarSim, t: number) {
    const [x, y] = c.veh.center();
    const st = c.veh.st;
    const m = c.measured;
    const L = m.length === 4 ? (m[0] + m[2]) / 2 : m[0];
    const R = m.length === 4 ? (m[1] + m[3]) / 2 : m[1];
    const o = c.out;
    const [vx] = c.veh.centerVel();
    let slip = 0;
    for (const w of c.veh.ws) slip = Math.max(slip, w.slip);
    const im = c.imu;
    const sr = c.sonar.range;
    const ws = c.veh.ws;
    c.rec.rows.push(t - this.go, x, y, st.yaw, c.veh.steer, vx, o.v, L, R, c.dev, o.error, o.u, o.terms.p, o.terms.i, o.terms.d, c.veh.battV, c.veh.current, slip, c.prog,
      im.ax, im.ay, im.gz, c.veh.roll, c.veh.pitch, c.enc.counts[0], c.enc.counts[1], sr[0] ?? 0, sr[1] ?? 0, sr[2] ?? 0, ws[0]?.angle ?? 0, ws[1]?.angle ?? 0, ws[2]?.angle ?? 0, ws[3]?.angle ?? 0, ...c.gray.analog);
  }

  /** 排名：完赛者按总时间，其余按进度 */
  ranking(): CarSim[] {
    const score = (c: CarSim) => (c.status === 'finished' ? c.finishT - this.go + c.penalty : 1e6 - c.prog + (c.status === 'dnf' ? 1e5 : 0));
    return [...this.cars].sort((a, b) => score(a) - score(b));
  }
}

/** 无渲染批量运行：不等待墙钟，直到结束或超时 */
export function runHeadless(cfg: SimConfig, compiled?: CompiledTrack): World {
  const w = new World(cfg, compiled);
  const max = Math.ceil((cfg.race.countdown + cfg.race.timeLimit + 1) / PHYS_DT);
  for (let i = 0; i < max && !w.done; i++) {
    if (w.step()) throw new Error('无渲染模式不支持外部控制器');
  }
  return w;
}

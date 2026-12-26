/** 与后端 Python 隔离进程的同步步进连接。每个控制周期发送一帧传感器数据，等到控制量返回后仿真才继续。 */
import { LineTracker, type CarSim, type ControlFrame, type ControlOutput, type Params, type Requirement } from '../core';

type Lv = 'log' | 'error' | 'info';
interface Reply { type: string; left?: number; right?: number; v?: number; vy?: number; vars?: Record<string, unknown>; logs?: string[]; error?: string; line?: number }

export interface SocketLike { send(s: string): void; close(): void; onopen: unknown; onmessage: unknown; onclose: unknown; onerror: unknown }

export class PythonLink {
  vars: Record<string, unknown> = {};
  private ws: WebSocket;
  private ready: Promise<void>;
  private wait: ((r: Reply) => void) | null = null;
  private dead: string | null = null;
  private line: LineTracker | null = null;
  constructor(base: string, code: string, caps: Requirement[], private log: (l: Lv, t: string) => void, WS: typeof WebSocket = WebSocket) {
    this.ws = new WS(`${base}/ws/python`);
    let ok: () => void;
    let bad: (e: Error) => void;
    this.ready = new Promise((a, b) => { ok = a; bad = b; });
    this.ready.catch(() => {});
    this.ws.onopen = () => this.ws.send(JSON.stringify({ type: 'load', code, caps }));
    this.ws.onmessage = (e: MessageEvent) => {
      const r = JSON.parse(e.data as string) as Reply;
      r.logs?.forEach((t) => this.log('log', t));
      if (r.type === 'ready') { this.log('info', '控制程序已载入隔离进程'); ok(); return; }
      if (r.type === 'error') {
        this.dead = r.error ?? '未知错误';
        this.log('error', this.dead);
        bad(new Error(this.dead));
      }
      const w = this.wait;
      this.wait = null;
      w?.(r);
    };
    const fail = () => {
      this.dead ??= '后端服务未连接，Python 控制器不可用';
      bad(new Error(this.dead));
      this.wait?.({ type: 'error', error: this.dead });
      this.wait = null;
    };
    this.ws.onclose = fail;
    this.ws.onerror = fail;
  }
  setParams(p: Params) {
    if (this.ws.readyState === 1) this.ws.send(JSON.stringify({ type: 'params', params: p }));
  }
  whenReady() { return this.ready; }
  close() { this.ws.close(); }

  async step(c: CarSim, f: ControlFrame): Promise<ControlOutput> {
    await this.ready;
    if (this.dead) throw new Error(this.dead);
    const s: Record<string, unknown> = { t: f.t };
    let err = 0;
    if (f.gray) {
      // line_error 由灰度读数计算，与内置算法使用同一个检测器
      const g = c.cfg.sensors.gray;
      const ti = trackInfo(c);
      this.line ??= new LineTracker({ count: g.count, pitch: g.pitch, lineWidth: ti.lineWidth, lineDark: ti.lineDark, forkHint: ti.forkHint, stopOnBar: false, gapHold: 0.22 });
      this.line.update(f.gray.analog, Math.max(0, c.out.v) * f.dt);
      err = this.line.error;
      Object.assign(s, { analog: f.gray.analog, digital: f.gray.digital, line_error: err, line_state: this.line.state, line_dark: ti.lineDark, fork_hint: ti.forkHint });
    }
    if (f.encoder) Object.assign(s, { encoder_left: f.encoder.left, encoder_right: f.encoder.right, speed: f.encoder.speed, distance: f.encoder.distance, encoder_counts: f.encoder.counts });
    if (f.imu) Object.assign(s, { ax: f.imu.ax, ay: f.imu.ay, az: f.imu.az, gyro_z: f.imu.gz, yaw: f.imu.yaw, roll: f.imu.roll, pitch: f.imu.pitch });
    if (f.sonar) Object.assign(s, { front: f.sonar.front, left: f.sonar.left, right: f.sonar.right });
    if (f.vision) { Object.assign(s, { vision_ok: f.vision.ok, vision_error: f.vision.error, vision_heading: f.vision.heading, vision_curvature: f.vision.curvature, vision_confidence: f.vision.confidence }); if (!f.gray) err = f.vision.error; }
    else if ('vision' in f) Object.assign(s, { vision_ok: false, vision_error: 0, vision_heading: 0, vision_curvature: 0, vision_confidence: 0 });
    if (f.pose) Object.assign(s, { x: f.pose.x, y: f.pose.y, pose_yaw: f.pose.yaw });
    const msg: Record<string, unknown> = { type: 'step', sensor: s, dt: f.dt };
    if (f.map && !this.mapSent) {
      const n = f.map.main.n;
      const k = Math.max(1, Math.floor(n / 1200));
      const pick = (a: ArrayLike<number>) => Array.from({ length: Math.ceil(n / k) }, (_, i) => +a[i * k].toFixed(4));
      msg.map = { x: pick(f.map.x), y: pick(f.map.y), closed: f.map.main.closed, obstacles: f.map.obstacles.map((o) => ({ x: o.x, y: o.y, r: Math.max(o.w, o.l) / 2 })) };
      this.mapSent = true;
    }
    const r = await new Promise<Reply>((res) => {
      this.wait = res;
      this.ws.send(JSON.stringify(msg));
    });
    if (r.type === 'error') throw new Error(r.error ?? '控制程序异常');
    if (r.vars) this.vars = r.vars;
    const L = r.left ?? 0;
    const R = r.right ?? 0;
    const u = (L - R) / 2;
    return { v: (L + R) / 2, u, vy: r.vy, error: err, terms: { p: 0, i: 0, d: 0, u }, state: 'Python' };
  }
  private mapSent = false;
}

let info: { lineWidth: number; lineDark: boolean; forkHint: 'left' | 'right' | 'straight' } = { lineWidth: 0.02, lineDark: true, forkHint: 'straight' };
/** 赛前公布的规则信息（线宽、线色、岔路方向），不含赛道形状 */
export function setTrackInfo(t: typeof info) { info = t; }
const trackInfo = (_c: CarSim) => info;

/** 主线程侧的仿真客户端：保存最新快照（供 3D 插值）与完整记录（供曲线、回放）。 */
import { REC, REC_FIELDS, type SimConfig, type SimEvent, type RecField, wrapAngle, lerp } from '../core';
import type { CamPose, CarSnap, FromWorker, Snapshot, ToWorker } from './protocol';

export interface Track3DPose { x: number; y: number; yaw: number; roll: number; pitch: number; steer: number; wheels: number[] }

type Listener = (s: Snapshot) => void;

class SimClient {
  worker: Worker;
  gen = 0;
  cur: Snapshot | null = null;
  prev: Snapshot | null = null;
  tArr = 0;
  span = 16;
  recs = new Map<string, { rows: number[]; stride: number; gray: number }>();
  events: SimEvent[] = [];
  cfg: SimConfig | null = null;
  private subs = new Set<Listener>();
  onConsole: (carId: string, level: 'log' | 'error' | 'info', text: string) => void = () => {};
  onState: (playing: boolean) => void = () => {};
  onReady: (length: number, minRadius: number) => void = () => {};
  onCamera: ((p: CamPose) => void) | null = null;
  /** 回放状态：不为空时三维画面显示记录而非实时状态 */
  replay: { t: number; playing: boolean; speed: number; recs: Map<string, { rows: number[]; stride: number; gray: number }>; end: number } | null = null;

  constructor() {
    this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e: MessageEvent<FromWorker>) => this.recv(e.data);
  }
  send(m: ToWorker) { this.worker.postMessage(m); }
  load(cfg: SimConfig) {
    this.cfg = cfg;
    this.gen++;
    this.cur = this.prev = null;
    this.recs = new Map(cfg.cars.map((c) => [c.id, { rows: [], stride: REC_FIELDS.length + c.sensors.gray.count, gray: c.sensors.gray.count }]));
    this.events = [];
    this.replay = null;
    const wsBase = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`;
    this.send({ type: 'load', cfg, gen: this.gen, wsBase });
  }
  subscribe(f: Listener) { this.subs.add(f); return () => { this.subs.delete(f); }; }
  private take(s: Snapshot) {
    if (s.gen !== this.gen) return false;
    for (const c of s.cars) if (c.rows.length) { const r = this.recs.get(c.id); if (r) for (const v of c.rows) r.rows.push(v); }
    if (s.events.length) this.events.push(...s.events);
    const now = performance.now();
    this.prev = this.cur ?? s;
    this.cur = s;
    this.span = Math.min(80, Math.max(8, now - this.tArr));
    this.tArr = now;
    this.subs.forEach((f) => f(s));
    return true;
  }
  private recv(m: FromWorker) {
    if (m.type === 'snap') this.take(m.snap);
    else if (m.type === 'camera') {
      if (!this.take(m.snap)) return;
      if (this.onCamera) this.onCamera(m.pose);
      else this.send({ type: 'vision', carId: m.pose.carId, seq: m.pose.seq, result: null });
    } else if (m.type === 'console') this.onConsole(m.carId, m.level, m.text);
    else if (m.type === 'state') this.onState(m.playing);
    else if (m.type === 'ready') this.onReady(m.length, m.minRadius);
  }
  car(id: string): CarSnap | undefined { return this.cur?.cars.find((c) => c.id === id); }

  /** 当前应显示的位姿：实时为相邻快照插值，回放为记录插值 */
  pose(id: string): Track3DPose | null {
    if (this.replay) {
      const r = this.replay.recs.get(id);
      return r ? poseAt(r, this.replay.t) : null;
    }
    const b = this.car(id);
    if (!b) return null;
    const a = this.prev?.cars.find((c) => c.id === id) ?? b;
    const k = Math.min(1, (performance.now() - this.tArr) / this.span);
    return {
      x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k), yaw: a.yaw + wrapAngle(b.yaw - a.yaw) * k,
      roll: b.roll, pitch: b.pitch, steer: lerp(a.steer, b.steer, k), wheels: b.wheels.map((w, i) => lerp(a.wheels[i] ?? w, w, k)),
    };
  }
}

export interface Rec { rows: number[]; stride: number; gray: number }
export const recLen = (r: Rec) => Math.floor(r.rows.length / r.stride);
export const recGet = (r: Rec, i: number, f: RecField) => r.rows[i * r.stride + REC[f]];
/** 二分查找时间所在行 */
export function recIndex(r: Rec, t: number) {
  let a = 0;
  let b = recLen(r) - 1;
  while (a < b) { const m = (a + b + 1) >> 1; if (recGet(r, m, 't') <= t) a = m; else b = m - 1; }
  return a;
}
export function poseAt(r: Rec, t: number): Track3DPose | null {
  const n = recLen(r);
  if (!n) return null;
  const i = recIndex(r, t);
  const j = Math.min(i + 1, n - 1);
  const ta = recGet(r, i, 't');
  const tb = recGet(r, j, 't');
  const k = tb > ta ? Math.min(1, Math.max(0, (t - ta) / (tb - ta))) : 0;
  const L = (f: RecField) => lerp(recGet(r, i, f), recGet(r, j, f), k);
  const y0 = recGet(r, i, 'yaw');
  return { x: L('x'), y: L('y'), yaw: y0 + wrapAngle(recGet(r, j, 'yaw') - y0) * k, roll: L('roll'), pitch: L('pitch'), steer: L('steer'), wheels: [L('wa0'), L('wa1'), L('wa2'), L('wa3')] };
}

export const sim = new SimClient();

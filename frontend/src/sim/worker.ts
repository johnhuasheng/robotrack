/** 仿真线程：与渲染线程分离，按固定 1 ms 步长推进，倍速只改变每帧推进的步数。 */
import { World, PHYS_DT, type CarSim, type ControlFrame, type ControlOutput, type VisionResult } from '../core';
import type { FromWorker, Snapshot, ToWorker, CarSnap } from './protocol';
import { PythonLink, setTrackInfo } from './python';

const post = (m: FromWorker) => (self as unknown as Worker).postMessage(m);
let world: World | null = null;
let gen = 0;
let playing = false;
let speed = 1;
let acc = 0;
let last = 0;
let busy = false;
let rate = 0;
let rateT = 0;
let rateSim = 0;
let sentRows: number[] = [];
let sentEv = 0;
let links = new Map<string, PythonLink>();
let wsBase = '';
const visionWait = new Map<string, (r: VisionResult | null) => void>();

function snapshot(): Snapshot {
  const w = world!;
  const cars = w.cars.map((c, i): CarSnap => {
    const [x, y] = c.veh.center();
    const st = c.veh.st;
    const rows = c.rec.rows.slice(sentRows[i]);
    sentRows[i] = c.rec.rows.length;
    const im = c.imu;
    return {
      id: c.cfg.id, x, y, yaw: st.yaw, roll: c.veh.roll, pitch: c.veh.pitch, steer: c.veh.steer, wheels: c.veh.ws.map((q) => q.angle),
      v: c.veh.centerVel()[0], w: st.w, gray: [...c.gray.analog], digital: [...c.gray.digital], sonar: [...c.sonar.range],
      imu: { ax: im.ax, ay: im.ay, az: im.az, gz: im.gz, yaw: im.yaw, roll: im.roll, pitch: im.pitch },
      enc: { counts: [...c.enc.counts], speeds: [...c.measured] }, out: c.out, dev: c.dev, batt: c.veh.battV, current: c.veh.current,
      slip: Math.max(...c.veh.ws.map((q) => q.slip)), status: c.status, prog: c.prog, lap: c.lap, cp: c.nextCp, penalty: c.penalty,
      metrics: c.metrics(w.t, w.go), sectors: c.sectors, lapTimes: c.lapTimes, rows, vars: links.get(c.cfg.id)?.vars,
    };
  });
  const events = w.events.slice(sentEv);
  sentEv = w.events.length;
  return { gen, t: w.t, clock: w.clock, cars, events, obstacles: w.targets.map((o) => [o.x, o.y]), rank: w.ranking().map((c) => c.cfg.id), done: w.done, rate };
}

async function python(c: CarSim, f: ControlFrame): Promise<ControlOutput> {
  const l = links.get(c.cfg.id);
  if (!l) throw new Error('Python 控制器未连接');
  return l.step(c, f);
}
function camera(c: CarSim, seq: number): Promise<VisionResult | null> {
  const [x, y] = c.veh.center();
  const key = `${c.cfg.id}:${seq}`;
  return new Promise((res) => {
    visionWait.set(key, res);
    post({ type: 'camera', pose: { x, y, yaw: c.veh.st.yaw, roll: c.veh.roll, pitch: c.veh.pitch, carId: c.cfg.id, seq, t: world!.t }, snap: snapshot() });
  });
}

/** 推进到积攒的时间用完；预算 14 ms，超出则丢弃余量（倍速自动降低，物理步长不变） */
async function pump() {
  if (busy) return;
  busy = true;
  const my = gen;
  try {
    const now = performance.now();
    acc += Math.min(0.1, (now - last) / 1000) * speed;
    last = now;
    const w = world;
    if (w && playing) {
      const dl = now + 14;
      let n = 0;
      while (acc >= PHYS_DT && !w.done) {
        const p = w.step();
        if (p) {
          await p;
          if (my !== gen) return;
          if (!playing) break;
        }
        acc -= PHYS_DT;
        n++;
        if (n % 16 === 0 && performance.now() > dl) { acc = Math.min(acc, 0.02 * speed); break; }
      }
      rateSim += n * PHYS_DT;
      if (now - rateT > 500) { rate = rateSim / ((now - rateT) / 1000); rateT = now; rateSim = 0; }
      if (w.done) setPlaying(false);
      post({ type: 'snap', snap: snapshot() });
    }
  } catch (e) {
    post({ type: 'console', carId: '', level: 'error', text: `仿真线程异常：${(e as Error).message}` });
    setPlaying(false);
  } finally {
    busy = false;
  }
}
function setPlaying(p: boolean) {
  playing = p;
  acc = 0;
  last = rateT = performance.now();
  rateSim = 0;
  if (!p) rate = 0;
  post({ type: 'state', playing: p });
}
setInterval(() => { if (playing) void pump(); }, 15);

self.onmessage = async (ev: MessageEvent<ToWorker>) => {
  const m = ev.data;
  switch (m.type) {
    case 'load': {
      gen = m.gen;
      wsBase = m.wsBase;
      setPlaying(false);
      for (const f of visionWait.values()) f(null);
      visionWait.clear();
      links.forEach((l) => l.close());
      links = new Map();
      try {
        world = new World(m.cfg, undefined, { python, camera });
      } catch (e) {
        world = null;
        post({ type: 'console', carId: '', level: 'error', text: `载入失败：${(e as Error).message}` });
        return;
      }
      setTrackInfo({ lineWidth: m.cfg.track.lineWidth, lineDark: !m.cfg.track.invert, forkHint: m.cfg.track.forkHint });
      for (const c of m.cfg.cars)
        if (c.algo === 'python') links.set(c.id, new PythonLink(m.wsBase, c.code ?? '', c.codeCaps ?? [], (level, text) => post({ type: 'console', carId: c.id, level, text })));
      sentRows = world.cars.map(() => 0);
      sentEv = 0;
      // 先采样一次，界面立即有真实读数
      for (const c of world.cars) { c.gray.sample(world.ct.raster, c.veh, 0); c.sonar.sample(c.veh, world.targets); }
      post({ type: 'ready', length: world.ct.main.length, minRadius: world.ct.minRadius });
      post({ type: 'snap', snap: snapshot() });
      break;
    }
    case 'play': if (world && !world.done) setPlaying(true); break;
    case 'pause': setPlaying(false); break;
    case 'speed': speed = m.speed; break;
    case 'stepFrame': {
      if (!world || busy || playing) break;
      busy = true;
      try {
        for (let i = 0; i < 20 && !world.done; i++) { const p = world.step(); if (p) await p; }
        post({ type: 'snap', snap: snapshot() });
      } finally { busy = false; }
      break;
    }
    case 'params': {
      const c = world?.cars.find((q) => q.cfg.id === m.carId);
      if (!c) break;
      Object.assign(c.cfg.params, m.params);
      if (c.ctrl) Object.assign((c.ctrl as unknown as { p: Record<string, number> }).p, m.params);
      if (m.params.period) c.controlPeriod = m.params.period;
      links.get(m.carId)?.setParams(m.params);
      break;
    }
    case 'sensors': {
      const c = world?.cars.find((q) => q.cfg.id === m.carId);
      if (!c) break;
      const count = c.cfg.sensors.gray.count;
      Object.assign(c.cfg.sensors.gray, m.sensors.gray, { count });
      Object.assign(c.cfg.sensors.sonar, m.sensors.sonar);
      Object.assign(c.cfg.sensors.imu, m.sensors.imu);
      Object.assign(c.cfg.sensors.camera, m.sensors.camera);
      if (!playing && world) { c.gray.sample(world.ct.raster, c.veh, world.t); post({ type: 'snap', snap: snapshot() }); }
      break;
    }
    case 'code': {
      // 热重载：新程序在新进程中载入成功后再替换，车辆状态保持不变
      const c = world?.cars.find((q) => q.cfg.id === m.carId);
      const old = links.get(m.carId);
      if (!c || !old) break;
      const my = gen;
      const link = new PythonLink(wsBase, m.code, c.cfg.codeCaps ?? [], (level, text) => post({ type: 'console', carId: m.carId, level, text }));
      link.whenReady().then(() => {
        if (my !== gen) { link.close(); return; }
        links.set(m.carId, link);
        link.setParams(c.cfg.params);
        setTimeout(() => old.close(), 200);
        post({ type: 'console', carId: m.carId, level: 'info', text: '已热重载' });
      }).catch(() => { link.close(); post({ type: 'console', carId: m.carId, level: 'info', text: '新代码载入失败，继续使用原程序' }); });
      break;
    }
    case 'env': if (world) Object.assign(world.cfg.env, m.env); break;
    case 'vision': {
      const k = `${m.carId}:${m.seq}`;
      const f = visionWait.get(k);
      visionWait.delete(k);
      f?.(m.result);
      break;
    }
  }
};

/**
 * 视觉闭环批量验证：用针孔模型从赛道反射率栅格生成摄像头画面，经真实 OpenCV 服务处理后驱动小车。
 * 画面只包含地面，不含障碍物与灯光，用于调参和回归；界面内使用三维渲染画面。
 * 用法：npx tsx tools/visionSim.ts [赛道,赛道|all] [车型] [种子] [key=value...]
 */
import { BUILTIN_TRACKS, compileTrack, makeCar, makeSim, PHYS_DT, Rng, sampleRaster, World, type CarSim, type CompiledTrack, type VehicleType, type VisionResult } from '../src/core';
import { DEFAULT_VISION } from '../src/lib/vision';

const BASE = () => process.env.BACKEND ?? 'ws://127.0.0.1:8765';
const noise = (() => { const r = new Rng(7); return Float32Array.from({ length: 65521 }, () => r.gauss()); })();

export function rasterCamera(ct: CompiledTrack, c: CarSim, w: number, h: number, rng: Rng): Uint8Array {
  const q = c.cfg.sensors.camera;
  const f = h / 2 / Math.tan((q.fov * Math.PI) / 360);
  const p = (q.pitch * Math.PI) / 180;
  const [cp, sp] = [Math.cos(p), Math.sin(p)];
  const out = new Uint8Array(w * h * 4);
  let k = Math.floor(rng.next() * noise.length);
  for (let v = 0; v < h; v++) {
    const b = (v + 0.5 - h / 2) / f;
    const den = sp + b * cp;
    const d = den > 1e-3 ? q.mountHeight / den : 99;
    const X = d * (cp - b * sp);
    for (let u = 0; u < w; u++) {
      const Y = -((u + 0.5 - w / 2) / f) * d;
      let r = 0.35;
      if (d < 3) { const [wx, wy] = c.veh.toWorld(X + q.forward, Y); r = sampleRaster(ct.raster, wx, wy); }
      const g = Math.max(0, Math.min(255, 255 * r * q.exposure + q.noise * 255 * noise[k++ % noise.length]));
      const o = (v * w + u) * 4;
      out[o] = out[o + 1] = out[o + 2] = g;
      out[o + 3] = 255;
    }
  }
  return out;
}
export async function visionRun(track: (typeof BUILTIN_TRACKS)[number], type: VehicleType, seed: number, over: Record<string, number>, vis: Partial<typeof DEFAULT_VISION> = {}) {
  const ws = new WebSocket(`${BASE()}/ws/vision`);
  await new Promise((a, b) => { ws.onopen = a; ws.onerror = b; });
  const waits = new Map<number, (r: VisionResult) => void>();
  ws.onmessage = (e) => { const r = JSON.parse(e.data as string); if (r.err) console.error(r.err); waits.get(r.id)?.(r); waits.delete(r.id); };
  const ct = compileTrack(track);
  const car = makeCar('c', '视觉车', type, 'vision', track, over);
  const w = 320, h = 240;
  const rng = new Rng(seed * 7919);
  const world = new World(makeSim(track, [car], { timeLimit: 120 }, seed), ct, {
    camera: (c, seq) => new Promise((res) => {
      const px = rasterCamera(ct, c, w, h, rng);
      const q = c.cfg.sensors.camera;
      const head = new TextEncoder().encode(JSON.stringify({ id: seq, w, h, debug: false, params: { ...DEFAULT_VISION, invertLine: track.invert, forkSide: track.forkHint, stopBar: track.parking.length > 0, ...vis }, line_width: track.lineWidth, cam: { fov: q.fov, height: q.mountHeight, pitch: q.pitch, forward: q.forward }, car: 'c', reset: seq === 1 }));
      const b = new Uint8Array(4 + head.length + px.length);
      new DataView(b.buffer).setUint32(0, head.length, true);
      b.set(head, 4);
      b.set(px, 4 + head.length);
      waits.set(seq, (r) => { r.seq = seq; res(r); });
      ws.send(b);
    }),
  });
  for (let i = 0; i < 121 / PHYS_DT && !world.done; i++) { const p = world.step(); if (p) await p; }
  ws.close();
  return world;
}
if (process.argv[1]?.includes('visionSim')) {
  const [tk = 'all', type = 'diff2', seed = '1', ...kv] = process.argv.slice(2);
  const over = Object.fromEntries(kv.filter((s) => !s.startsWith('v.')).map((s) => s.split('=')).map(([k, v]) => [k, +v]));
  const vis = Object.fromEntries(kv.filter((s) => s.startsWith('v.')).map((s) => s.slice(2).split('=')).map(([k, v]) => [k, Number.isNaN(+v) ? v : +v]));
  const list = BUILTIN_TRACKS.filter((t) => tk === 'all' ? !t.obstacles.length : tk.split(',').includes(t.id));
  await Promise.all(list.map(async (t) => {
    const w = await visionRun(t, type as VehicleType, +seed, over, vis);
    const m = w.cars[0].metrics(w.t, w.go);
    console.log(`${m.finished ? '完赛' : '失败'} ${t.id.padEnd(9)} t=${m.time.toFixed(2)}s v=${m.avgSpeed.toFixed(2)} MAE=${(m.mae * 1000).toFixed(1)}mm max=${(m.maxDev * 1000).toFixed(0)}mm 脱轨=${m.offTrack}${m.finished ? '' : ` ${w.events.at(-1)?.msg} @(${w.cars[0].veh.center().map((v) => v.toFixed(2))}) prog=${w.cars[0].prog.toFixed(2)} ${w.cars[0].out.state}`}`);
  }));
}

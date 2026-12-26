/** 在无渲染仿真中运行 Python 控制程序：npx tsx tools/pythonSim.ts 文件... （需要后端已启动） */
import { readFileSync } from 'node:fs';
import { builtinTrack, compileTrack, makeCar, makeSim, PHYS_DT, Rng, World, type Requirement } from '../src/core';
import { PythonLink, setTrackInfo } from '../src/sim/python';
import { DEFAULT_VISION } from '../src/lib/vision';
import { rasterCamera } from './visionSim';

export async function pythonRun(code: string, trackId?: string, seed = 1, base = process.env.BACKEND ?? 'ws://127.0.0.1:8765', log: (s: string) => void = () => {}) {
  const caps = (/数据来源：(.*)/.exec(code)?.[1] ?? 'gray').split(',').map((s) => s.trim()) as Requirement[];
  const track = builtinTrack(trackId ?? /赛道：(.*)/.exec(code)?.[1].trim() ?? 'rounded')!;
  const car = makeCar('c', 'Python', 'diff2', 'python', track, { period: 0.01 });
  car.code = code;
  car.codeCaps = caps;
  car.sensors.camera.enabled = caps.includes('camera');
  setTrackInfo({ lineWidth: track.lineWidth, lineDark: !track.invert, forkHint: track.forkHint });
  const link = new PythonLink(base, code, caps, (l, t) => log(`[${l}] ${t}`));
  const ct = compileTrack(track);
  const rng = new Rng(seed * 7919);
  let vs: WebSocket | null = null;
  if (caps.includes('camera')) { vs = new WebSocket(`${base}/ws/vision`); await new Promise((a) => { vs!.onopen = a; }); }
  const w = new World(makeSim(track, [car], { timeLimit: 120 }, seed), ct, {
    python: (c, f) => link.step(c, f),
    camera: (c, seq) => new Promise((res) => {
      const px = rasterCamera(ct, c, 320, 240, rng);
      const q = c.cfg.sensors.camera;
      const head = new TextEncoder().encode(JSON.stringify({ id: seq, w: 320, h: 240, params: DEFAULT_VISION, line_width: track.lineWidth, cam: { fov: q.fov, height: q.mountHeight, pitch: q.pitch, forward: q.forward }, car: 'c', reset: seq === 1 }));
      const b = new Uint8Array(4 + head.length + px.length);
      new DataView(b.buffer).setUint32(0, head.length, true);
      b.set(head, 4);
      b.set(px, 4 + head.length);
      vs!.onmessage = (e) => { const r = JSON.parse(e.data as string); r.seq = seq; res(r); };
      vs!.send(b);
    }),
  });
  for (let i = 0; i < 121 / PHYS_DT && !w.done; i++) { const p = w.step(); if (p) await p; }
  link.close();
  vs?.close();
  return w;
}
if (process.argv[1]?.includes('pythonSim')) {
  for (const f of process.argv.slice(2)) {
    const t0 = performance.now();
    const w = await pythonRun(readFileSync(f, 'utf8'), undefined, 1, undefined, console.log);
    const m = w.cars[0].metrics(w.t, w.go);
    console.log(`${m.finished ? '完赛' : '失败'} ${f.split('/').at(-1)} ${w.cfg.track.id} t=${m.time.toFixed(2)}s MAE=${(m.mae * 1000).toFixed(1)}mm 脱轨=${m.offTrack} 碰撞=${m.collisions} [${((performance.now() - t0) / 1000).toFixed(0)}s] ${m.finished ? '' : w.events.at(-1)?.msg}`);
  }
}

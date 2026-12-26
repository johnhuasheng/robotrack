/** 命令行无渲染仿真：npm run sim -- [赛道|all] [算法] [车型] [种子] [key=value...] */
import { BUILTIN_TRACKS, compileTrack, makeCar, makeSim, runHeadless, type VehicleType } from '../src/core';
const [tk = 'all', algo = 'pid', type = 'diff2', seed = '1', ...kv] = process.argv.slice(2);
const over = Object.fromEntries(kv.map((s) => s.split('=')).map(([k, v]) => [k, +v]));
for (const t of BUILTIN_TRACKS) {
  if (tk !== 'all' && t.id !== tk) continue;
  const t0 = performance.now();
  const w = runHeadless(makeSim(t, [makeCar('c', '测试车', type as VehicleType, algo, t, over)], { timeLimit: 120 }, +seed), compileTrack(t));
  const c = w.cars[0];
  const m = c.metrics(w.t, w.go);
  const ms = performance.now() - t0;
  console.log(`${m.finished ? '完赛' : '失败'} ${t.id.padEnd(9)} L=${w.ct.main.length.toFixed(2)}m Rmin=${w.ct.minRadius.toFixed(2)} t=${m.time.toFixed(2)}s v=${m.avgSpeed.toFixed(2)} vmax=${m.maxSpeed.toFixed(2)} MAE=${(m.mae * 1000).toFixed(1)}mm max=${(m.maxDev * 1000).toFixed(0)}mm 脱轨=${m.offTrack} 碰撞=${m.collisions} E=${m.energy.toFixed(0)}J [${(w.t / (ms / 1000)).toFixed(0)}x]${m.finished ? '' : ' ' + w.events.at(-1)?.msg + ` @(${c.veh.center().map((v) => v.toFixed(2))}) prog=${c.prog.toFixed(2)} ${c.out.state}`}`);
}

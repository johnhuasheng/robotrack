/** 物理计算速度：npx tsx tools/perf.ts */
import { builtinTrack, makeCar, makeSim, runHeadless } from '../src/core';
const t = builtinTrack('rounded')!;
for (const n of [1, 1, 4, 8]) {
  const c = makeSim(t, Array.from({ length: n }, (_, i) => makeCar(`c${i}`, `${i}`, 'diff2', 'pid', t)), { timeLimit: 60, laps: 2 });
  const a = performance.now();
  const w = runHeadless(c);
  console.log(`${n} 辆车：仿真 ${w.t.toFixed(1)} s 耗时 ${((performance.now() - a) / 1000).toFixed(2)} s，为实时的 ${(w.t * 1000 / (performance.now() - a)).toFixed(0)} 倍`);
}

/** 规划算法多种子检查：npx tsx tools/planSweep.ts [起始种子] [数量]。只要有一次没跑完或发生碰撞就返回 1。
 * 种子不改变小车遇到移动障碍的时机，因此同时轮换车速。 */
import { builtinTrack, makeCar, makeSim, runHeadless } from '../src/core';
const from = +(process.argv[2] ?? 1);
const n = +(process.argv[3] ?? 30);
const speed = (s: number) => (s % 13 === 0 ? 0.5 : +(0.3 + ((s * 0.0371) % 0.4)).toFixed(3));
let total = 0;
for (const algo of ['astar', 'dijkstra']) for (const id of ['slalom', 'avoid']) {
  const t = builtinTrack(id)!;
  const bad: string[] = [];
  for (let s = from; s < from + n; s++) {
    const w = runHeadless(makeSim(t, [makeCar('c', 'c', 'diff2', algo, t, { speed: speed(s) })], { timeLimit: 120 }, s));
    const c = w.cars[0];
    const m = c.metrics(w.t, w.go);
    if (!m.finished || m.collisions) bad.push(`种子 ${s} 车速 ${speed(s)}：${m.finished ? '完赛' : '未完成'}，碰撞 ${m.collisions}，${c.out.state}，${w.events.filter((e) => e.kind === 'collision' || e.kind === 'dnf').map((e) => `${e.t.toFixed(1)}s ${e.msg}@(${e.x?.toFixed(2)},${e.y?.toFixed(2)})`).join('；')}`);
  }
  total += bad.length;
  console.log(`${algo} ${id}：${n - bad.length} / ${n} 通过`);
  bad.forEach((b) => console.log('  ' + b));
}
process.exit(total ? 1 : 0);

/** 输出一次仿真的轨迹摘要，用于排查算法问题：tsx tools/trace.ts 赛道 算法 车型 t0 t1 */
import { builtinTrack, makeCar, makeSim, World } from '../src/core';
const [tk, algo, type, t0 = '0', t1 = '99'] = process.argv.slice(2);
const t = builtinTrack(tk)!;
const w = new World(makeSim(t, [makeCar('c', 'c', type as 'diff2', algo, t)]));
const c = w.cars[0];
while (!w.done && w.t < +t1) {
  w.step();
  if (w.t >= +t0 && w.tick % 50 === 0) {
    const [x, y] = c.veh.center();
    console.log(w.t.toFixed(2), x.toFixed(3), y.toFixed(3), ((c.veh.st.yaw * 57.3) % 360).toFixed(0), 'v', c.out.v.toFixed(2), 'u', c.out.u.toFixed(2), 'e', c.out.error.toFixed(2), c.out.state, c.gray.analog.map((a) => (a * 9).toFixed(0)).join(''), 'dev', (c.dev * 1000).toFixed(0), 'sonar', c.sonar.range.map((r) => r.toFixed(2)).join(' '));
  }
}

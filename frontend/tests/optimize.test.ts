import { describe, expect, it } from 'vitest';
import { builtinTrack, createOptimizer, DEFAULT_WEIGHTS, evaluate, GaussianProcess, makeCar, METHODS, type Method } from '../src/core';

const f = (x: number[]) => (x[0] - 0.3) ** 2 + 2 * (x[1] - 0.7) ** 2;
/** 以 par 个并行任务驱动优化器，结果乱序返回 */
function drive(m: Method, budget: number, par = 4) {
  const o = createOptimizer(m, 2, budget, 3);
  const fly: number[][] = [];
  let best = Infinity;
  let n = 0;
  while (n < budget) {
    while (fly.length < par) { const x = o.ask(); if (!x) break; expect(x.every((v) => v >= 0 && v <= 1)).toBe(true); fly.push(x); }
    if (!fly.length) break;
    const x = fly.splice(n % fly.length, 1)[0];
    const y = f(x);
    best = Math.min(best, y);
    o.tell(x, y);
    n++;
  }
  return { best, n };
}
describe('优化器', () => {
  it.each([['bayes', 60, 0.002], ['pso', 200, 0.002], ['ga', 200, 0.005], ['random', 200, 0.02], ['grid', 121, 0.02]] as const)('%s 能在二次函数上找到最优附近', (m, b, tol) => {
    expect(drive(m, b).best).toBeLessThan(tol);
  });
  it('网格遍历全部组合后结束', () => { expect(drive('grid', 100).n).toBe(100); });
  it('同一种子结果可重复', () => { for (const [m] of METHODS) expect(drive(m, 40)).toEqual(drive(m, 40)); });
  it('高斯过程在样本点处插值', () => {
    const X = [[0.1], [0.5], [0.9]];
    const gp = new GaussianProcess(X, [1, 3, 2], 0.3, 1e-6);
    X.forEach((x, i) => expect(gp.predict(x)[0]).toBeCloseTo([1, 3, 2][i], 2));
    expect(gp.predict([0.3])[1]).toBeGreaterThan(gp.predict([0.5])[1]);
  });
});
describe('调参目标', () => {
  const t = builtinTrack('rounded')!;
  const job = (params: Record<string, number>, seeds = [1]) => evaluate({ id: 1, car: makeCar('c', 'c', 'diff2', 'pid', t), params, tracks: [t], seeds, env: { groundMu: 0.9, ideal: false, seed: 1 }, weights: DEFAULT_WEIGHTS });
  it('同一参数重复评估完全一致', () => { expect(job({ kp: 0.6 })).toEqual(job({ kp: 0.6 })); });
  it('未完赛的代价远高于完赛', () => { const good = job({}); const badr = job({ kp: 0, speed: 2.5, search: 1 }); expect(good.cases[0].metrics.finished).toBe(true); if (!badr.cases[0].metrics.finished) expect(badr.cost).toBeGreaterThan(good.cost + 5); else expect(badr.cost).toBeGreaterThan(good.cost); });
  it('实际搜索优于默认参数', () => {
    const o = createOptimizer('bayes', 2, 25, 1);
    const base = job({}).cost;
    let best = Infinity;
    for (let i = 0; i < 25; i++) { const x = o.ask()!; const y = job({ kp: 0.1 + x[0] * 1.4, speed: 0.4 + x[1] * 0.9 }).cost; best = Math.min(best, y); o.tell(x, y); }
    expect(best).toBeLessThan(base);
  });
});

/** 调参目标：在多条赛道、多个随机种子上实际运行仿真并计算代价 */
import { compileTrack, type CompiledTrack, type Track } from './track';
import { runHeadless, type CarConfig, type EnvConfig, type Metrics } from './world';
import { clone, makeSim } from './defaults';

export interface Weights { time: number; dev: number; off: number; osc: number; energy: number }
export const DEFAULT_WEIGHTS: Weights = { time: 1, dev: 1, off: 1, osc: 0.3, energy: 0.1 };
export interface EvalJob { id: number; car: CarConfig; params: Record<string, number>; tracks: Track[]; seeds: number[]; env: EnvConfig; weights: Weights }
export interface EvalCase { track: string; seed: number; cost: number; metrics: Metrics }
export interface EvalResult { id: number; cost: number; cases: EvalCase[]; error?: string }

/** 单次运行的代价：各项先除以参考值变成无量纲量，再按权重加权平均 */
export function caseCost(m: Metrics, w: Weights, length: number, refSpeed: number): number {
  const sum = w.time + w.dev + w.off + w.osc + w.energy || 1;
  const ref = length / refSpeed;
  const c = (w.time * m.time) / ref + (w.dev * m.mae) / 0.01 + w.off * (m.offTrack * 3 + m.collisions * 3) + (w.osc * m.oscillation) / 2 + (w.energy * m.energy) / (length * 8);
  // 未完赛按剩余路程给出远大于正常值的代价，仍保留梯度
  return c / sum + (m.finished ? 0 : 10 + 20 * (1 - Math.min(1, Math.max(0, m.progress / length))));
}
const cache = new Map<string, CompiledTrack>();
export function evaluate(j: EvalJob): EvalResult {
  const cases: EvalCase[] = [];
  for (const t of j.tracks) {
    const key = JSON.stringify(t);
    let ct = cache.get(key);
    if (!ct) { if (cache.size > 24) cache.clear(); ct = compileTrack(t); cache.set(key, ct); }
    const L = ct.main.length;
    for (const seed of j.seeds) {
      const car = clone(j.car);
      Object.assign(car.params, j.params);
      const cfg = makeSim(t, [car], { laps: 1, timeLimit: Math.max(15, (L / t.suggestSpeed) * 3) }, seed, j.env.ideal, j.env.groundMu);
      const w = runHeadless(cfg, ct);
      const m = w.cars[0].metrics(w.t, w.go);
      cases.push({ track: t.name, seed, cost: caseCost(m, j.weights, L, t.suggestSpeed), metrics: m });
    }
  }
  return { id: j.id, cost: cases.reduce((s, c) => s + c.cost, 0) / cases.length, cases };
}

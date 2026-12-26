/** 黑箱优化器。变量统一归一化到 [0,1]，目标值越小越好。采用 ask/tell 接口，便于并行评估与暂停。 */
import { clamp, Rng } from './math';

export type Method = 'grid' | 'random' | 'ga' | 'pso' | 'bayes';
export const METHODS: [Method, string, string][] = [
  ['bayes', '贝叶斯优化', '用高斯过程拟合目标函数，每次选择期望改进最大的点。评估次数少时效率最高。'],
  ['pso', '粒子群', '一群粒子参考个体最优与全局最优移动。连续参数收敛较快。'],
  ['ga', '遗传算法', '选择、交叉、变异逐代进化。对不连续目标较稳健。'],
  ['random', '随机搜索', '均匀随机采样，适合快速了解参数范围。'],
  ['grid', '网格搜索', '按等间隔遍历组合。参数多时每维格点会很少。'],
];

export interface Optimizer {
  /** 取一个待评估点；需要等待结果时返回 null */
  ask(): number[] | null;
  tell(x: number[], y: number): void;
}

class Grid implements Optimizer {
  private i = 0;
  readonly levels: number;
  constructor(private d: number, budget: number) { this.levels = Math.max(2, Math.floor(budget ** (1 / d) + 1e-9)); }
  ask() {
    if (this.i >= this.levels ** this.d) return null;
    let k = this.i++;
    return Array.from({ length: this.d }, () => { const q = k % this.levels; k = Math.floor(k / this.levels); return q / (this.levels - 1); });
  }
  tell() { /* 网格与历史无关 */ }
}
class Random implements Optimizer {
  constructor(private d: number, private rng: Rng) {}
  ask() { return Array.from({ length: this.d }, () => this.rng.next()); }
  tell() { /* 随机搜索与历史无关 */ }
}
class Genetic implements Optimizer {
  private queue: number[][];
  private pop: { x: number[]; y: number }[] = [];
  private kids: { x: number[]; y: number }[] = [];
  private flying = 0;
  gen = 0;
  constructor(private d: number, private rng: Rng, private n: number) { this.queue = Array.from({ length: n }, (_, i) => (i === 0 ? [] : Array.from({ length: d }, () => rng.next()))); this.queue[0] = Array.from({ length: d }, () => rng.next()); }
  ask() {
    if (!this.queue.length) return null;
    this.flying++;
    return this.queue.shift()!;
  }
  tell(x: number[], y: number) {
    this.kids.push({ x, y });
    this.flying--;
    if (this.queue.length || this.flying > 0) return;
    // 精英保留 + 锦标赛选择 + BLX 交叉 + 高斯变异
    this.pop = [...this.pop, ...this.kids].sort((a, b) => a.y - b.y).slice(0, this.n);
    this.kids = [];
    this.gen++;
    const r = this.rng;
    const pick = () => { let b = this.pop[r.int(this.pop.length)]; for (let i = 0; i < 2; i++) { const c = this.pop[r.int(this.pop.length)]; if (c.y < b.y) b = c; } return b.x; };
    const sig = 0.15 * 0.9 ** this.gen + 0.02;
    this.queue = Array.from({ length: this.n }, () => {
      const [a, b] = [pick(), pick()];
      return a.map((v, i) => { const t = -0.25 + 1.5 * r.next(); let q = v + t * (b[i] - v); if (r.next() < 0.35) q += sig * r.gauss(); return clamp(q, 0, 1); });
    });
  }
}
class Swarm implements Optimizer {
  private p: { x: number[]; v: number[]; bx: number[]; by: number }[];
  private queue: number[];
  private fly = new Map<string, number>();
  private g: { x: number[]; y: number } = { x: [], y: Infinity };
  constructor(private d: number, private rng: Rng, n: number) {
    this.p = Array.from({ length: n }, () => { const x = Array.from({ length: d }, () => rng.next()); return { x, v: x.map(() => (rng.next() - 0.5) * 0.3), bx: x, by: Infinity }; });
    this.queue = this.p.map((_, i) => i);
  }
  ask() {
    if (!this.queue.length) return null;
    const i = this.queue.shift()!;
    const q = this.p[i];
    if (this.g.x.length && q.by < Infinity) {
      q.v = q.v.map((v, k) => clamp(0.68 * v + 1.5 * this.rng.next() * (q.bx[k] - q.x[k]) + 1.5 * this.rng.next() * (this.g.x[k] - q.x[k]), -0.25, 0.25));
      q.x = q.x.map((x, k) => { const n = x + q.v[k]; if (n < 0 || n > 1) q.v[k] *= -0.5; return clamp(n, 0, 1); });
    }
    this.fly.set(q.x.join(), i);
    return [...q.x];
  }
  tell(x: number[], y: number) {
    const i = this.fly.get(x.join());
    if (i === undefined) return;
    this.fly.delete(x.join());
    const q = this.p[i];
    if (y < q.by) { q.by = y; q.bx = [...x]; }
    if (y < this.g.y) this.g = { x: [...x], y };
    this.queue.push(i);
  }
}

/** Cholesky 分解求解 GP 后验 */
export class GaussianProcess {
  private L: number[][] = [];
  private a: number[] = [];
  private mean = 0;
  private sd = 1;
  constructor(private X: number[][], y: number[], private ls: number, private noise = 1e-3) {
    this.mean = y.reduce((p, q) => p + q, 0) / y.length;
    this.sd = Math.sqrt(y.reduce((p, q) => p + (q - this.mean) ** 2, 0) / y.length) || 1;
    const n = X.length;
    const L = Array.from({ length: n }, () => new Array(n).fill(0));
    for (let i = 0; i < n; i++)
      for (let j = 0; j <= i; j++) {
        let s = this.k(X[i], X[j]) + (i === j ? noise : 0);
        for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
        L[i][j] = i === j ? Math.sqrt(Math.max(s, 1e-10)) : s / L[j][j];
      }
    this.L = L;
    const z = this.fwd(y.map((v) => (v - this.mean) / this.sd));
    this.a = new Array(n).fill(0);
    for (let i = n - 1; i >= 0; i--) { let s = z[i]; for (let k = i + 1; k < n; k++) s -= L[k][i] * this.a[k]; this.a[i] = s / L[i][i]; }
    // 对数边际似然，用于选择长度尺度
    this.lml = -0.5 * z.reduce((p, q) => p + q * q, 0) - L.reduce((p, r, i) => p + Math.log(r[i]), 0);
  }
  lml: number;
  /** Matérn 5/2 */
  private k(a: number[], b: number[]) { let s = 0; for (let i = 0; i < a.length; i++) s += (a[i] - b[i]) ** 2; const r = Math.sqrt(5 * s) / this.ls; return (1 + r + (r * r) / 3) * Math.exp(-r); }
  private fwd(b: number[]) { const z = [...b]; for (let i = 0; i < z.length; i++) { for (let k = 0; k < i; k++) z[i] -= this.L[i][k] * z[k]; z[i] /= this.L[i][i]; } return z; }
  predict(x: number[]): [number, number] {
    const ks = this.X.map((q) => this.k(q, x));
    const m = ks.reduce((p, q, i) => p + q * this.a[i], 0);
    const v = this.fwd(ks);
    return [m * this.sd + this.mean, Math.sqrt(Math.max(1e-9, 1 + this.noise - v.reduce((p, q) => p + q * q, 0))) * this.sd];
  }
}
const cdf = (z: number) => { const t = 1 / (1 + 0.2316419 * Math.abs(z)); const p = 0.3989423 * Math.exp((-z * z) / 2) * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return z > 0 ? 1 - p : p; };
class Bayes implements Optimizer {
  private X: number[][] = [];
  private y: number[] = [];
  private fly: number[][] = [];
  private init: number[][];
  constructor(private d: number, private rng: Rng) {
    // 拉丁超立方初始化
    const n = Math.max(8, 2 * d + 2);
    const perm = () => { const a = Array.from({ length: n }, (_, i) => i); for (let i = n - 1; i > 0; i--) { const j = rng.int(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    const cols = Array.from({ length: d }, perm);
    this.init = Array.from({ length: n }, (_, i) => cols.map((c) => (c[i] + rng.next()) / n));
  }
  ask() {
    if (this.init.length) { const x = this.init.shift()!; this.fly.push(x); return x; }
    if (this.y.length < 4) return null;
    // 只用最近最优的一批点，控制分解规模
    let idx = this.y.map((_, i) => i);
    if (idx.length > 160) idx = idx.sort((a, b) => this.y[a] - this.y[b]).slice(0, 160);
    const best = Math.min(...this.y);
    const cap = best + 4 * (quantile(this.y, 0.5) - best) + 1e-6;
    const X = idx.map((i) => this.X[i]);
    const y = idx.map((i) => Math.min(this.y[i], cap));
    // 并行评估中的点按当前最优值假定，避免重复采样
    for (const f of this.fly) { X.push(f); y.push(best); }
    const gp = [0.15, 0.3, 0.6].map((ls) => new GaussianProcess(X, y, ls * Math.sqrt(this.d), 0.01)).reduce((a, b) => (b.lml > a.lml ? b : a));
    const ei = (x: number[]) => { const [m, s] = gp.predict(x); const z = (best - m) / s; return (best - m) * cdf(z) + s * 0.3989423 * Math.exp((-z * z) / 2); };
    const bx = this.X[this.y.indexOf(best)];
    let top: { x: number[]; e: number } = { x: bx, e: -1 };
    const r = this.rng;
    for (let i = 0; i < 400; i++) { const x = i % 2 ? Array.from({ length: this.d }, () => r.next()) : bx.map((v) => clamp(v + 0.12 * r.gauss(), 0, 1)); const e = ei(x); if (e > top.e) top = { x, e }; }
    for (let i = 0; i < 80; i++) { const x = top.x.map((v) => clamp(v + 0.03 * r.gauss(), 0, 1)); const e = ei(x); if (e > top.e) top = { x, e }; }
    this.fly.push(top.x);
    return [...top.x];
  }
  tell(x: number[], y: number) {
    const k = x.join();
    this.fly = this.fly.filter((q) => q.join() !== k);
    this.X.push(x);
    this.y.push(y);
  }
}
export function quantile(a: number[], q: number) { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; }
export function createOptimizer(m: Method, dim: number, budget: number, seed = 1): Optimizer {
  const rng = new Rng(seed);
  const n = clamp(Math.round(budget / 10), 8, 24);
  return m === 'grid' ? new Grid(dim, budget) : m === 'random' ? new Random(dim, rng) : m === 'ga' ? new Genetic(dim, rng, n) : m === 'pso' ? new Swarm(dim, rng, n) : new Bayes(dim, rng);
}

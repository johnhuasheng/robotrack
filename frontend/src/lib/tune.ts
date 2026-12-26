/** 自动调参任务：优化器在主线程，仿真评估在多个工作线程并行执行 */
import { create } from 'zustand';
import { clone, createOptimizer, DEFAULT_WEIGHTS, type CarConfig, type EnvConfig, type EvalCase, type EvalJob, type EvalResult, type Method, type Optimizer, type Track, type Weights } from '../core';

export interface Dim { key: string; label: string; min: number; max: number; step: number }
export interface Trial { n: number; params: Record<string, number>; cost: number; cases: EvalCase[] }
export interface TuneSetup { car: CarConfig; env: EnvConfig; dims: Dim[]; method: Method; budget: number; patience: number; weights: Weights; tracks: Track[]; seeds: number; valTracks: Track[] }
export interface Verdict { base: EvalResult; best: EvalResult; seeds: number[] }
interface T {
  status: 'idle' | 'running' | 'paused' | 'validating' | 'done';
  setup: TuneSetup | null;
  trials: Trial[];
  best: Trial | null;
  verdict: Verdict | null;
  why: string;
  elapsed: number;
  workers: number;
  weights: Weights;
}
export const useTune = create<T>(() => ({ status: 'idle', setup: null, trials: [], best: null, verdict: null, why: '', elapsed: 0, workers: 0, weights: DEFAULT_WEIGHTS }));

let pool: Worker[] = [];
let idle: Worker[] = [];
let opt: Optimizer | null = null;
let run = 0;
let next = 0;
let issued = 0;
let t0 = 0;
const wait = new Map<number, (r: EvalResult) => void>();

function boot() {
  if (pool.length) return;
  const n = Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 4) - 2));
  pool = Array.from({ length: n }, () => {
    const w = new Worker(new URL('./tuneWorker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<EvalResult>) => { idle.push(w); const f = wait.get(e.data.id); wait.delete(e.data.id); f?.(e.data); pump(); };
    return w;
  });
  idle = [...pool];
  useTune.setState({ workers: n });
}
function send(j: Omit<EvalJob, 'id'>): Promise<EvalResult> {
  const id = ++next;
  return new Promise((res) => { wait.set(id, res); idle.pop()!.postMessage({ ...j, id }); });
}
const quant = (v: number, d: Dim) => Math.min(d.max, Math.max(d.min, +(Math.round(v / d.step) * d.step).toFixed(6)));
export const toParams = (x: number[], dims: Dim[]) => Object.fromEntries(dims.map((d, i) => [d.key, quant(d.min + x[i] * (d.max - d.min), d)]));

export function startTune(s: TuneSetup) {
  boot();
  run++;
  opt = createOptimizer(s.method, s.dims.length, s.budget, 1 + (run % 1000));
  issued = 0;
  t0 = performance.now();
  useTune.setState({ status: 'running', setup: clone(s), trials: [], best: null, verdict: null, why: '', elapsed: 0 });
  pump();
}
export function pauseTune() { if (useTune.getState().status === 'running') { useTune.setState((s) => ({ status: 'paused', elapsed: s.elapsed + performance.now() - t0 })); } }
export function resumeTune() { if (useTune.getState().status === 'paused') { t0 = performance.now(); useTune.setState({ status: 'running' }); pump(); } }
export function stopTune() { const s = useTune.getState(); if (s.status === 'running' || s.status === 'paused') void finish('手动停止'); }

function pump() {
  const st = useTune.getState();
  const s = st.setup;
  if (st.status !== 'running' || !opt || !s) return;
  const my = run;
  while (idle.length && issued < s.budget) {
    const x = opt.ask();
    if (!x) { if (wait.size === 0) { void finish(s.method === 'grid' ? '网格已遍历完' : '搜索完成'); return; } break; }
    issued++;
    const params = toParams(x, s.dims);
    void send({ car: s.car, env: s.env, params, tracks: s.tracks, seeds: Array.from({ length: s.seeds }, (_, i) => i + 1), weights: s.weights }).then((r) => {
      if (my !== run) return;
      opt?.tell(x, Number.isFinite(r.cost) ? r.cost : 100);
      const q = useTune.getState();
      if (q.status === 'done' || q.status === 'validating') return;
      const t: Trial = { n: q.trials.length + 1, params, cost: Number.isFinite(r.cost) ? r.cost : 100, cases: r.cases };
      const best = !q.best || t.cost < q.best.cost ? t : q.best;
      useTune.setState({ trials: [...q.trials, t], best });
      if (q.trials.length + 1 >= s.budget) void finish('达到评估次数上限');
      else if (s.patience && t.n - best.n >= s.patience && s.method !== 'grid') void finish(`连续 ${s.patience} 次没有改进，自动停止`);
    });
  }
}
/** 用搜索时没有用过的随机种子重新运行，与原参数对比 */
async function finish(why: string) {
  const q = useTune.getState();
  const s = q.setup!;
  const my = run;
  if (q.status === 'validating' || q.status === 'done') return;
  const elapsed = q.elapsed + (q.status === 'running' ? performance.now() - t0 : 0);
  useTune.setState({ status: q.best ? 'validating' : 'done', why, elapsed });
  if (!q.best) return;
  const seeds = [101, 102, 103, 104, 105];
  const names = new Set<string>();
  const tracks = [...s.tracks, ...s.valTracks].filter((t) => !names.has(t.id) && names.add(t.id));
  const ask = async (params: Record<string, number>) => { while (!idle.length) await new Promise((r) => setTimeout(r, 30)); return send({ car: s.car, env: s.env, params, tracks, seeds, weights: s.weights }); };
  const [base, best] = await Promise.all([ask(Object.fromEntries(s.dims.map((d) => [d.key, s.car.params[d.key]]))), ask(q.best.params)]);
  if (my === run) useTune.setState({ status: 'done', verdict: { base, best, seeds } });
}

import { Pause, Play, Square } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { algoById, BUILTIN_TRACKS, METHODS, type EvalResult, type Method } from '../core';
import { api } from '../lib/api';
import { pauseTune, resumeTune, startTune, stopTune, useTune, type Dim } from '../lib/tune';
import { selCar, useApp } from '../store';
import { axis, Chart, PAL, tip } from './Chart';
import { Btn, cx, Empty, KV, Pick, Section, Slider } from './kit';
import { ALGO_OPTS, useSetAlgo } from './RightPanel';

const NO = ['vision', 'python'];
export default function TuneLab() {
  const app = useApp();
  const car = selCar(app);
  const T = useTune();
  const setAlgo = useSetAlgo();
  const a = car && algoById(car.algo);
  const [dims, setDims] = useState<Record<string, Dim & { on: boolean }>>({});
  const [method, setMethod] = useState<Method>('bayes');
  const [budget, setBudget] = useState(120);
  const [patience, setPatience] = useState(60);
  const [seeds, setSeeds] = useState(2);
  const [tracks, setTracks] = useState<string[]>([]);
  const [val, setVal] = useState<string[]>([]);
  const all = useMemo(() => [app.track, ...BUILTIN_TRACKS.filter((t) => t.id !== app.track.id)], [app.track]);
  useEffect(() => { setTracks([app.track.id]); setVal([]); }, [app.track.id]);
  useEffect(() => {
    if (!a || !car) return;
    setDims(Object.fromEntries(a.params.filter((p) => !p.options && p.key !== 'period').map((p) => {
      const v = car.params[p.key] ?? p.def;
      // 默认搜索范围取当前值附近，避免大量明显失控的组合
      const hi = Math.min(p.max, Math.max(v * 3, p.min + (p.max - p.min) * 0.1));
      return [p.key, { key: p.key, label: p.label, step: p.step, min: p.key === 'speed' ? Math.max(p.min, v * 0.7) : p.min, max: +hi.toFixed(3), on: a.tune.includes(p.key) }];
    })));
  }, [a?.id, car?.id]);
  if (!car) return <Empty>请先添加一辆小车。</Empty>;
  const busy = T.status === 'running' || T.status === 'paused' || T.status === 'validating';
  const on = Object.values(dims).filter((d) => d.on);
  const bad = NO.includes(car.algo);
  const start = () => startTune({ car, env: app.env, dims: on.map(({ on: _, ...d }) => d), method, budget, patience, weights: T.weights, tracks: all.filter((t) => tracks.includes(t.id)), seeds, valTracks: all.filter((t) => val.includes(t.id)) });
  const apply = () => { app.patchCar(car.id, (c) => { Object.assign(c.params, T.best!.params); }); };
  const save = () => api('/presets', { name: `${a!.name} 调参结果`, algo: car.algo, params: { ...T.setup!.car.params, ...T.best!.params }, note: `${METHODS.find((m) => m[0] === T.setup!.method)![1]}，代价 ${T.best!.cost.toFixed(3)}` }).then(() => app.notify('参数方案已保存')).catch((e) => app.notify(e.message, 'bad'));
  const pct = T.setup ? T.trials.length / T.setup.budget : 0;
  const list = (v: string[], set: (q: string[]) => void, skip: string[] = []) => <div className="max-h-40 overflow-y-auto bg-bg0 rounded-[3px] p-2 grid grid-cols-2 gap-x-2">{all.filter((t) => !skip.includes(t.id)).map((t) => <label key={t.id} className="flex items-center gap-1.5 truncate"><input type="checkbox" className="accent-[#3a8dde]" checked={v.includes(t.id)} onChange={(e) => set(e.target.checked ? [...v, t.id] : v.filter((q) => q !== t.id))} />{t.name}</label>)}</div>;

  return (
    <div className="flex-1 flex min-w-0" data-testid="tune">
      <aside className="w-[21rem] bg-bg1 border-r border-line overflow-y-auto shrink-0">
        <fieldset disabled={busy} className={cx(busy && 'opacity-60')}>
          <Section title="调参对象">
            {app.cars.length > 1 && <Pick label="小车" value={car.id} options={app.cars.map((c) => [c.id, c.name] as const)} onChange={(v) => app.set({ sel: v })} />}
            <Pick label="算法" value={car.algo} options={ALGO_OPTS.filter((o) => !NO.includes(o[0]))} onChange={(v) => setAlgo(car.id, v)} />
            {bad && <p className="text-warn leading-relaxed">当前是{car.algo === 'vision' ? '视觉' : ' Python '}算法，需要逐帧等待外部程序，不能用于批量调参。请选择其他算法。</p>}
          </Section>
          <Section title={`搜索参数（已选 ${on.length}）`}>
            {Object.values(dims).map((d) => { const set = (p: Partial<typeof d>) => setDims({ ...dims, [d.key]: { ...d, ...p } }); const num = (k: 'min' | 'max') => <input type="number" className="num w-16 bg-bg0 border border-line rounded-[3px] px-1" step={d.step} value={d[k]} onChange={(e) => set({ [k]: +e.target.value })} aria-label={`${d.label}${k === 'min' ? '下限' : '上限'}`} />; return (
              <div key={d.key} className="flex items-center gap-1.5"><label className="flex-1 flex items-center gap-2 truncate"><input type="checkbox" className="accent-[#3a8dde]" checked={d.on} onChange={(e) => set({ on: e.target.checked })} />{d.label}</label>{d.on && <>{num('min')}<span className="text-faint">至</span>{num('max')}</>}</div>); })}
          </Section>
          <Section title="搜索方法">
            <Pick value={method} options={METHODS.map((m) => [m[0], m[1]] as const)} onChange={setMethod} />
            <p className="text-dim leading-relaxed">{METHODS.find((m) => m[0] === method)![2]}</p>
            <Slider label="评估次数上限" value={budget} min={20} max={1000} step={10} onChange={setBudget} />
            {method !== 'grid' && <Slider label="无改进自动停止" value={patience} min={0} max={300} step={5} onChange={setPatience} tip="0 表示不自动停止" />}
          </Section>
          <Section title="优化目标权重">
            {([['time', '完成时间'], ['dev', '赛道偏差'], ['off', '脱轨与碰撞'], ['osc', '控制振荡'], ['energy', '能耗']] as const).map(([k, l]) => <Slider key={k} label={l} value={T.weights[k]} min={0} max={3} step={0.1} onChange={(v) => useTune.setState({ weights: { ...T.weights, [k]: v } })} />)}
          </Section>
          <Section title="搜索赛道">{list(tracks, setTracks)}<Slider label="每条赛道随机种子数" value={seeds} min={1} max={8} step={1} onChange={setSeeds} /></Section>
          <Section title="额外验证赛道" open={false}><p className="text-dim">不参与搜索，只用于检查结果能否推广。</p>{list(val, setVal, tracks)}</Section>
        </fieldset>
      </aside>
      <div className="flex-1 flex flex-col min-w-0 overflow-y-auto">
        <div className="flex items-center gap-2 px-4 py-2.5 border-b border-line bg-bg1 sticky top-0 z-10">
          {!busy && <Btn kind="accent" onClick={start} disabled={bad || !on.length || !tracks.length || on.some((d) => d.max <= d.min)} data-testid="tune-start"><Play size={14} />开始调参</Btn>}
          {T.status === 'running' && <Btn onClick={pauseTune}><Pause size={14} />暂停</Btn>}{T.status === 'paused' && <Btn kind="primary" onClick={resumeTune}><Play size={14} />继续</Btn>}
          {(T.status === 'running' || T.status === 'paused') && <Btn onClick={stopTune}><Square size={14} />停止</Btn>}
          <div className="flex-1 h-1.5 bg-bg3 rounded-[2px] overflow-hidden mx-2"><div className="h-full bg-blue" style={{ width: `${pct * 100}%` }} /></div>
          <span className="num text-dim" data-testid="tune-status">{T.setup ? `${T.trials.length} / ${T.setup.budget}` : ''}　{{ idle: '尚未开始', running: `运行中，${T.workers} 个线程`, paused: '已暂停', validating: '正在验证', done: T.why }[T.status]}</span>
        </div>
        {!T.trials.length ? <Empty>选择参数和赛道后开始。每次评估都是一次完整的无渲染仿真，使用与 3D 界面相同的物理模型和控制代码。</Empty> : <Results apply={apply} save={save} />}
      </div>
    </div>
  );
}
function Results({ apply, save }: { apply: () => void; save: () => void }) {
  const T = useTune();
  const app = useApp();
  const s = T.setup!;
  const done = T.status === 'done';
  const cap = useMemo(() => { const v = T.trials.map((t) => t.cost).sort((a, b) => a - b); return Math.max(v[0] * 1.5, Math.min(v[v.length - 1], v[Math.floor(v.length * 0.7)] * 1.3)); }, [T.trials]);
  const conv = useMemo(() => { let b = Infinity; return { grid: { left: 52, right: 16, top: 30, bottom: 34 }, legend: { top: 4, textStyle: { color: '#8f99a2' }, itemWidth: 12, itemHeight: 6 }, tooltip: { ...tip, trigger: 'item' }, xAxis: { type: 'value', ...axis('评估次数'), nameLocation: 'middle', nameGap: 22, min: 0, max: s.budget }, yAxis: { type: 'value', ...axis('代价'), max: +cap.toFixed(3) }, series: [
    { name: '每次评估', type: 'scatter', symbolSize: 4, color: '#59646e', data: T.trials.filter((t) => t.cost <= cap).map((t) => [t.n, t.cost]) }, { name: '历史最优', type: 'line', step: 'end', showSymbol: false, color: PAL[1], lineStyle: { width: 2 }, data: T.trials.map((t) => [t.n, (b = Math.min(b, t.cost))]) }] }; }, [T.trials, cap]);
  const top = useMemo(() => [...T.trials].sort((a, b) => a.cost - b.cost).slice(0, 8), [T.trials]);
  return (
    <div className="p-4 flex flex-col gap-5">
      <div className="grid grid-cols-[1fr_20rem] gap-5">
        <div><h3 className="text-dim mb-1">收敛曲线</h3><Chart option={conv} className="h-64" /></div>
        <div className="flex flex-col gap-1.5"><h3 className="text-dim">当前最优参数</h3>
          <div className="num text-[1.9rem] leading-tight">{T.best!.cost.toFixed(4)}<span className="text-faint text-sm ml-2">代价，第 {T.best!.n} 次</span></div>
          {s.dims.map((d) => <KV key={d.key} k={d.label} v={<>{T.best!.params[d.key]}<span className="text-faint ml-2">原 {+(s.car.params[d.key] ?? 0).toFixed(4)}</span></>} />)}
          <div className="grid grid-cols-2 gap-2 pt-2"><Btn kind="primary" disabled={!done} onClick={() => { apply(); app.notify('已应用到小车'); }}>应用到小车</Btn><Btn disabled={!done} onClick={save}>保存方案</Btn></div>
          <Btn disabled={!done} data-testid="tune-verify" onClick={() => { apply(); if (s.tracks[0].id !== app.track.id) app.setTrack(s.tracks[0]); app.set({ ws: 'sim' }); setTimeout(() => useApp.getState().play(), 200); }}>应用并在 3D 场景中运行</Btn>
        </div>
      </div>
      <div><h3 className="text-dim mb-1">参数分布（颜色越亮代价越低）</h3>
        <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(${Math.min(4, s.dims.length)},minmax(0,1fr))` }}>
          {s.dims.map((d) => <Chart key={d.key} className="h-48" option={{ grid: { left: 44, right: 10, top: 12, bottom: 34 }, tooltip: { ...tip, trigger: 'item' }, xAxis: { type: 'value', ...axis(d.label), nameLocation: 'middle', nameGap: 20, min: d.min, max: d.max, splitNumber: 4 }, yAxis: { type: 'value', ...axis(''), max: +cap.toFixed(3) }, visualMap: { show: false, dimension: 1, min: top[0].cost, max: cap, inRange: { color: ['#7fd0ff', '#2d6ea8', '#2a3138'] } }, series: [{ type: 'scatter', symbolSize: 5, data: T.trials.filter((t) => t.cost <= cap).map((t) => [t.params[d.key], t.cost]) }] }} />)}
        </div></div>
      {T.verdict && <Verdict base={T.verdict.base} best={T.verdict.best} />}
      <div><h3 className="text-dim mb-1">最优的 {top.length} 组</h3><table className="w-full num"><thead className="text-dim text-left"><tr><th className="font-normal py-1">次序</th><th className="font-normal">代价</th>{s.dims.map((d) => <th key={d.key} className="font-normal">{d.label}</th>)}<th className="font-normal">平均用时</th><th className="font-normal">平均偏差</th><th className="font-normal">完赛</th></tr></thead>
        <tbody>{top.map((t) => <tr key={t.n} className="border-t border-line"><td className="py-1">{t.n}</td><td>{t.cost.toFixed(4)}</td>{s.dims.map((d) => <td key={d.key}>{t.params[d.key]}</td>)}<td>{avg(t.cases, 'time').toFixed(2)} s</td><td>{(avg(t.cases, 'mae') * 1000).toFixed(1)} mm</td><td>{t.cases.filter((c) => c.metrics.finished).length} / {t.cases.length}</td></tr>)}</tbody></table></div>
    </div>
  );
}
const avg = (c: EvalResult['cases'], k: 'time' | 'mae' | 'energy' | 'oscillation' | 'offTrack' | 'collisions') => c.reduce((s, q) => s + q.metrics[k], 0) / (c.length || 1);
function Verdict({ base, best }: { base: EvalResult; best: EvalResult }) {
  const names = [...new Set(best.cases.map((c) => c.track))];
  const better = best.cost < base.cost;
  return (
    <div data-testid="verdict"><h3 className="text-dim mb-1">验证结果</h3>
      <p className="mb-2">使用 5 个搜索时未用过的随机种子重新运行：<span className={better ? 'text-ok' : 'text-warn'}>{better ? `代价由 ${base.cost.toFixed(3)} 降到 ${best.cost.toFixed(3)}` : `代价 ${best.cost.toFixed(3)}，没有优于原参数的 ${base.cost.toFixed(3)}，建议保留原参数`}</span></p>
      <table className="w-full num"><thead className="text-dim text-left"><tr>{['赛道', '参数', '完赛', '平均用时', '平均偏差', '脱轨', '振荡', '能耗'].map((h) => <th key={h} className="font-normal py-1">{h}</th>)}</tr></thead>
        <tbody>{names.flatMap((n) => ([['原参数', base], ['优化后', best]] as const).map(([l, r]) => { const c = r.cases.filter((q) => q.track === n); return <tr key={n + l} className="border-t border-line"><td className="py-1">{l === '原参数' ? n : ''}</td><td className={l === '优化后' ? 'text-orange' : 'text-dim'}>{l}</td><td>{c.filter((q) => q.metrics.finished).length} / {c.length}</td><td>{avg(c, 'time').toFixed(2)} s</td><td>{(avg(c, 'mae') * 1000).toFixed(1)} mm</td><td>{avg(c, 'offTrack').toFixed(1)}</td><td>{avg(c, 'oscillation').toFixed(2)}</td><td>{avg(c, 'energy').toFixed(0)} J</td></tr>; }))}</tbody></table>
    </div>
  );
}

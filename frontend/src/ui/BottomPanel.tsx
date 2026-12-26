import { Pause, Play, Rewind, SkipBack, SkipForward } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { RecField } from '../core';
import { recGet, recIndex, recLen, sim, type Rec } from '../sim/client';
import { selCar, useApp } from '../store';
import { axis, Chart, PAL, tip, type Opt } from './Chart';
import { Btn, cx, Empty, KV, Tabs } from './kit';
import { saveRun } from '../lib/runs';

type Group = 'dev' | 'speed' | 'ctrl' | 'pid' | 'sense' | 'power';
export const GROUPS: Record<Group, { name: string; unit: string; s: [RecField, string, number?][] }> = {
  dev: { name: '赛道偏差', unit: 'mm', s: [['dev', '赛道偏差', 1000]] },
  speed: { name: '速度', unit: 'm/s', s: [['vTarget', '目标速度'], ['v', '实际速度'], ['vL', '左轮'], ['vR', '右轮']] },
  ctrl: { name: '转向控制量', unit: 'm/s', s: [['u', '转向控制量'], ['err', '算法偏差（归一化）']] },
  pid: { name: 'PID 分量', unit: 'm/s', s: [['p', 'P'], ['i', 'I'], ['d', 'D'], ['u', '合计']] },
  sense: { name: 'IMU 与超声波', unit: '', s: [['gz', '角速度 rad/s'], ['ax', '纵向加速度 m/s²'], ['ay', '横向加速度 m/s²'], ['sF', '前方距离 m']] },
  power: { name: '电池', unit: '', s: [['batt', '电压 V'], ['current', '电流 A'], ['slip', '滑移 m/s']] },
};
export function seriesOf(r: Rec, f: RecField, k = 1, from = 0, max = 700): [number, number][] {
  const n = recLen(r);
  const st = Math.max(1, Math.floor((n - from) / max));
  const out: [number, number][] = [];
  for (let i = from; i < n; i += st) out.push([recGet(r, i, 't'), recGet(r, i, f) * k]);
  return out;
}

export function BottomPanel() {
  const [tab, setTab] = useState<'curve' | 'stats' | 'log' | 'replay'>('curve');
  const app = useApp();
  return (
    <section className="h-60 bg-bg1 border-t border-line flex flex-col min-h-0 shrink-0">
      <Tabs tabs={[['curve', '实时曲线'], ['stats', '统计'], ['log', '运行日志'], ['replay', '时间轴与回放']]} value={tab} onChange={setTab}
        right={<Btn kind="ghost" className="my-1 mr-1" disabled={!app.snap?.done} onClick={() => saveRun().then(() => app.notify('实验已保存，可在“实验报告”中对比')).catch((e) => app.notify(e.message, 'bad'))}>保存本次实验</Btn>} />
      {tab === 'curve' ? <Curves /> : tab === 'stats' ? <StatsTab /> : tab === 'log' ? <LogTab /> : <ReplayTab />}
    </section>
  );
}
function useTick(ms: number) {
  const [n, set] = useState(0);
  useEffect(() => { const t = setInterval(() => set((q) => q + 1), ms); return () => clearInterval(t); }, [ms]);
  return n;
}
function Curves() {
  const app = useApp();
  const car = selCar(app);
  const [on, setOn] = useState<Group[]>(['dev', 'speed', 'pid']);
  const [win, setWin] = useState(15);
  const tick = useTick(120);
  const active = app.playing || app.replaying;
  const key = active ? tick : `${app.snap?.t}${on}${win}${car?.id}${tick % 4 === 0 ? tick : 0}`;
  const opts = useMemo(() => {
    const r = sim.replay?.recs.get(car?.id ?? '') ?? sim.recs.get(car?.id ?? '');
    return on.map((g): Opt => {
      const d = GROUPS[g];
      let from = 0;
      let end = 0;
      if (r && recLen(r)) { end = sim.replay ? sim.replay.t : recGet(r, recLen(r) - 1, 't'); if (win && !sim.replay) from = recIndex(r, end - win); }
      return {
        grid: { left: 46, right: 12, top: 26, bottom: 22 }, tooltip: tip, legend: { type: 'scroll', top: 2, left: 44, right: 8, pageIconSize: 9, pageIconColor: '#8f99a2', pageTextStyle: { color: '#8f99a2', fontSize: 10 }, itemWidth: 12, itemHeight: 3, icon: 'rect', textStyle: { color: '#8f99a2', fontSize: 11 }, data: d.s.map((q) => q[1]) },
        xAxis: { type: 'value', ...axis(''), min: 'dataMin', max: 'dataMax', axisLabel: { color: '#6b757e', fontSize: 10, formatter: (v: number) => v.toFixed(1) } }, yAxis: { type: 'value', ...axis(''), splitNumber: 3 },
        series: d.s.map(([f, n, k], i) => ({ name: n, type: 'line', showSymbol: false, lineStyle: { width: 1.4 }, color: PAL[i], data: r ? seriesOf(r, f, k, from) : [], ...(i === 0 && sim.replay ? { markLine: { symbol: 'none', silent: true, label: { show: false }, lineStyle: { color: '#fff', type: 'solid', width: 1 }, data: [{ xAxis: end }] } } : {}) })),
      };
    });
  }, [key]);
  return (
    <div className="flex-1 flex min-h-0">
      <div className="w-36 border-r border-line p-2 flex flex-col gap-0.5 overflow-y-auto shrink-0">
        {(Object.keys(GROUPS) as Group[]).map((g) => <label key={g} className="flex items-center gap-2 py-0.5 cursor-pointer text-dim hover:text-txt"><input type="checkbox" className="accent-[#3a8dde]" checked={on.includes(g)} onChange={() => setOn(on.includes(g) ? on.filter((q) => q !== g) : [...on, g].slice(-4))} />{GROUPS[g].name}</label>)}
        <select className="mt-1" value={win} onChange={(e) => setWin(+e.target.value)} aria-label="时间窗口"><option value={5}>最近 5 秒</option><option value={15}>最近 15 秒</option><option value={60}>最近 60 秒</option><option value={0}>全部</option></select>
      </div>
      <div className="flex-1 grid min-w-0" style={{ gridTemplateColumns: `repeat(${Math.max(1, on.length)},minmax(0,1fr))` }}>
        {on.map((g, i) => <div key={g} className="relative border-r border-line last:border-0 min-w-0"><span className="absolute left-2 top-1.5 text-faint text-[0.85em] z-10">{GROUPS[g].unit}</span><Chart option={opts[i]} className="absolute inset-0" /></div>)}
      </div>
    </div>
  );
}
function StatsTab() {
  const snap = useApp((s) => s.snap);
  const cars = useApp((s) => s.cars);
  if (!snap) return <Empty>正在载入</Empty>;
  const H = ['小车', '用时', '平均速度', '最大速度', '平均绝对偏差', '均方根误差', '最大偏差', '脱轨', '碰撞', '能耗', '控制振荡', '状态'];
  return (
    <div className="flex-1 overflow-auto"><table className="w-full num"><thead className="text-dim text-left sticky top-0 bg-bg1"><tr>{H.map((h) => <th key={h} className="font-normal px-3 py-1.5 whitespace-nowrap">{h}</th>)}</tr></thead>
      <tbody>{snap.cars.map((c) => { const m = c.metrics; const cfg = cars.find((q) => q.id === c.id); return (
        <tr key={c.id} className="border-t border-line" data-testid="stat-row"><td className="px-3 py-1.5 whitespace-nowrap"><i className="inline-block w-2.5 h-2.5 rounded-[2px] mr-2" style={{ background: cfg?.vehicle.color }} />{cfg?.name}</td>
          <td className="px-3">{m.time.toFixed(2)} s</td><td className="px-3">{m.avgSpeed.toFixed(3)} m/s</td><td className="px-3">{m.maxSpeed.toFixed(3)} m/s</td><td className="px-3">{(m.mae * 1000).toFixed(1)} mm</td><td className="px-3">{(m.rmse * 1000).toFixed(1)} mm</td><td className="px-3">{(m.maxDev * 1000).toFixed(1)} mm</td>
          <td className={cx('px-3', m.offTrack > 0 && 'text-bad')}>{m.offTrack}</td><td className={cx('px-3', m.collisions > 0 && 'text-bad')}>{m.collisions}</td><td className="px-3">{m.energy.toFixed(0)} J</td><td className="px-3">{m.oscillation.toFixed(2)}</td>
          <td className={cx('px-3 whitespace-nowrap', c.status === 'finished' && 'text-ok', c.status === 'dnf' && 'text-bad')}>{{ ready: '待发', running: '行驶中', finished: '完赛', dnf: '未完成' }[c.status]}</td></tr>); })}</tbody></table></div>
  );
}
const TONE: Record<string, string> = { finish: 'text-ok', lap: 'text-ok', offtrack: 'text-warn', collision: 'text-bad', dnf: 'text-bad', error: 'text-bad', rescue: 'text-warn' };
function LogTab() {
  const { events, logs, cars } = useApp();
  const name = (id: string) => cars.find((c) => c.id === id)?.name ?? '';
  const all = [...events.map((e) => ({ t: e.t, who: name(e.car), msg: e.msg, tone: TONE[e.kind] ?? 'text-dim' })), ...logs.map((l) => ({ t: l.t, who: name(l.car), msg: l.text, tone: l.level === 'error' ? 'text-bad' : 'text-dim' }))].sort((a, b) => b.t - a.t);
  if (!all.length) return <Empty>点击“开始”后，出发、检查点、脱轨、碰撞与冲线会记录在这里。</Empty>;
  return <ul className="flex-1 overflow-y-auto px-3 py-1.5 leading-relaxed">{all.map((e, i) => <li key={i} className="flex gap-3"><span className="num text-faint w-16 text-right shrink-0">{e.t.toFixed(2)}</span><span className="w-20 shrink-0 truncate">{e.who}</span><span className={cx('whitespace-pre-wrap', e.tone)}>{e.msg}</span></li>)}</ul>;
}
export function startReplay() {
  let end = 0;
  sim.recs.forEach((r) => { const n = recLen(r); if (n) end = Math.max(end, recGet(r, n - 1, 't')); });
  if (!end) return false;
  sim.replay = { t: 0, playing: true, speed: 1, recs: sim.recs, end };
  useApp.setState({ replaying: true });
  return true;
}
function ReplayTab() {
  const app = useApp();
  const car = selCar(app);
  useTick(50);
  const r = sim.replay;
  if (!r) return <Empty>{app.playing ? '运行中，暂停或结束后可以回放。' : '回放使用本次运行每 20 毫秒的真实记录。'}<div className="pt-3"><Btn kind="primary" disabled={app.playing || !(app.snap && app.snap.t > 0.1)} onClick={() => startReplay()} data-testid="replay">进入回放</Btn></div></Empty>;
  const rec = r.recs.get(car?.id ?? '');
  const i = rec && recLen(rec) ? recIndex(rec, r.t) : 0;
  const g = (f: RecField) => (rec && recLen(rec) ? recGet(rec, i, f) : 0);
  const step = (d: number) => { r.playing = false; r.t = Math.min(r.end, Math.max(0, Math.round((r.t + d * 0.02) * 50) / 50)); };
  const marks = app.events.filter((e) => ['offtrack', 'collision', 'checkpoint', 'finish', 'lap'].includes(e.kind) && (e.car === car?.id || app.cars.length === 1));
  const go = app.race.countdown;
  return (
    <div className="flex-1 flex flex-col p-3 gap-3 min-h-0">
      <div className="flex items-center gap-2">
        <Btn onClick={() => { r.t = 0; }} aria-label="回到开头"><SkipBack size={15} /></Btn><Btn onClick={() => step(-1)} aria-label="上一帧"><Rewind size={15} />上一帧</Btn>
        <Btn kind="primary" className="w-20" onClick={() => { if (r.t >= r.end) r.t = 0; r.playing = !r.playing; }}>{r.playing ? <Pause size={15} /> : <Play size={15} />}{r.playing ? '暂停' : '播放'}</Btn><Btn onClick={() => step(1)}><SkipForward size={15} />下一帧</Btn>
        <select className="!w-24 num" value={r.speed} onChange={(e) => { r.speed = +e.target.value; }} aria-label="回放速度">{[-1, 0.1, 0.25, 0.5, 1, 2, 4, 8].map((s) => <option key={s} value={s}>{s < 0 ? '倒放' : `${s}×`}</option>)}</select>
        <span className="num text-[1.2rem] ml-2" data-testid="replay-t">{r.t.toFixed(2)} <span className="text-faint text-sm">/ {r.end.toFixed(2)} s</span></span><div className="flex-1" />
        <Btn onClick={() => { sim.replay = null; app.set({ replaying: false }); }}>退出回放</Btn>
      </div>
      <div className="relative pt-3">
        <input type="range" min={0} max={r.end} step={0.02} value={r.t} style={{ '--p': `${(r.t / r.end) * 100}%` } as React.CSSProperties} onChange={(e) => { r.t = +e.target.value; r.playing = false; }} aria-label="时间轴" />
        {marks.map((e, k) => <button key={k} title={`${(e.t - go).toFixed(2)} s　${e.msg}`} aria-label={e.msg} onClick={() => { r.t = Math.max(0, e.t - go - 0.5); }} className={cx('absolute top-0 w-1.5 h-3 -ml-[3px] rounded-[1px]', e.kind === 'collision' ? 'bg-bad' : e.kind === 'offtrack' ? 'bg-warn' : e.kind === 'checkpoint' ? 'bg-blue' : 'bg-ok')} style={{ left: `${((e.t - go) / r.end) * 100}%` }} />)}
      </div>
      <div className="grid grid-cols-6 gap-x-6"><KV k="速度" v={`${g('v').toFixed(3)} m/s`} /><KV k="偏差" v={`${(g('dev') * 1000).toFixed(1)} mm`} /><KV k="控制量" v={g('u').toFixed(3)} /><KV k="P" v={g('p').toFixed(3)} /><KV k="I" v={g('i').toFixed(3)} /><KV k="D" v={g('d').toFixed(3)} /><KV k="电压" v={`${g('batt').toFixed(2)} V`} /><KV k="角速度" v={g('gz').toFixed(3)} /><KV k="前方距离" v={`${(g('sF') * 100).toFixed(0)} cm`} /><KV k="左轮" v={g('vL').toFixed(3)} /><KV k="右轮" v={g('vR').toFixed(3)} /><KV k="进度" v={`${g('prog').toFixed(2)} m`} /></div>
    </div>
  );
}

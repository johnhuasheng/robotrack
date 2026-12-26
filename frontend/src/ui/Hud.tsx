import { useEffect, useState } from 'react';
import { recGet, recIndex, recLen, sim } from '../sim/client';
import { useApp } from '../store';
import { cx } from './kit';

const T = (s: number) => (s >= 60 ? `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}` : s.toFixed(2));
/** 叠加在三维画面上的比赛信息 */
export function Hud() {
  const { snap, cars, zen, ws, race, replaying, view, sel, track } = useApp();
  const [, tick] = useState(0);
  useEffect(() => { if (!replaying) return; const i = setInterval(() => tick((q) => q + 1), 100); return () => clearInterval(i); }, [replaying]);
  if (!snap || ws === 'track') return null;
  const n = cars.length;
  const cols = n <= 1 ? 1 : n <= 4 ? 2 : n <= 6 ? 3 : 4;
  const c = snap.cars.find((q) => q.id === sel) ?? snap.cars[0];
  const showRank = n > 1;
  // 回放时名次、时间与车速取自记录
  const rp = replaying ? sim.replay : null;
  const at = (id: string) => { const r = rp?.recs.get(id); if (!r || !recLen(r)) return { prog: 0, v: 0, end: 0 }; const i = recIndex(r, rp!.t); return { prog: recGet(r, i, 'prog'), v: recGet(r, i, 'v'), end: recGet(r, recLen(r) - 1, 't') }; };
  const rank = rp ? cars.map((q) => q.id).sort((a, b) => { const [p, q] = [at(a), at(b)]; const [fa, fb] = [rp.t >= p.end, rp.t >= q.end]; return fa && fb ? p.end - q.end : q.prog - p.prog; }) : snap.rank;
  return (
    <div className="absolute inset-0 pointer-events-none select-none text-white">
      {snap.clock < 0 && snap.clock > -race.countdown - 0.01 && race.countdown > 0 && snap.t > 0 && <div className="absolute inset-0 grid place-items-center"><span className="num text-[9rem] font-bold leading-none drop-shadow-[0_2px_10px_rgba(0,0,0,.7)]">{Math.ceil(-snap.clock)}</span></div>}
      {snap.clock >= 0 && snap.clock < 0.9 && race.countdown > 0 && <div className="absolute inset-0 grid place-items-center"><span className="text-[6rem] font-bold text-orange drop-shadow-[0_2px_10px_rgba(0,0,0,.7)]">出发</span></div>}
      {replaying && <div className="absolute top-3 left-1/2 -translate-x-1/2 bg-black/60 px-3 py-1 rounded-[3px]">回放</div>}
      {view === 'split' && <div className="absolute inset-0 grid" style={{ gridTemplateColumns: `repeat(${cols},1fr)`, gridAutoRows: '1fr' }}>{cars.map((q) => <div key={q.id} className="p-2"><span className="bg-black/60 px-2 py-0.5 rounded-[2px]"><i className="inline-block w-2.5 h-2.5 mr-1.5" style={{ background: q.vehicle.color }} />{q.name}</span></div>)}</div>}
      {showRank && view !== 'split' && (
        <ol className="absolute top-3 left-3 bg-black/60 rounded-[3px] py-1 min-w-56" data-testid="rank">
          {rank.map((id, i) => { const q = snap.cars.find((k) => k.id === id); if (!q) return null; const cfg = cars.find((k) => k.id === id); if (!cfg) return null; const lead = snap.cars.find((k) => k.id === rank[0])!; return (
            <li key={id} className={cx('flex items-center gap-2 px-2.5 py-1', id === sel && 'bg-white/10')}><b className="num w-4">{i + 1}</b><i className="w-1 h-4" style={{ background: cfg.vehicle.color }} /><span className="flex-1 truncate">{cfg.name}</span><span className="num text-[#c4ccd2]">{rp ? (i === 0 ? `${Math.max(0, at(id).prog).toFixed(1)} m` : `-${Math.max(0, at(rank[0]).prog - at(id).prog).toFixed(2)} m`) : q.status === 'finished' ? `${T(q.metrics.time + q.penalty)}` : q.status === 'dnf' ? '退赛' : i === 0 ? `${Math.max(0, q.prog).toFixed(1)} m` : `-${(lead.prog - q.prog).toFixed(2)} m`}</span></li>); })}
        </ol>
      )}
      {rp && zen && c && <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex bg-black/60 rounded-[3px] num text-[1.5rem] px-5 py-2 gap-6"><span>{T(Math.max(0, rp.t))} s</span><span>{at(c.id).v.toFixed(2)} m/s</span></div>}
      {!rp && (zen || ws === 'race') && c && view !== 'split' && (
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex bg-black/60 rounded-[3px] divide-x divide-white/15">
          {[['时间', `${T(Math.max(0, c.metrics.time))}`], ['圈数', `${Math.min(race.laps, c.lap + 1)}/${race.laps}`], ['检查点', `${c.status === 'finished' ? track.checkpoints : c.cp}/${track.checkpoints}`], ['车速', `${Math.abs(c.v).toFixed(2)} m/s`], ['罚时', `${c.penalty.toFixed(1)} s`]].map(([k, v]) => <div key={k} className="px-5 py-2 text-center"><div className="text-[0.85rem] text-[#a9b3bb]">{k}</div><div className="num text-[1.5rem] leading-tight">{v}</div></div>)}
        </div>
      )}
    </div>
  );
}

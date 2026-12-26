import { Plus, Trash2 } from 'lucide-react';
import { useEffect } from 'react';
import { BUILTIN_TRACKS, clone, sensorsFor, VEHICLE_PRESETS, type VehicleType } from '../core';
import { api } from '../lib/api';
import { bestGhost, chooseMode, COLORS, loadBoard, MODES, newCar, openReplay, setGhost, startSeries, useRace } from '../lib/race';
import { useApp } from '../store';
import { Btn, confirmDelete, cx, Pick, Section, Slider, Toggle } from './kit';
import { ALGO_OPTS, useSetAlgo } from './RightPanel';

const VT = Object.entries(VEHICLE_PRESETS).map(([k, v]) => [k as VehicleType, v.name] as const);
const algoName = (id: string) => ALGO_OPTS.find((a) => a[0] === id)?.[1] ?? id;
export default function RaceLab() {
  const app = useApp();
  const R = useRace();
  const setAlgo = useSetAlgo();
  const { race, cars, snap } = app;
  const bad = (e: Error) => app.notify(e.message, 'bad');
  useEffect(() => { void loadBoard(); }, [app.track.id, race.laps, app.backend]);
  useEffect(() => { if (race.mode === 'free') chooseMode('time'); }, []);
  const S = R.series;
  const over = snap?.done && race.mode !== 'free';
  const full = race.mode === 'time' || race.mode === 'ghost';
  return (
    <aside className="w-[23rem] bg-bg1 border-r border-line overflow-y-auto shrink-0">
      <Section title="赛制">
        <div className="grid grid-cols-2 gap-1">{MODES.map((m) => <Btn key={m.id} data-mode={m.id} kind={race.mode === m.id ? 'primary' : 'plain'} onClick={() => chooseMode(m.id)}>{m.name}</Btn>)}</div>
        <p className="text-dim leading-relaxed">{MODES.find((m) => m.id === race.mode)?.desc}</p>
        {race.mode !== 'series' && <Pick label="赛道" value={app.track.id} options={[...(BUILTIN_TRACKS.some((t) => t.id === app.track.id) ? [] : [[app.track.id, app.track.name] as const]), ...BUILTIN_TRACKS.filter((t) => race.mode === 'parking' ? t.parking.length : race.mode === 'obstacle' ? t.obstacles.length : !t.parking.length).map((t) => [t.id, t.name] as const)]} onChange={(v) => { const t = BUILTIN_TRACKS.find((q) => q.id === v); if (t) app.setTrack(t); }} />}
        {race.mode === 'series' ? <Btn kind="accent" disabled={S.active || !S.tracks.length} onClick={startSeries} data-testid="race-start">{S.active ? `第 ${S.round + 1} / ${S.tracks.length} 场进行中` : '开始积分赛'}</Btn>
          : <Btn kind="accent" onClick={() => (app.playing ? app.pause() : app.play())} data-testid="race-start">{app.playing ? '暂停比赛' : over ? '再来一次' : '开始比赛'}</Btn>}
      </Section>
      {over && snap && (
        <Section title="比赛结果"><table className="w-full num" data-testid="result"><thead className="text-dim text-left"><tr>{['名次', '小车', '用时', '罚时', '总成绩'].map((h) => <th key={h} className="font-normal">{h}</th>)}</tr></thead>
          <tbody>{snap.rank.map((id, i) => { const c = snap.cars.find((q) => q.id === id)!; const cfg = cars.find((q) => q.id === id); const f = c.status === 'finished'; return <tr key={id} className="border-t border-line"><td className="py-1">{f ? i + 1 : '—'}</td><td className="truncate max-w-24"><i className="inline-block w-2 h-2 mr-1.5" style={{ background: cfg?.vehicle.color }} />{cfg?.name}</td><td>{f ? c.metrics.time.toFixed(3) : '未完成'}</td><td>{c.penalty ? `+${c.penalty.toFixed(1)}` : ''}</td><td className={cx(i === 0 && f && 'text-orange')}>{f ? (c.metrics.time + c.penalty).toFixed(3) : ''}</td></tr>; })}</tbody></table>
          <div className="text-faint">{R.saving ? '正在保存成绩' : R.lastRun ? '成绩已从仿真记录写入排行榜' : ''}</div>
          {R.lastRun && <Btn onClick={() => openReplay(R.lastRun!).catch(bad)}>回放本场</Btn>}
        </Section>
      )}
      {race.mode === 'series' && (
        <Section title="积分赛程">
          <div className="max-h-44 overflow-y-auto grid grid-cols-2 gap-x-2 bg-bg0 rounded-[3px] p-2">{BUILTIN_TRACKS.filter((t) => !t.parking.length).map((t) => <label key={t.id} className="flex items-center gap-1.5 truncate"><input type="checkbox" className="accent-[#3a8dde]" disabled={S.active} checked={S.tracks.includes(t.id)} onChange={(e) => useRace.setState({ series: { ...S, tracks: e.target.checked ? [...S.tracks, t.id] : S.tracks.filter((q) => q !== t.id) } })} />{t.name}</label>)}</div>
          <p className="text-faint">积分依次为 10、8、6、5、4、3、2、1，未完赛不得分。</p>
          {S.rounds.length > 0 && <table className="w-full num" data-testid="points"><thead className="text-dim text-left"><tr><th className="font-normal">小车</th>{S.rounds.map((r, i) => <th key={i} className="font-normal" title={r.track}>第{i + 1}场</th>)}<th className="font-normal">积分</th></tr></thead><tbody>{[...cars].sort((a, b) => (S.points[b.id] ?? 0) - (S.points[a.id] ?? 0)).map((c) => <tr key={c.id} className="border-t border-line"><td className="py-1">{c.name}</td>{S.rounds.map((r, i) => <td key={i}>{r.rank.indexOf(c.id) + 1}</td>)}<td className="text-orange">{S.points[c.id] ?? 0}</td></tr>)}</tbody></table>}
        </Section>
      )}
      {race.mode === 'ghost' && <Section title="幽灵车"><p className="text-dim">{app.ghost ? `对手：${app.ghost.name}，${app.ghost.time.toFixed(3)} s` : '尚未选择对手。'}</p><Btn onClick={() => loadBoard().then(bestGhost).catch(bad)}>使用历史最佳</Btn></Section>}
      <Section title={`参赛车辆（${cars.length} / 8）`} right={!full && <Btn kind="ghost" disabled={cars.length >= 8} onClick={() => app.setCars([...cars, newCar(cars.length, 'pid')])}><Plus size={14} />添加</Btn>}>
        {cars.map((c) => (
          <div key={c.id} data-testid="racer" className={cx('rounded-[3px] p-2 flex flex-col gap-1.5 bg-bg0 border', c.id === app.sel ? 'border-blue' : 'border-transparent')}>
            <div className="flex items-center gap-2"><button aria-label="更换颜色" className="w-4 h-4 rounded-[2px]" style={{ background: c.vehicle.color }} onClick={() => app.patchCar(c.id, (q) => { q.vehicle.color = COLORS[(COLORS.indexOf(q.vehicle.color) + 1) % 8]; })} /><input className="flex-1 min-w-0 bg-transparent" key={c.name} defaultValue={c.name} aria-label="车名" onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== c.name) app.patchCar(c.id, (q) => { q.name = v; }); }} /><Btn kind="ghost" className="!py-0.5" onClick={() => app.set({ sel: c.id })}>跟随</Btn>{cars.length > 1 && <Btn kind="ghost" className="!px-1 !py-0.5" aria-label="移除" onClick={() => app.setCars(cars.filter((q) => q.id !== c.id))}><Trash2 size={14} /></Btn>}</div>
            <div className="grid grid-cols-2 gap-1.5"><Pick value={c.vehicle.type} options={VT} onChange={(t) => app.patchCar(c.id, (q) => { q.vehicle = { ...clone(VEHICLE_PRESETS[t]), color: q.vehicle.color }; const cam = q.sensors.camera.enabled; q.sensors = sensorsFor(t, q.sensors.gray.count); q.sensors.camera.enabled = cam; })} /><Pick value={c.algo} options={ALGO_OPTS.filter((a) => a[0] !== 'python' || c.code)} onChange={(a) => setAlgo(c.id, a)} /></div>
            {c.params.speed !== undefined && <Slider label="基础速度" value={c.params.speed} min={0.1} max={2.5} step={0.01} unit="m/s" onChange={(v) => app.patchCar(c.id, (q) => { q.params.speed = v; }, 'params')} />}
          </div>
        ))}
        <p className="text-faint">其余参数可在“仿真”页选中小车后调整。</p>
      </Section>
      <Section title="规则" open={false}>
        <Slider label="圈数" value={race.laps} min={1} max={10} step={1} onChange={(v) => app.setRace({ laps: Math.round(v) })} /><Slider label="倒计时" value={race.countdown} min={0} max={10} step={1} unit="s" onChange={(v) => app.setRace({ countdown: v })} /><Slider label="时间限制" value={race.timeLimit} min={10} max={900} step={10} unit="s" onChange={(v) => app.setRace({ timeLimit: v })} />
        <Toggle label="车辆之间可碰撞" value={race.collide} onChange={(v) => app.setRace({ collide: v })} /><Toggle label="脱轨后裁判复位" value={race.onLost === 'rescue'} onChange={(v) => app.setRace({ onLost: v ? 'rescue' : 'stop' })} />
        <Slider label="脱轨罚时" value={race.offPenalty} min={0} max={10} step={0.5} unit="s" onChange={(v) => app.setRace({ offPenalty: v })} /><Slider label="碰撞罚时" value={race.hitPenalty} min={0} max={10} step={0.5} unit="s" onChange={(v) => app.setRace({ hitPenalty: v })} /><Slider label="复位罚时" value={race.rescuePenalty} min={0} max={30} step={0.5} unit="s" onChange={(v) => app.setRace({ rescuePenalty: v })} />
      </Section>
      <Section title={`排行榜（${app.track.name}，${race.laps} 圈）`}>
        {!R.board.length ? <p className="text-faint">完成比赛后，成绩会自动出现在这里。</p> : <ol data-testid="board">{R.board.slice(0, 20).map((b, i) => <li key={b.id} className="border-t border-line first:border-0 py-1.5"><div className="flex gap-2 num"><b className={cx('w-5', i === 0 && 'text-orange')}>{i + 1}</b><span className="flex-1 truncate">{b.car}<span className="text-faint ml-2">{algoName(b.algo)}</span></span><span>{b.total.toFixed(3)} s</span></div>
          <div className="flex items-center text-faint pl-7"><span className="flex-1 num">{b.created.slice(5, 16)}</span>{b.run_id && <><Btn kind="ghost" className="!py-0" onClick={() => setGhost(b.run_id!, b.car_id).then(() => app.notify('已设为幽灵车')).catch(bad)}>设为幽灵</Btn><Btn kind="ghost" className="!py-0" onClick={() => openReplay(b.run_id!).catch(bad)}>回放</Btn></>}<Btn kind="ghost" className="!py-0" onClick={() => { if (confirmDelete(`s${b.id}`)) api(`/scores/${b.id}`, undefined, 'DELETE').then(loadBoard).catch(bad); else app.notify('再次点击“删除”以确认'); }}>删除</Btn></div></li>)}</ol>}
      </Section>
    </aside>
  );
}

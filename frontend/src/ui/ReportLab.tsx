import { Download } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { algoById, REC_FIELDS, type RecField } from '../core';
import { api, download } from '../lib/api';
import { openReplay, setGhost } from '../lib/race';
import { getRun, listRuns, type RunBrief, type RunRecord } from '../lib/runs';
import { useApp } from '../store';
import { axis, Chart, PAL, tip } from './Chart';
import { Btn, confirmDelete, cx, Empty, Pick } from './kit';
import { pathD } from './TrackThumb';

const FMT: [string, string, string][] = [['pdf', 'PDF 报告', '完整报告，含曲线'], ['docx', 'Word 报告', '可继续编辑'], ['xlsx', 'Excel 数据', '含全部记录与图表'], ['csv', 'CSV 数据', '每 20 ms 一行'], ['png', 'PNG 曲线', '300 dpi 图片包'], ['json', 'JSON 配置', '可重现实验']];
type F = [RecField, string, number, string];
const CURVES: F[] = [['dev', '赛道偏差', 1000, 'mm'], ['v', '实际速度', 1, 'm/s'], ['vTarget', '目标速度', 1, 'm/s'], ['vL', '左轮速度', 1, 'm/s'], ['vR', '右轮速度', 1, 'm/s'], ['u', '转向控制量', 1, 'm/s'], ['p', 'P 分量', 1, 'm/s'], ['i', 'I 分量', 1, 'm/s'], ['d', 'D 分量', 1, 'm/s'], ['gz', '角速度', 1, 'rad/s'], ['batt', '电池电压', 1, 'V'], ['current', '电流', 1, 'A'], ['slip', '滑移速度', 1, 'm/s'], ['sF', '前方距离', 1, 'm']];
const algo = (id: string) => algoById(id)?.name ?? 'Python 自定义代码';

export default function ReportLab() {
  const app = useApp();
  const [runs, setRuns] = useState<RunBrief[] | null>(null);
  const [sel, setSel] = useState<number[]>([]);
  const [data, setData] = useState<Record<number, RunRecord>>({});
  const [cv, setCv] = useState<[RecField, RecField]>(['dev', 'v']);
  const [xk, setXk] = useState<'t' | 'prog'>('t');
  const [busy, setBusy] = useState('');
  const bad = (e: Error) => app.notify(e.message, 'bad');
  const load = () => listRuns().then((r) => { setRuns(r); setSel((s) => { const k = s.filter((i) => r.some((q) => q.id === i)); return k.length || !r.length ? k : [r[0].id]; }); }).catch((e) => { setRuns([]); bad(e); });
  useEffect(() => { void load(); }, []);
  useEffect(() => { sel.filter((i) => !data[i]).forEach((i) => getRun(i).then((r) => setData((d) => ({ ...d, [i]: r }))).catch(bad)); }, [sel]);
  const recs = sel.map((i) => data[i]).filter(Boolean);
  const series = useMemo(() => recs.flatMap((r) => r.cars.map((c) => ({ id: `${r.id}-${c.id}`, run: r, car: c, cfg: r.config.cars.find((q) => q.id === c.id)! }))).slice(0, 8), [recs.map((r) => r.id).join()]);
  const names = useMemo(() => { const m = new Map<string, number>(); return series.map((s) => { const b = recs.length > 1 ? `#${s.run.id} ${s.cfg.name}` : s.cfg.name; const n = m.get(b) ?? 0; m.set(b, n + 1); return n ? `${b} ${n + 1}` : b; }); }, [series]);
  const opt = (f: RecField) => {
    const d = CURVES.find((q) => q[0] === f)!;
    const fi = REC_FIELDS.indexOf(f);
    const xi = REC_FIELDS.indexOf(xk);
    return { grid: { left: 54, right: 16, top: 30, bottom: 36 }, legend: { top: 4, type: 'scroll', textStyle: { color: '#8f99a2' }, itemWidth: 14, itemHeight: 3, icon: 'rect' }, tooltip: tip, xAxis: { type: 'value', ...axis(xk === 't' ? '时间 / s' : '赛道里程 / m'), nameLocation: 'middle', nameGap: 22, min: 0 }, yAxis: { type: 'value', ...axis(`${d[1]} / ${d[3]}`) },
      series: series.map((s, i) => { const n = Math.floor(s.car.rows.length / s.car.stride); const st = Math.max(1, Math.floor(n / 900)); const pts: number[][] = []; for (let k = 0; k < n; k += st) pts.push([s.car.rows[k * s.car.stride + xi], s.car.rows[k * s.car.stride + fi] * d[2]]); return { name: names[i], type: 'line', showSymbol: false, color: PAL[i % 8], lineStyle: { width: 1.4 }, data: pts }; }) };
  };
  const exp = async (f: string) => {
    setBusy(f);
    try {
      const r = await fetch(`/api/runs/${sel[0]}/export/${f}?page=1&compare=${sel.slice(1).join(',')}`);
      if (!r.ok) throw new Error(`导出失败 (${r.status})`);
      const name = r.headers.get('x-file-name');
      const b = await r.blob();
      if (!name || !b.size) throw new Error('导出失败：没有收到文件内容，可能被下载软件拦截');
      download(decodeURIComponent(name), new Blob([b]));
    } catch (e) { bad(e as Error); } finally { setBusy(''); }
  };
  const tr = recs[0]?.config.track;
  const same = recs.filter((r) => r.config.track.id === tr?.id);
  const best = (k: 'time' | 'mae' | 'rmse' | 'maxDev' | 'energy' | 'oscillation') => Math.min(...series.filter((s) => s.car.status === 'finished').map((s) => s.car.metrics[k]));
  const cell = (s: (typeof series)[number], k: Parameters<typeof best>[0], t: string) => <td className={cx('px-2 whitespace-nowrap', series.length > 1 && s.car.status === 'finished' && s.car.metrics[k] === best(k) && 'text-ok')}>{t}</td>;
  return (
    <div className="flex-1 flex min-w-0" data-testid="report">
      <aside className="w-[21rem] bg-bg1 border-r border-line flex flex-col min-h-0 shrink-0">
        <div className="px-3 h-10 flex items-center border-b border-line font-semibold">实验记录<span className="text-faint font-normal ml-2">可多选对比</span></div>
        <ul className="flex-1 overflow-y-auto">
          {runs && !runs.length && <Empty>还没有保存的实验。运行结束后点击“保存本次实验”，比赛成绩会自动保存。</Empty>}
          {runs?.map((r) => <li key={r.id} data-run={r.id} className={cx('flex gap-2 px-3 py-2 border-b border-line', sel.includes(r.id) && 'bg-bg3')}>
            <input type="checkbox" className="accent-[#3a8dde] mt-1 self-start" aria-label={`对比 ${r.name}`} checked={sel.includes(r.id)} onChange={(e) => setSel(e.target.checked ? [...sel, r.id].slice(-6) : sel.filter((i) => i !== r.id))} />
            <button className="flex-1 text-left min-w-0" onClick={() => setSel([r.id])}><span className="block truncate">{r.name}</span><span className="block text-faint num">#{r.id}　{r.created.slice(5, 16)}　{r.summary.length} 辆</span></button>
            <Btn kind="ghost" className="!px-1.5 self-start" onClick={() => { if (confirmDelete(`run${r.id}`)) api(`/runs/${r.id}`, undefined, 'DELETE').then(load).catch(bad); else app.notify('再次点击“删除”以确认'); }}>删除</Btn></li>)}
        </ul>
      </aside>
      {!recs.length ? <div className="flex-1"><Empty>选择左侧的实验查看结果。</Empty></div> : (
        <div className="flex-1 overflow-y-auto min-w-0">
          <div className="flex items-center gap-2 px-4 py-2.5 border-b border-line bg-bg1 sticky top-0 z-10 flex-wrap">
            <span className="text-dim mr-1">导出</span>{FMT.map(([f, l, t]) => <Btn key={f} title={t} disabled={!!busy} onClick={() => exp(f)} data-fmt={f}><Download size={14} />{busy === f ? '正在生成' : l}</Btn>)}
            <div className="flex-1" /><Btn onClick={() => openReplay(sel[0]).catch(bad)}>3D 回放</Btn><Btn onClick={() => setGhost(sel[0], recs[0].cars[0].id).then(() => app.notify('已叠加为幽灵车')).catch(bad)}>设为幽灵车</Btn>
          </div>
          <div className="p-4 flex flex-col gap-5">
            <div className="overflow-x-auto"><table className="w-full num"><thead className="text-dim text-left"><tr>{['小车', '算法', '赛道', '用时', '平均速度', '最大速度', '平均偏差', '均方根', '最大偏差', '脱轨', '碰撞', '能耗', '振荡'].map((h) => <th key={h} className="font-normal px-2 py-1 whitespace-nowrap">{h}</th>)}</tr></thead>
              <tbody>{series.map((s, i) => { const m = s.car.metrics; return <tr key={s.id} className="border-t border-line"><td className="px-2 py-1.5 whitespace-nowrap"><i className="inline-block w-2.5 h-2.5 rounded-[2px] mr-2" style={{ background: PAL[i % 8] }} />{names[i]}</td><td className="px-2 whitespace-nowrap">{algo(s.cfg.algo)}</td><td className="px-2 whitespace-nowrap">{s.run.config.track.name}</td>{s.car.status === 'finished' ? cell(s, 'time', `${m.time.toFixed(3)} s`) : <td className="px-2 text-bad">未完成</td>}<td className="px-2">{m.avgSpeed.toFixed(3)}</td><td className="px-2">{m.maxSpeed.toFixed(3)}</td>{cell(s, 'mae', `${(m.mae * 1000).toFixed(1)} mm`)}{cell(s, 'rmse', `${(m.rmse * 1000).toFixed(1)} mm`)}{cell(s, 'maxDev', `${(m.maxDev * 1000).toFixed(1)} mm`)}<td className="px-2">{m.offTrack}</td><td className="px-2">{m.collisions}</td>{cell(s, 'energy', `${m.energy.toFixed(0)} J`)}{cell(s, 'oscillation', m.oscillation.toFixed(2))}</tr>; })}</tbody></table></div>
            <div className="grid grid-cols-2 gap-5">
              <div><h3 className="text-dim mb-1">行驶轨迹{same.length < recs.length && <span className="text-faint ml-2">仅叠加相同赛道的实验</span>}</h3>
                {tr && <svg viewBox={`${-tr.board.w / 2} ${-tr.board.h / 2} ${tr.board.w} ${tr.board.h}`} className="w-full max-h-[26rem] rounded-[3px]" style={{ background: tr.invert ? '#17191b' : '#dfe2e4' }}>
                  {tr.paths.map((p, i) => <path key={i} d={pathD(p)} fill="none" stroke={tr.invert ? '#d9dcde' : '#a8afb5'} strokeWidth={p.width ?? tr.lineWidth} />)}{tr.obstacles.map((o) => <circle key={o.id} cx={o.x} cy={-o.y} r={Math.max(o.w, o.l) / 2} fill="#6d757c" />)}
                  {series.map((s, i) => { if (s.run.config.track.id !== tr.id) return null; let d = ''; for (let k = 0; k < s.car.rows.length; k += s.car.stride * 2) d += `${k ? 'L' : 'M'}${s.car.rows[k + 1].toFixed(3)} ${(-s.car.rows[k + 2]).toFixed(3)}`; return <path key={s.id} d={d} fill="none" stroke={PAL[i % 8]} strokeWidth={tr.board.w / 420} />; })}
                  {same.flatMap((r) => r.events.filter((e) => (e.kind === 'offtrack' || e.kind === 'collision') && e.x !== undefined).map((e, i) => <circle key={`${r.id}-${i}`} cx={e.x} cy={-e.y!} r={tr.board.w / 90} fill="none" stroke={e.kind === 'collision' ? '#d0312d' : '#d79b00'} strokeWidth={tr.board.w / 300}><title>{e.msg}</title></circle>))}
                </svg>}</div>
              <div><h3 className="text-dim mb-1">参数差异</h3><Params series={series} names={names} /></div>
            </div>
            <div className="flex items-center gap-3"><Pick label="横轴" value={xk} options={[['t', '时间'], ['prog', '赛道里程']]} onChange={setXk} />{([0, 1] as const).map((i) => <Pick key={i} label={`曲线 ${i + 1}`} value={cv[i]} options={CURVES.map((q) => [q[0], q[1]] as const)} onChange={(v) => setCv(i ? [cv[0], v] : [v, cv[1]])} />)}</div>
            {cv.map((f, i) => <Chart key={i} option={opt(f)} className="h-64" />)}
          </div>
        </div>
      )}
    </div>
  );
}
function Params({ series, names }: { series: { id: string; cfg: RunRecord['config']['cars'][number]; run: RunRecord }[]; names: string[] }) {
  const rows: [string, string[]][] = [['算法', series.map((s) => algo(s.cfg.algo))], ['车型', series.map((s) => s.cfg.vehicle.name)], ['灰度路数', series.map((s) => String(s.cfg.sensors.gray.count))], ['地面摩擦', series.map((s) => String(s.run.config.env.groundMu))], ['随机种子', series.map((s) => String(s.run.config.env.seed))]];
  const keys = [...new Set(series.flatMap((s) => Object.keys(s.cfg.params)))];
  for (const k of keys) rows.push([series.map((s) => algoById(s.cfg.algo)?.params.find((p) => p.key === k)?.label).find(Boolean) ?? k, series.map((s) => (s.cfg.params[k] === undefined ? '' : String(+s.cfg.params[k].toFixed(4))))]);
  const show = series.length > 1 ? rows.filter((r) => new Set(r[1]).size > 1) : rows;
  if (!show.length) return <Empty>所选实验的参数完全相同。</Empty>;
  return <div className="overflow-auto max-h-[26rem]"><table className="w-full num"><thead className="text-dim text-left"><tr><th />{names.map((n) => <th key={n} className="font-normal px-2 whitespace-nowrap">{n}</th>)}</tr></thead><tbody>{show.map(([k, v], i) => <tr key={i} className="border-t border-line"><td className="text-dim py-1 whitespace-nowrap">{k}</td>{v.map((q, j) => <td key={j} className="px-2 whitespace-nowrap">{q}</td>)}</tr>)}</tbody></table></div>;
}

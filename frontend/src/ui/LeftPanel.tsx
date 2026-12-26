import { Copy, Dices, Pencil, Trash2, Upload } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { BUILTIN_TRACKS, clone, makeCar, randomTrack, makeSim, runHeadless, sensorsFor, topSpeed, trackStats, validateTrack, VEHICLE_PRESETS, type Track, type VehicleParams, type VehicleType } from '../core';
import { api, pickFile } from '../lib/api';
import { SCENES } from '../scene/Environments';
import { selCar, useApp } from '../store';
import { Btn, cx, KV, Section, Slider, Tabs, Toggle, Pick } from './kit';
import { TrackThumb } from './TrackThumb';

export const CAR_COLORS = ['#e8751a', '#2f7fe0', '#c8342b', '#3b8f5a', '#e0b01f', '#8b5bb5', '#dfe3e6', '#23a5a5'];

export function LeftPanel() {
  const [tab, setTab] = useState<'track' | 'car' | 'scene'>('track');
  return (
    <aside className="w-[21rem] bg-bg1 border-r border-line flex flex-col min-h-0">
      <Tabs tabs={[['track', '赛道'], ['car', '小车'], ['scene', '场景']]} value={tab} onChange={setTab} />
      <div className="flex-1 overflow-y-auto">{tab === 'track' ? <TrackTab /> : tab === 'car' ? <CarTab /> : <SceneTab />}</div>
    </aside>
  );
}
function TrackTab() {
  const { track, setTrack, set, info, notify, backend } = useApp();
  const [mine, setMine] = useState<Track[]>([]);
  const [cat, setCat] = useState('全部');
  const [seed, setSeed] = useState(1);
  useEffect(() => { if (backend) api<{ data: Track }[]>('/tracks').then((r) => setMine(r.map((q) => q.data))).catch(() => {}); }, [backend, track]);
  const all = useMemo(() => [...mine, ...BUILTIN_TRACKS], [mine]);
  const cats = ['全部', ...new Set(all.map((t) => t.category))];
  const gen = () => {
    try {
      // 先用无渲染仿真实际跑一遍，确认可通行再采用
      for (let i = 0; i < 12; i++) {
        const t = randomTrack(seed + i, 3);
        const w = runHeadless(makeSim(t, [makeCar('v', '验证', 'diff2', 'pid', t)], { timeLimit: 90 }));
        if (w.cars[0].status === 'finished') { setSeed(seed + i + 1); setTrack(t); notify(`已生成并验证可通行，用时 ${w.cars[0].metrics(w.t, w.go).time.toFixed(1)} s`); return; }
      }
      notify('未找到可通行的随机赛道，请更换种子', 'bad');
    } catch (e) { notify((e as Error).message, 'bad'); }
  };
  const st = useMemo(() => trackStats(track), [track]);
  return (<>
    <div className="p-3 border-b border-line">
      <div className="flex items-baseline justify-between"><h2 className="font-bold text-[1.1rem]">{track.name}</h2><span className="text-dim">难度 {track.difficulty}/5</span></div>
      <p className="text-dim mt-1 mb-2 leading-relaxed">{track.desc}</p>
      <div className="grid grid-cols-2 gap-x-4"><KV k="长度" v={`${(info.length || st.length).toFixed(2)} m`} /><KV k="最小半径" v={st.minRadius > 50 ? '直线' : st.minRadius < 0.08 ? '直角' : `${st.minRadius.toFixed(2)} m`} /><KV k="弯道数" v={st.turns} /><KV k="平均曲率" v={`${st.meanCurvature.toFixed(2)} /m`} /></div>
      <div className="flex gap-1.5 mt-2">
        <Btn className="flex-1" onClick={() => set({ ws: 'track' })}><Pencil size={14} />编辑</Btn>
        <Btn className="flex-1" onClick={gen} title="随机生成并实际试跑验证"><Dices size={14} />随机生成</Btn>
        <Btn onClick={() => pickFile('.json').then((s) => { const t = JSON.parse(s); const e = validateTrack(t); if (e.length) throw new Error(e[0]); setTrack(t); }).catch((e) => notify(`导入失败：${e.message}`, 'bad'))} title="导入 JSON" aria-label="导入赛道"><Upload size={14} /></Btn>
      </div>
    </div>
    <div className="px-3 pt-3"><Pick value={cat} options={cats.map((c) => [c, c] as const)} onChange={setCat} label="分类" /></div>
    <ul className="p-2">
      {all.filter((t) => cat === '全部' || t.category === cat).map((t) => (
        <li key={t.id}><button onClick={() => setTrack(t)} data-track={t.id} className={cx('w-full flex items-center gap-3 p-1.5 rounded-[3px] text-left', track.id === t.id ? 'bg-bg3 shadow-[inset_2px_0_0_var(--color-orange)]' : 'hover:bg-bg2')}>
          <TrackThumb track={t} className="w-20 h-13 shrink-0 rounded-[2px]" />
          <span className="min-w-0"><span className="block truncate">{t.name}</span><span className="block text-faint text-[0.88em]">{t.category}　难度 {t.difficulty}</span></span>
        </button></li>
      ))}
    </ul>
  </>);
}

const VT = Object.entries(VEHICLE_PRESETS).map(([k, v]) => [k as VehicleType, v.name] as const);
function CarTab() {
  const app = useApp();
  const car = selCar(app);
  if (!car) return null;
  const v = car.vehicle;
  const up = (k: keyof VehicleParams, x: unknown) => app.patchCar(car.id, (c) => { (c.vehicle as unknown as Record<string, unknown>)[k] = x; });
  const S = (label: string, k: keyof VehicleParams, min: number, max: number, step: number, unit: string, kk = 1) => <Slider label={label} value={v[k] as number} min={min} max={max} step={step} unit={unit} k={kk} onChange={(x) => up(k, x)} />;
  const add = () => {
    if (app.cars.length >= 8) return;
    const n = app.cars.length;
    const id = `c${Date.now().toString(36)}`;
    const c = clone(car);
    app.setCars([...app.cars, { ...c, id, name: `${'一二三四五六七八'[n]}号车`, vehicle: { ...c.vehicle, color: CAR_COLORS[n] } }], id);
  };
  return (<>
    <div className="p-3 border-b border-line flex flex-col gap-2">
      <div className="flex flex-wrap gap-1">
        {app.cars.map((c) => <button key={c.id} onClick={() => app.set({ sel: c.id })} className={cx('flex items-center gap-1.5 px-2 py-1 rounded-[3px] border', c.id === car.id ? 'border-blue bg-bg3' : 'border-line text-dim')}><i className="w-2.5 h-2.5 rounded-[2px]" style={{ background: c.vehicle.color }} />{c.name}</button>)}
      </div>
      <div className="flex gap-1.5"><Btn className="flex-1" onClick={add} disabled={app.cars.length >= 8}><Copy size={14} />复制为新车</Btn><Btn kind="danger" disabled={app.cars.length < 2} onClick={() => app.setCars(app.cars.filter((c) => c.id !== car.id))} aria-label="删除小车"><Trash2 size={14} /></Btn></div>
    </div>
    <Section title="基本">
      <label className="grid grid-cols-[5.5rem_1fr] items-center gap-2"><span className="text-dim">名称</span><input className="bg-bg0 border border-line rounded-[3px] px-2 py-1 min-w-0" defaultValue={car.name} key={car.id} onBlur={(e) => e.target.value.trim() && app.patchCar(car.id, (c) => { c.name = e.target.value.trim(); })} /></label>
      <Pick label="车型" value={v.type} options={VT} onChange={(t) => app.patchCar(car.id, (c) => { c.vehicle = { ...clone(VEHICLE_PRESETS[t]), color: c.vehicle.color }; const cam = c.sensors.camera.enabled; const n = c.sensors.gray.count; c.sensors = sensorsFor(t, n); c.sensors.camera.enabled = cam; })} />
      <div className="grid grid-cols-[5.5rem_1fr] items-center gap-2"><span className="text-dim">车身颜色</span><span className="flex gap-1">{CAR_COLORS.map((c) => <button key={c} aria-label={`颜色 ${c}`} onClick={() => up('color', c)} className={cx('w-5 h-5 rounded-[2px]', v.color === c && 'outline outline-2 outline-white')} style={{ background: c }} />)}</span></div>
      <KV k="理论最高车速" v={`${topSpeed(v).toFixed(2)} m/s`} />
    </Section>
    <Section title="车体尺寸">
      {S('车身长度', 'length', 120, 500, 1, 'mm', 1000)}{S('车身宽度', 'width', 80, 350, 1, 'mm', 1000)}{S('整车质量', 'mass', 0.3, 15, 0.05, 'kg')}
      {S('轮距', 'trackWidth', 80, 320, 1, 'mm', 1000)}{S('轴距', 'wheelBase', 60, 400, 1, 'mm', 1000)}
      {(['前后', '左右', '高度'] as const).map((l, i) => <Slider key={l} label={`重心${l}`} value={v.cg[i]} k={1000} min={i === 2 ? 10 : -60} max={i === 2 ? 150 : 60} step={1} unit="mm" onChange={(x) => up('cg', v.cg.map((q, j) => (j === i ? x : q)))} />)}
    </Section>
    <Section title="车轮与动力">
      {S('轮胎半径', 'wheelRadius', 15, 80, 0.5, 'mm', 1000)}{S('轮胎摩擦系数', 'mu', 0.1, 1.6, 0.01, '')}{S('电机空载转速', 'motorRpm', 1000, 30000, 100, 'rpm')}{S('电机堵转扭矩', 'motorTorque', 2, 300, 1, 'mN·m', 1000)}{S('减速比', 'gearRatio', 1, 60, 0.5, ': 1')}
      <Pick label="轮速控制" value={car.speedLoop} options={[['closed', '编码器闭环'], ['open', '开环占空比']]} onChange={(x) => app.patchCar(car.id, (c) => { c.speedLoop = x; })} />
    </Section>
    <Section title="误差模型" open={false}>
      {S('电机响应时间', 'motorTau', 0, 150, 1, 'ms', 1000)}{S('电机死区', 'deadzone', 0, 30, 0.5, '%', 100)}{S('左右电机差异', 'mismatch', -20, 20, 0.5, '%', 100)}{S('电池电压', 'batteryV', 3.7, 36, 0.1, 'V')}{S('电池内阻', 'batteryR', 0, 1, 0.01, 'Ω')}{S('滚动阻力', 'crr', 0, 0.1, 0.001, '')}
      {v.type === 'ackermann' && <>{S('最大转向角', 'maxSteer', 10, 50, 1, '°', 180 / Math.PI)}{S('舵机速度', 'steerRate', 60, 900, 10, '°/s', 180 / Math.PI)}</>}
    </Section>
  </>);
}
function SceneTab() {
  const { scene, gfx, setGfx, set, env, setEnv } = useApp();
  return (<>
    <ul className="p-2 border-b border-line">{SCENES.map((s) => <li key={s.id}><button data-scene={s.id} onClick={() => set({ scene: s.id })} className={cx('w-full text-left px-2.5 py-2 rounded-[3px]', scene === s.id ? 'bg-bg3 shadow-[inset_2px_0_0_var(--color-orange)]' : 'hover:bg-bg2')}><span className="block">{s.name}</span><span className="text-faint text-[0.9em]">{s.desc}</span></button></li>)}</ul>
    <Section title="物理环境">
      <Slider label="地面摩擦系数" value={env.groundMu} min={0.1} max={1.3} step={0.01} onChange={(x) => setEnv({ groundMu: x })} />
      <Toggle label="理想模型（无误差）" value={env.ideal} onChange={(x) => setEnv({ ideal: x })} />
      <Slider label="随机种子" value={env.seed} min={1} max={999} step={1} onChange={(x) => setEnv({ seed: Math.round(x) })} tip="相同种子与配置得到完全相同的结果" />
    </Section>
    <Section title="光照与画质">
      <Slider label="环境亮度" value={gfx.light} min={0.15} max={2} step={0.01} onChange={(x) => setGfx({ light: x })} />
      <Slider label="色温" value={gfx.warmth} min={0} max={1} step={0.01} onChange={(x) => setGfx({ warmth: x })} />
      <Slider label="场景复杂度" value={gfx.detail} min={0} max={3} step={1} onChange={(x) => setGfx({ detail: x })} />
      <Pick label="画质" value={gfx.quality} options={[['high', '高'], ['medium', '中'], ['low', '低']]} onChange={(x) => setGfx({ quality: x })} />
      <Toggle label="实时阴影" value={gfx.shadows} onChange={(x) => setGfx({ shadows: x })} />
      <Toggle label="环境遮蔽" value={gfx.ao} onChange={(x) => setGfx({ ao: x })} />
    </Section>
    <Section title="辅助显示">
      <Toggle label="传感器探测位置" value={gfx.showSensors} onChange={(x) => setGfx({ showSensors: x })} />
      <Toggle label="行驶轨迹" value={gfx.showTrail} onChange={(x) => setGfx({ showTrail: x })} />
      <Toggle label="规划路径" value={gfx.showPlan} onChange={(x) => setGfx({ showPlan: x })} />
      <Toggle label="赛道中心线（仅显示）" value={gfx.showCenter} onChange={(x) => setGfx({ showCenter: x })} />
      <Toggle label="帧率" value={gfx.showStats} onChange={(x) => setGfx({ showStats: x })} />
    </Section>
  </>);
}

import { ChevronDown, Info } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { algoById, ALGORITHMS, grayLayout, REQ_CN, trackParams, type GrayFault, type Requirement, type SensorSuite } from '../core';
import { api } from '../lib/api';
import { DEFAULT_VISION, STAGES, useVision } from '../lib/vision';
import { selCar, useApp } from '../store';
import { Btn, cx, Empty, KV, Pick, Section, Slider, Tabs, Toggle } from './kit';

export function RightPanel() {
  const [tab, setTab] = useState<'algo' | 'sensor' | 'vision'>('algo');
  return (
    <aside className="w-[23rem] bg-bg1 border-l border-line flex flex-col min-h-0">
      <Tabs tabs={[['algo', '控制算法'], ['sensor', '传感器'], ['vision', '机器视觉']]} value={tab} onChange={setTab} />
      <div className="flex-1 overflow-y-auto">{tab === 'algo' ? <AlgoTab /> : tab === 'sensor' ? <SensorTab /> : <VisionTab />}</div>
    </aside>
  );
}
export function useSetAlgo() {
  const patch = useApp((s) => s.patchCar);
  const track = useApp((s) => s.track);
  return (id: string, algo: string) => patch(id, (c) => {
    c.algo = algo;
    if (algo !== 'python') c.params = trackParams(algo, track);
    else c.params = { period: c.params.period ?? 0.01 };
    if (algo === 'vision') c.sensors.camera.enabled = true;
  });
}
export const ALGO_OPTS = [...ALGORITHMS.map((a) => [a.id, a.name] as const), ['python', 'Python 自定义代码'] as const];
function AlgoTab() {
  const app = useApp();
  const car = selCar(app);
  const setAlgo = useSetAlgo();
  const [doc, setDoc] = useState(false);
  if (!car) return null;
  const a = algoById(car.algo);
  const s = app.snap?.cars.find((c) => c.id === car.id);
  const set = (k: string, v: number) => app.patchCar(car.id, (c) => { c.params[k] = v; }, 'params');
  const req = a?.requires ?? car.codeCaps ?? [];
  return (<>
    <div className="p-3 border-b border-line flex flex-col gap-2">
      {app.cars.length > 1 && <Pick label="小车" value={car.id} options={app.cars.map((c) => [c.id, c.name] as const)} onChange={(v) => app.set({ sel: v })} />}
      <Pick label="算法" value={car.algo} options={ALGO_OPTS} onChange={(v) => setAlgo(car.id, v)} />
      <div className="flex flex-wrap gap-1 items-center"><span className="text-dim mr-1">数据来源</span>{req.map((r) => <span key={r} className={cx('px-1.5 rounded-[2px] text-[0.9em]', r === 'map' || r === 'pose' ? 'bg-[#4a3413] text-[#f3b565]' : 'bg-[#17324d] text-[#8fc3f0]')}>{REQ_CN[r]}</span>)}</div>
      {a && <button className="text-left text-dim hover:text-txt flex gap-1.5 items-center" onClick={() => setDoc(!doc)} aria-expanded={doc}><Info size={14} />原理与适用条件<ChevronDown size={14} className={cx('transition-transform', doc && 'rotate-180')} /></button>}
      {a && doc && <AlgoDoc id={a.id} />}
    </div>
    <div className="grid grid-cols-3 border-b border-line">
      {[['状态', s?.out.state ?? '—'], ['偏差', s ? s.out.error.toFixed(3) : '—'], ['转向量', s ? `${s.out.u.toFixed(3)}` : '—']].map(([k, v]) => <div key={k} className="px-3 py-2 border-r border-line last:border-0"><div className="text-faint text-[0.88em]">{k}</div><div className="num truncate" title={v}>{v}</div></div>)}
    </div>
    {a ? (
      <Section title="参数（运行中可调）" right={<Btn kind="ghost" onClick={() => { app.patchCar(car.id, (c) => { c.params = trackParams(car.algo, app.track); }); }}>恢复默认</Btn>}>
        {a.params.map((p) => p.options
          ? <Pick key={p.key} label={p.label} value={String(car.params[p.key] ?? p.def)} options={p.options.map((o, i) => [String(i), o] as const)} onChange={(v) => set(p.key, +v)} />
          : <Slider key={p.key} label={p.label} value={car.params[p.key] ?? p.def} min={p.min} max={p.max} step={p.step} unit={p.unit} tip={p.tip} onChange={(v) => set(p.key, v)} />)}
        <Presets algo={car.algo} params={car.params} apply={(q) => app.patchCar(car.id, (c) => { Object.assign(c.params, q); }, 'params')} />
      </Section>
    ) : <div className="p-3 flex flex-col gap-2"><p className="text-dim leading-relaxed">该小车由 Python 代码控制。</p><Btn onClick={() => app.set({ ws: 'code' })}>打开代码编辑器</Btn></div>}
  </>);
}
interface Preset { id: number; name: string; algo: string; params: Record<string, number>; note: string; created: string }
function Presets({ algo, params, apply }: { algo: string; params: Record<string, number>; apply: (p: Record<string, number>) => void }) {
  const notify = useApp((s) => s.notify);
  const backend = useApp((s) => s.backend);
  const [list, setList] = useState<Preset[]>([]);
  const [name, setName] = useState('');
  const load = () => api<Preset[]>('/presets').then((r) => setList(r.filter((q) => q.algo === algo))).catch(() => {});
  useEffect(() => { if (backend) void load(); }, [algo, backend]);
  const bad = (e: Error) => notify(e.message, 'bad');
  return (
    <div className="border-t border-line pt-2 mt-1 flex flex-col gap-1.5">
      <div className="flex gap-1.5"><input className="flex-1 min-w-0 bg-bg0 border border-line rounded-[3px] px-2" placeholder="方案名称" value={name} onChange={(e) => setName(e.target.value)} aria-label="方案名称" /><Btn onClick={() => api('/presets', { name: name.trim() || `方案 ${list.length + 1}`, algo, params }).then(() => { setName(''); notify('参数方案已保存'); return load(); }).catch(bad)}>保存参数</Btn></div>
      {list.map((q) => <div key={q.id} className="flex items-center gap-1"><button className="flex-1 text-left truncate hover:text-white" title={q.note || q.created} onClick={() => { apply(q.params); notify(`已载入“${q.name}”`); }}>{q.name}<span className="text-faint ml-2">{q.created.slice(5, 16)}</span></button><Btn kind="ghost" className="!py-0.5" onClick={() => api(`/presets/${q.id}`, undefined, 'DELETE').then(load).catch(bad)}>删除</Btn></div>)}
    </div>
  );
}
export function AlgoDoc({ id }: { id: string }) {
  const a = algoById(id)!;
  return (
    <div className="bg-bg0 rounded-[3px] p-3 leading-relaxed flex flex-col gap-2 appear">
      <p>{a.summary}</p>
      <div className="font-mono text-[#9fd0f7] text-[0.95em]">{a.formula.map((f) => <div key={f}>{f}</div>)}</div>
      <p><b className="text-ok font-normal">优点　</b>{a.pros}</p><p><b className="text-warn font-normal">局限　</b>{a.cons}</p><p><b className="text-blue font-normal">条件　</b>{a.condition}</p>
    </div>
  );
}

const FAULTS: [GrayFault, string][] = [['ok', '正常'], ['stuckHigh', '常亮'], ['stuckLow', '常灭'], ['weak', '衰减'], ['noisy', '强噪声']];
function SensorTab() {
  const app = useApp();
  const car = selCar(app);
  const [pick, setPick] = useState<number | null>(null);
  if (!car) return null;
  const s = app.snap?.cars.find((c) => c.id === car.id);
  const sn = car.sensors;
  const live = (f: (q: SensorSuite) => void) => app.patchCar(car.id, (c) => f(c.sensors), 'sensors');
  const hard = (f: (q: SensorSuite) => void) => app.patchCar(car.id, (c) => f(c.sensors));
  const g = sn.gray;
  const pos = grayLayout(g);
  return (<>
    <Section title="灰度传感器阵列" right={<Toggle label="" value={g.enabled} onChange={(v) => hard((q) => { q.gray.enabled = v; })} />}>
      {/* 左侧为车体左侧 */}
      <div className="flex items-end gap-[3px] h-24 bg-bg0 rounded-[3px] p-2">
        {(s?.gray ?? new Array(g.count).fill(1)).map((v, i) => (
          <button key={i} onClick={() => setPick(pick === i ? null : i)} title={`第 ${i + 1} 路：${v.toFixed(3)}`} aria-label={`第 ${i + 1} 路探头`} className={cx('flex-1 h-full flex flex-col justify-end min-w-0 rounded-[2px]', pick === i && 'outline outline-1 outline-orange')}>
            <span className="relative flex-1 bg-bg2 rounded-[2px] overflow-hidden"><span className={cx('absolute inset-x-0 bottom-0', v < g.threshold ? 'bg-orange' : 'bg-blue')} style={{ height: `${v * 100}%` }} /><span className="absolute inset-x-0 border-t border-dashed border-white/60" style={{ bottom: `${g.threshold * 100}%` }} /></span>
            {g.count <= 8 && <span className="num text-[0.78em] text-dim text-center pt-0.5">{v.toFixed(2)}</span>}
          </button>
        ))}
      </div>
      <div className="flex justify-between text-faint text-[0.88em]"><span>左</span><span className="font-mono tracking-widest text-txt">{(s?.digital ?? []).join('')}</span><span>右</span></div>
      {pick !== null && pick < g.count && <div className="bg-bg0 rounded-[3px] p-2 flex flex-col gap-1.5 appear"><KV k={`第 ${pick + 1} 路安装位置`} v={`前 ${(pos[pick][0] * 1000).toFixed(0)}，左 ${(pos[pick][1] * 1000).toFixed(1)} mm`} /><Pick label="故障模拟" value={g.faults[pick] ?? 'ok'} options={FAULTS} onChange={(v) => live((q) => { q.gray.faults[pick] = v; })} /></div>}
      <Pick label="路数" value={String(g.count)} options={['3', '5', '6', '7', '8', '10', '12', '16', '24'].map((n) => [n, `${n} 路`] as const)} onChange={(v) => hard((q) => { q.gray.count = +v; q.gray.faults = {}; const span = Math.max(0.05, Math.min(0.1, (g.count - 1) * g.pitch)); q.gray.pitch = Math.round((span / (+v - 1)) * 1e4) / 1e4; })} />
      <Slider label="探头间距" value={g.pitch} k={1000} min={4} max={30} step={0.5} unit="mm" onChange={(v) => hard((q) => { q.gray.pitch = v; })} />
      <Slider label="前向安装位置" value={g.forward} k={1000} min={0} max={300} step={1} unit="mm" onChange={(v) => live((q) => { q.gray.forward = v; })} />
      <Slider label="安装高度" value={g.height} k={1000} min={2} max={40} step={1} unit="mm" onChange={(v) => live((q) => { q.gray.height = v; })} />
      <Slider label="安装偏角" value={g.angle} k={180 / Math.PI} min={-30} max={30} step={1} unit="°" onChange={(v) => live((q) => { q.gray.angle = v; })} />
      <Slider label="数字量阈值" value={g.threshold} min={0.05} max={0.95} step={0.01} onChange={(v) => live((q) => { q.gray.threshold = v; })} />
      <Slider label="噪声" value={g.noise} min={0} max={0.3} step={0.005} onChange={(v) => live((q) => { q.gray.noise = v; })} />
      <Slider label="环境光干扰" value={g.ambient} min={0} max={0.5} step={0.01} onChange={(v) => live((q) => { q.gray.ambient = v; })} />
      <Slider label="采样周期" value={g.period} k={1000} min={1} max={50} step={1} unit="ms" onChange={(v) => live((q) => { q.gray.period = v; })} />
    </Section>
    <Section title="编码器" right={<Toggle label="" value={sn.encoder.enabled} onChange={(v) => hard((q) => { q.encoder.enabled = v; })} />}>
      <KV k="脉冲计数" v={s?.enc.counts.join(' / ') ?? '—'} /><KV k="轮速" v={`${s?.enc.speeds.map((x) => x.toFixed(2)).join(' / ') ?? '—'} m/s`} />
      <KV k="行驶距离" v={`${s ? ((s.enc.counts.reduce((a, b) => a + b, 0) / s.enc.counts.length / sn.encoder.cpr) * 2 * Math.PI * car.vehicle.wheelRadius).toFixed(2) : '—'} m`} />
      <Slider label="每转脉冲数" value={sn.encoder.cpr} min={12} max={8000} step={1} onChange={(v) => hard((q) => { q.encoder.cpr = Math.round(v); })} tip="分辨率越低，速度量化误差越大" />
    </Section>
    <Section title="超声波" right={<Toggle label="" value={sn.sonar.enabled} onChange={(v) => hard((q) => { q.sonar.enabled = v; })} />}>
      <div className="grid grid-cols-3 gap-2">{['前', '左', '右'].map((l, i) => <div key={l} className="bg-bg0 rounded-[3px] px-2 py-1"><span className="text-faint">{l}</span><div className="num">{s ? (s.sonar[i] >= sn.sonar.maxRange * 0.99 ? '无回波' : `${(s.sonar[i] * 100).toFixed(1)} cm`) : '—'}</div></div>)}</div>
      <Slider label="探测半角" value={sn.sonar.halfAngle} k={180 / Math.PI} min={2} max={30} step={0.5} unit="°" onChange={(v) => hard((q) => { q.sonar.halfAngle = v; })} />
      <Slider label="最大量程" value={sn.sonar.maxRange} min={0.3} max={4} step={0.1} unit="m" onChange={(v) => live((q) => { q.sonar.maxRange = v; })} />
      <Slider label="测距噪声" value={sn.sonar.noise} k={1000} min={0} max={50} step={1} unit="mm" onChange={(v) => live((q) => { q.sonar.noise = v; })} />
    </Section>
    <Section title="IMU" right={<Toggle label="" value={sn.imu.enabled} onChange={(v) => hard((q) => { q.imu.enabled = v; })} />}>
      <KV k="加速度 x / y / z" v={s ? `${s.imu.ax.toFixed(2)} / ${s.imu.ay.toFixed(2)} / ${s.imu.az.toFixed(2)} m/s²` : '—'} /><KV k="角速度 z" v={s ? `${s.imu.gz.toFixed(3)} rad/s` : '—'} />
      <KV k="航向（积分）" v={s ? `${((s.imu.yaw * 180) / Math.PI).toFixed(1)}°` : '—'} /><KV k="横滚 / 俯仰" v={s ? `${((s.imu.roll * 180) / Math.PI).toFixed(2)}° / ${((s.imu.pitch * 180) / Math.PI).toFixed(2)}°` : '—'} />
      <Slider label="陀螺噪声" value={sn.imu.gyroNoise} min={0} max={0.3} step={0.001} unit="rad/s" onChange={(v) => live((q) => { q.imu.gyroNoise = v; })} />
      <Slider label="陀螺零偏" value={sn.imu.gyroBias} min={0} max={0.2} step={0.001} unit="rad/s" onChange={(v) => hard((q) => { q.imu.gyroBias = v; })} />
      <Slider label="加速度噪声" value={sn.imu.accNoise} min={0} max={1} step={0.01} unit="m/s²" onChange={(v) => live((q) => { q.imu.accNoise = v; })} />
    </Section>
    <Section title="电源与执行" open={false}><KV k="电池电压" v={s ? `${s.batt.toFixed(2)} V` : '—'} /><KV k="电流" v={s ? `${s.current.toFixed(2)} A` : '—'} /><KV k="最大滑移速度" v={s ? `${s.slip.toFixed(3)} m/s` : '—'} tone={s && s.slip > 0.15 ? 'warn' : undefined} /></Section>
  </>);
}

export function CamView({ id, className }: { id: string; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let on = true;
    const f = async () => {
      const { previewer } = await import('../scene/capture');
      if (!on) return;
      const im = previewer?.(id);
      const c = ref.current;
      if (im && c) { c.width = im.w; c.height = im.h; c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(im.rgba.buffer as ArrayBuffer), im.w, im.h), 0, 0); }
    };
    const t = setInterval(f, 120);
    void f();
    return () => { on = false; clearInterval(t); };
  }, [id]);
  return <canvas ref={ref} className={cx('w-full bg-black rounded-[2px]', className)} aria-label="车载摄像头画面" />;
}
function VisionTab() {
  const app = useApp();
  const car = selCar(app);
  const { params: p, set, stages, last, status } = useVision();
  if (!car) return null;
  const c = car.sensors.camera;
  const live = (f: (q: SensorSuite['camera']) => void) => app.patchCar(car.id, (k) => f(k.sensors.camera), 'sensors');
  const hard = (f: (q: SensorSuite['camera']) => void) => app.patchCar(car.id, (k) => f(k.sensors.camera));
  const active = car.algo === 'vision' || (car.algo === 'python' && car.codeCaps?.includes('camera' as Requirement));
  return (<>
    <div className="p-3 border-b border-line">
      {active && Object.keys(stages).length ? (
        <div className="grid grid-cols-2 gap-1.5">{STAGES.map(([k, l]) => <figure key={k}><img src={stages[k]} alt={l} className="w-full aspect-[4/3] object-contain bg-black rounded-[2px]" /><figcaption className="text-faint text-[0.88em] pt-0.5">{l}</figcaption></figure>)}</div>
      ) : (<><CamView id={car.id} /><p className="text-dim leading-relaxed pt-2">{status === 'down' ? '视觉服务未连接，请先启动后端。' : active ? '开始运行后显示 OpenCV 各处理步骤。' : '这是车载摄像头的实时画面。选择“摄像头视觉寻迹”后显示 OpenCV 处理流程。'}</p>{!active && <Btn className="mt-2 w-full" onClick={() => app.patchCar(car.id, (k) => { k.algo = 'vision'; k.params = trackParams('vision', app.track); k.sensors.camera.enabled = true; })}>使用视觉寻迹</Btn>}</>)}
      {active && last && <div className="grid grid-cols-2 gap-x-4 mt-2"><KV k="横向偏差" v={last.error.toFixed(3)} /><KV k="方向角" v={`${((last.heading * 180) / Math.PI).toFixed(1)}°`} /><KV k="曲率" v={`${last.curvature.toFixed(2)} /m`} /><KV k="置信度" v={last.confidence.toFixed(2)} tone={last.confidence < 0.4 ? 'warn' : undefined} /><KV k="识别" v={last.junction} /><KV k="处理耗时" v={`${last.ms.toFixed(1)} ms`} /></div>}
    </div>
    <Section title="图像处理" right={<Btn kind="ghost" onClick={() => set(DEFAULT_VISION)}>恢复默认</Btn>}>
      <Slider label="高斯核尺寸" value={p.blur} min={1} max={21} step={2} unit="px" onChange={(v) => set({ blur: v })} />
      <Pick label="二值化" value={p.method} options={[['fixed', '固定阈值'], ['otsu', 'Otsu 自动阈值'], ['adaptive', '自适应阈值']]} onChange={(v) => set({ method: v })} />
      {p.method === 'fixed' && <Slider label="阈值" value={p.threshold} min={1} max={254} step={1} onChange={(v) => set({ threshold: v })} />}
      {p.method === 'adaptive' && <><Slider label="邻域尺寸" value={p.adaptBlock} min={3} max={151} step={2} unit="px" onChange={(v) => set({ adaptBlock: v })} /><Slider label="常数 C" value={p.adaptC} min={-20} max={40} step={1} onChange={(v) => set({ adaptC: v })} /></>}
      <Pick label="线色" value={p.invertLine ? '1' : '0'} options={[['0', '深色线'], ['1', '浅色线']]} onChange={(v) => set({ invertLine: v === '1' })} />
      <Slider label="Canny 低阈值" value={p.canny1} min={1} max={300} step={1} onChange={(v) => set({ canny1: v })} /><Slider label="Canny 高阈值" value={p.canny2} min={1} max={500} step={1} onChange={(v) => set({ canny2: v })} />
      <Slider label="前瞻位置" value={p.lookahead} min={0} max={1} step={0.01} onChange={(v) => set({ lookahead: v })} tip="0 为图像近端，1 为远端" />
      <Slider label="最小连通面积" value={p.minArea} min={0} max={1000} step={10} unit="px" onChange={(v) => set({ minArea: v })} />
      <Pick label="岔路选择" value={p.forkSide} options={[['straight', '直行优先'], ['left', '走左侧'], ['right', '走右侧']]} onChange={(v) => set({ forkSide: v })} />
    </Section>
    <Section title="摄像头安装">
      <Pick label="分辨率" value={`${c.width}x${c.height}`} options={['160x120', '320x240', '640x480'].map((r) => [r, r.replace('x', ' × ')] as const)} onChange={(v) => hard((q) => { [q.width, q.height] = v.split('x').map(Number); })} />
      <Slider label="帧率" value={c.fps} min={5} max={100} step={1} unit="fps" onChange={(v) => live((q) => { q.fps = v; })} />
      <Slider label="垂直视场角" value={c.fov} min={30} max={110} step={1} unit="°" onChange={(v) => live((q) => { q.fov = v; })} />
      <Slider label="安装高度" value={c.mountHeight} k={1000} min={60} max={350} step={1} unit="mm" onChange={(v) => live((q) => { q.mountHeight = v; })} />
      <Slider label="俯仰角" value={c.pitch} min={5} max={85} step={1} unit="°" onChange={(v) => live((q) => { q.pitch = v; })} />
      <Slider label="图像噪声" value={c.noise} min={0} max={0.3} step={0.005} onChange={(v) => live((q) => { q.noise = v; })} />
      <Slider label="曝光" value={c.exposure} min={0.2} max={2.5} step={0.01} onChange={(v) => live((q) => { q.exposure = v; })} />
      <Slider label="曝光波动" value={c.exposureDrift} min={0} max={0.6} step={0.01} onChange={(v) => live((q) => { q.exposureDrift = v; })} />
    </Section>
  </>);
}
void Empty;

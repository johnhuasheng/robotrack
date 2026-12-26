import { Camera, Circle, Eye, Film, Grid2x2, Maximize2, Move3d, PanelBottom, PanelLeft, PanelRight, Pause, Play, RotateCcw, SquareSplitHorizontal, StepForward, Video } from 'lucide-react';
import { useEffect, useState } from 'react';
import { sim } from '../sim/client';
import { useApp, type ViewMode } from '../store';
import { Btn, cx } from './kit';
import { startRecording, stopRecording } from '../lib/recorder';

const VIEWS: [ViewMode, string, typeof Eye][] = [['free', '自由观察', Move3d], ['top', '俯视', Grid2x2], ['chase', '跟随', Video], ['fpv', '车载摄像头', Camera], ['wheel', '车轮特写', Circle], ['cine', '电影运镜', Film], ['split', '多车分屏', SquareSplitHorizontal]];
export const SPEEDS = [0.1, 0.25, 0.5, 1, 2, 4, 8, 16];

export function TopBar() {
  const { playing, speed, view, panels, zen, snap, race, set, play, pause, reload, setSpeed, backend, replaying } = useApp();
  const [rec, setRec] = useState(false);
  const [recBusy, setRecBusy] = useState(false);
  const clk = snap?.clock ?? 0;
  return (
    <header className="h-12 flex items-center gap-3 px-3 bg-bg1 border-b border-line shrink-0 select-none">
      <div className="flex items-center gap-2 pr-3 border-r border-line h-full">
        <img src="/favicon.svg" alt="" className="w-7 h-7" />
        <div className="leading-tight whitespace-nowrap max-[1150px]:hidden"><div className="font-bold tracking-wide">RoboTrack</div><div className="text-[0.77rem] text-faint">智能小车竞赛仿真实验室</div></div>
      </div>
      <div className="flex items-center gap-1.5">
        {playing ? <Btn onClick={pause} className="w-20"><Pause size={15} />暂停</Btn> : <Btn kind="accent" onClick={play} className="w-20" data-testid="play"><Play size={15} />{clk > 0 && !snap?.done ? '继续' : '开始'}</Btn>}
        <Btn onClick={reload} title="重置到起点" data-testid="reset"><RotateCcw size={15} />重置</Btn>
        <Btn kind="ghost" onClick={() => sim.send({ type: 'stepFrame' })} disabled={playing || replaying} title="单步推进 20 毫秒" aria-label="单步"><StepForward size={16} /></Btn>
        <select className="!w-20 num" value={speed} onChange={(e) => setSpeed(+e.target.value)} aria-label="仿真倍速" title="仿真倍速">{SPEEDS.map((s) => <option key={s} value={s}>{s}×</option>)}</select>
      </div>
      <div className="num text-[1.7rem] leading-none w-32 text-right" data-testid="clock">{replaying ? <ReplayTime /> : clk < 0 ? <span className="text-orange">{clk.toFixed(1)}</span> : clk.toFixed(2)}<span className="text-faint text-sm ml-1">s</span></div>
      <div className="text-faint num w-24 text-[0.85rem] leading-tight">{playing ? <>实际 {(snap?.rate ?? 0).toFixed(1)}×</> : replaying ? '回放' : snap?.done ? <span className="text-ok">运行结束</span> : '就绪'}<br />{race.laps} 圈</div>
      <div className="flex-1" />
      <div className="flex items-center gap-0.5 bg-bg0 rounded-[3px] p-0.5 border border-line">
        {VIEWS.map(([v, l, I]) => <button key={v} title={l} aria-label={`视角：${l}`} aria-pressed={view === v} onClick={() => set({ view: v })} className={cx('px-2 py-1.5 rounded-[2px] flex items-center gap-1.5 whitespace-nowrap', view === v ? 'bg-blue text-white' : 'text-dim hover:text-txt')}><I size={15} />{view === v && <span>{l}</span>}</button>)}
      </div>
      <Btn kind="ghost" className={cx(rec && '!text-bad')} title={recBusy ? '正在处理录像' : rec ? '停止并保存录像' : '录制画面'} aria-label="录像" disabled={recBusy} onClick={async () => { setRecBusy(true); try { if (rec) { await stopRecording(); setRec(false); } else setRec(await startRecording()); } finally { setRecBusy(false); } }}><Circle size={15} fill={rec ? 'currentColor' : 'none'} />{rec ? '停止' : '录像'}</Btn>
      <div className="flex">
        {([['left', PanelLeft, '左侧面板'], ['bottom', PanelBottom, '底部面板'], ['right', PanelRight, '右侧面板']] as const).map(([k, I, l]) => <button key={k} title={l} aria-label={l} aria-pressed={panels[k]} onClick={() => set({ panels: { ...panels, [k]: !panels[k] } })} className={cx('p-1.5', panels[k] ? 'text-txt' : 'text-faint')}><I size={17} /></button>)}
        <button title="全屏比赛模式（Esc 退出）" aria-label="全屏比赛模式" onClick={() => { set({ zen: !zen }); if (!zen) document.documentElement.requestFullscreen?.().catch(() => {}); }} className="p-1.5 text-dim hover:text-txt"><Maximize2 size={17} /></button>
      </div>
      <span title={backend ? '后端服务已连接：视觉、Python 与报告可用' : '后端未连接：基础仿真可用，视觉、Python 与报告不可用'} className={cx('flex items-center gap-1.5 text-[0.85rem] whitespace-nowrap', backend ? 'text-dim' : 'text-warn')}><i className={cx('w-2 h-2 rounded-full', backend ? 'bg-ok' : 'bg-warn')} />{backend ? '服务正常' : '服务离线'}</span>
    </header>
  );
}
function ReplayTime() {
  const [t, set] = useState(0);
  useEffect(() => { const i = setInterval(() => set(sim.replay?.t ?? 0), 60); return () => clearInterval(i); }, []);
  return <>{t.toFixed(2)}</>;
}

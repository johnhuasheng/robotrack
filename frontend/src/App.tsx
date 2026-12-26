import { Bot, Code2, FileText, Flag, Route, SlidersHorizontal, X } from 'lucide-react';
import { lazy, Suspense, useEffect } from 'react';
import { api } from './lib/api';
import { useVision } from './lib/vision';
import { Viewport } from './scene/Viewport';
import { useApp, type Workspace } from './store';
import { BottomPanel } from './ui/BottomPanel';
import { Hud } from './ui/Hud';
import { cx } from './ui/kit';
import { LeftPanel } from './ui/LeftPanel';
import { RightPanel } from './ui/RightPanel';
import { TopBar } from './ui/TopBar';

const TrackEditor = lazy(() => import('./ui/TrackEditor'));
const CodeLab = lazy(() => import('./ui/CodeLab'));
const TuneLab = lazy(() => import('./ui/TuneLab'));
const RaceLab = lazy(() => import('./ui/RaceLab'));
const ReportLab = lazy(() => import('./ui/ReportLab'));

const NAV: [Workspace, string, typeof Bot][] = [['sim', '仿真', Bot], ['track', '赛道编辑', Route], ['code', '算法代码', Code2], ['tune', '自动调参', SlidersHorizontal], ['race', '竞赛', Flag], ['report', '实验报告', FileText]];

export function App() {
  const { ws, zen, panels, set, toast, reload } = useApp();
  useEffect(() => {
    reload();
    const ping = () => api('/health').then(() => set({ backend: true })).catch(() => set({ backend: false }));
    void ping();
    const t = setInterval(ping, 5000);
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest('input,textarea,select,button,.monaco-editor')) return;
      const s = useApp.getState();
      if (e.code === 'Space') { e.preventDefault(); if (s.playing) s.pause(); else s.play(); }
      if (e.code === 'KeyR' && !e.ctrlKey) s.reload();
      if (e.code === 'Escape') s.set({ zen: false });
    };
    const fs = () => { if (!document.fullscreenElement) useApp.setState({ zen: false }); };
    window.addEventListener('keydown', key);
    document.addEventListener('fullscreenchange', fs);
    return () => { clearInterval(t); window.removeEventListener('keydown', key); document.removeEventListener('fullscreenchange', fs); };
  }, []);
  // 线色与岔路规则属于赛前公布的信息，切换赛道时同步给视觉处理
  const rule = useApp((s) => `${s.track.id}|${s.track.invert}|${s.track.forkHint}|${s.track.parking.length}`);
  useEffect(() => { const t = useApp.getState().track; useVision.getState().set({ invertLine: t.invert, forkSide: t.forkHint, stopBar: t.parking.length > 0 }); }, [rule]);
  const full = ws === 'tune' || ws === 'report';
  const load = <div className="p-6 text-dim">正在载入</div>;
  return (
    <div className="h-full flex flex-col">
      {!zen && <TopBar />}
      <div className="flex-1 flex min-h-0">
        {!zen && (
          <nav className="w-[5.2rem] bg-bg1 border-r border-line flex flex-col py-1 shrink-0" aria-label="工作区">
            {NAV.map(([k, l, I]) => <button key={k} data-ws={k} aria-current={ws === k} onClick={() => set({ ws: k })} className={cx('flex flex-col items-center gap-1 py-2.5 text-[0.85rem] whitespace-nowrap transition-colors', ws === k ? 'text-txt bg-bg3 shadow-[inset_2px_0_0_var(--color-orange)]' : 'text-dim hover:text-txt')}><I size={19} strokeWidth={1.6} />{l}</button>)}
          </nav>
        )}
        {!zen && ws === 'sim' && panels.left && <LeftPanel />}
        {!zen && <Suspense fallback={load}>{ws === 'race' && panels.left && <RaceLab />}{ws === 'code' && <CodeLab />}{ws === 'track' && <TrackEditor />}</Suspense>}
        <main className={cx('flex-1 flex flex-col min-w-0', full && !zen && 'hidden')}>
          <div id="viewport" className="relative flex-1 min-h-0 bg-black"><Viewport /><Hud /></div>
          {!zen && panels.bottom && (ws === 'sim' || ws === 'race') && <BottomPanel />}
        </main>
        {!zen && ws === 'sim' && panels.right && <RightPanel />}
        {!zen && full && <Suspense fallback={load}>{ws === 'tune' ? <TuneLab /> : <ReportLab />}</Suspense>}
      </div>
      {zen && <button onClick={() => { set({ zen: false }); if (document.fullscreenElement) void document.exitFullscreen(); }} aria-label="退出全屏" className="fixed top-3 right-3 p-2 bg-black/50 rounded-[3px] text-dim hover:text-white z-50"><X size={18} /></button>}
      {toast && <div role="status" className={cx('appear fixed bottom-6 left-1/2 -translate-x-1/2 px-4 py-2.5 rounded-[3px] bg-bg3 border-l-2 z-50 shadow-lg', toast.kind === 'ok' ? 'border-ok' : 'border-bad')}>{toast.text}</div>}
    </div>
  );
}

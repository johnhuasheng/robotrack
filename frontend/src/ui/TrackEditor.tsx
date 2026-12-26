import { CircleDot, Eraser, FlagTriangleRight, FlipHorizontal2, FlipVertical2, MousePointer2, Pencil, PenTool, Redo2, RotateCw, Scissors, Undo2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { clone, compileTrack, makeCar, makeSim, pointAt, project, randomTrack, resolveHandles, runHeadless, samplePath, trackStats, trackToSvg, validateTrack, type Track, type TrackPath, type Vec2 } from '../core';
import { api, download, pickFile } from '../lib/api';
import { appendElement, ELEMENTS, freehand, insertPoint, MIRROR_X, MIRROR_Y, newTrack, reversePath, rotM, smooth, toggleGap, uid, xformPath, xformTrack, type Element } from '../lib/trackOps';
import { useApp } from '../store';
import { Btn, cx, KV, Pick, Section, Slider, Toggle } from './kit';
import { pathD } from './TrackThumb';

type Tool = 'select' | 'pen' | 'free' | 'insert' | 'gap' | 'start' | 'erase' | 'box' | 'cone' | 'cylinder' | 'wall' | 'zebra' | 'stopbar' | 'parking';
type Sel = { k: 'path'; i: number; pt?: number } | { k: 'obstacles' | 'marks' | 'parking'; id: string } | null;
const TOOLS: [Tool, string, typeof Pencil][] = [['select', '选择与拖动', MousePointer2], ['pen', '钢笔：逐点绘制', PenTool], ['free', '手绘：按住拖动', Pencil], ['insert', '在线上加控制点', CircleDot], ['gap', '断线：点击线条切换', Scissors], ['start', '设置起点', FlagTriangleRight], ['erase', '删除', Eraser]];
const STAMPS: [Tool, string][] = [['box', '纸箱'], ['cone', '锥桶'], ['cylinder', '圆柱'], ['wall', '路障'], ['zebra', '斑马线'], ['stopbar', '停止带'], ['parking', '停车位']];

export default function TrackEditor() {
  const app = useApp();
  const [doc, setDocRaw] = useState<Track>(() => clone(app.track));
  const hist = useRef<{ past: Track[]; next: Track[] }>({ past: [], next: [] });
  const [tool, setTool] = useState<Tool>('select');
  const [sel, setSel] = useState<Sel>({ k: 'path', i: 0 });
  const [snap, setSnap] = useState(true);
  const [size, setSize] = useState(0.4);
  const [view, setView] = useState({ x: 0, y: 0, z: 1 });
  const [stroke, setStroke] = useState<Vec2[] | null>(null);
  const [cur, setCur] = useState<Vec2 | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ kind: string; start: Vec2; base: Track; i?: number; pt?: number; h?: 'in' | 'out'; id?: string; moved: boolean; px?: Vec2; v0?: typeof view } | null>(null);

  const commit = useCallback((t: Track, from?: Track) => {
    hist.current.past.push(from ?? doc);
    if (hist.current.past.length > 200) hist.current.past.shift();
    hist.current.next = [];
    setDocRaw(t);
  }, [doc]);
  const undo = () => { const p = hist.current.past.pop(); if (p) { hist.current.next.push(doc); setDocRaw(p); } };
  const redo = () => { const p = hist.current.next.pop(); if (p) { hist.current.past.push(doc); setDocRaw(p); } };
  const edit = (f: (t: Track) => void) => { const t = clone(doc); f(t); commit(t); };

  // 三维实时预览：编辑停顿 250 ms 后同步到仿真
  useEffect(() => {
    const id = setTimeout(() => {
      if (!doc.paths.some((p) => p.points.length > 1)) return;
      try {
        compileTrack(doc, 0.02);
        const t = clone(doc);
        const m = t.paths.findIndex((p) => p.role === 'main');
        if (m < 0) t.paths[0].role = 'main';
        if (JSON.stringify(t) !== JSON.stringify(useApp.getState().track)) app.setTrack(t);
      } catch { /* 编辑中的不完整赛道 */ }
    }, 250);
    return () => clearTimeout(id);
  }, [doc]);
  useEffect(() => { const v = useApp.getState().view; useApp.setState({ view: 'free' }); return () => useApp.setState({ view: v }); }, []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input,select,textarea')) return;
      if (e.ctrlKey && e.code === 'KeyZ') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      if (e.ctrlKey && e.code === 'KeyY') { e.preventDefault(); redo(); }
      if (e.ctrlKey && e.code === 'KeyD') { e.preventDefault(); dup(); }
      if (e.code === 'Delete' || e.code === 'Backspace') { e.preventDefault(); removeSel(); }
      if (e.code === 'Escape') { setTool('select'); }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  const { w, h } = doc.board;
  const vb = { w: (w + 0.8) / view.z, h: (h + 0.8) / view.z };
  const toW = (e: { clientX: number; clientY: number }): Vec2 => {
    const m = svg.current!.getScreenCTM()!.inverse();
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m);
    return [p.x, -p.y];
  };
  const sn = (p: Vec2): Vec2 => (snap ? [Math.round(p[0] / 0.05) * 0.05, Math.round(p[1] / 0.05) * 0.05] : p);
  const path = sel?.k === 'path' ? doc.paths[sel.i] : undefined;
  const mainI = Math.max(0, doc.paths.findIndex((p) => p.role === 'main'));
  const nearestPath = (p: Vec2) => { let b = { i: -1, d: 0.1 }; doc.paths.forEach((q, i) => { if (q.points.length < 2) return; const d = Math.abs(project(samplePath(q, 0.02), p[0], p[1]).d); if (d < b.d) b = { i, d }; }); return b.i; };

  const removeSel = () => {
    if (!sel) return;
    if (sel.k === 'path') {
      if (sel.pt !== undefined && doc.paths[sel.i].points.length > 2) { edit((t) => { t.paths[sel.i].points.splice(sel.pt!, 1); }); setSel({ k: 'path', i: sel.i }); }
      else { edit((t) => { t.paths.splice(sel.i, 1); if (t.paths.length && !t.paths.some((p) => p.role === 'main')) t.paths[0].role = 'main'; }); setSel(null); }
    } else { edit((t) => { (t[sel.k] as { id: string }[]) = (t[sel.k] as { id: string }[]).filter((o) => o.id !== sel.id) as never; }); setSel(null); }
  };
  const dup = () => {
    if (!sel) return;
    if (sel.k === 'path') { const p = clone(doc.paths[sel.i]); p.id = uid(); p.role = 'branch'; p.points.forEach((q) => { q.x += 0.2; q.y -= 0.2; }); edit((t) => { t.paths.push(p); }); setSel({ k: 'path', i: doc.paths.length }); }
    else { const o = clone((doc[sel.k] as { id: string; x: number; y: number }[]).find((q) => q.id === sel.id)!); o.id = uid(); o.x += 0.2; o.y -= 0.2; edit((t) => { (t[sel.k] as unknown[]).push(o); }); setSel({ k: sel.k, id: o.id }); }
  };
  const xf = (m: [number, number, number, number], deg = 0) => {
    if (path && sel?.k === 'path') { const pl = samplePath(path, 0.03); let cx0 = 0, cy0 = 0; for (let i = 0; i < pl.n; i++) { cx0 += pl.x[i] / pl.n; cy0 += pl.y[i] / pl.n; } edit((t) => { t.paths[sel.i] = xformPath(path, m, cx0, cy0); }); }
    else if (sel && sel.k !== 'path') edit((t) => { const o = (t[sel.k] as { id: string; heading: number }[]).find((q) => q.id === sel.id)!; o.heading = deg ? o.heading + (deg * Math.PI) / 180 : m === MIRROR_X ? Math.PI - o.heading : -o.heading; });
    else commit(xformTrack(doc, m));
  };
  const addEl = (el: Element) => {
    let i = sel?.k === 'path' ? sel.i : doc.paths.length - 1;
    const base = clone(doc);
    if (i < 0 || !base.paths[i] || base.paths[i].closed) { base.paths.push({ id: uid(), role: base.paths.some((p) => p.role === 'main') ? 'branch' : 'main', closed: false, points: [{ x: -base.board.w / 2 + 0.7, y: -base.board.h / 2 + 0.5, k: 'corner' }] }); i = base.paths.length - 1; }
    const r = appendElement(base.paths[i], el, size);
    base.paths[i] = r.path;
    base.paths.push(...r.branches);
    commit(base);
    setSel({ k: 'path', i });
  };
  const stamp = (t: Tool, p: Vec2) => {
    // 靠近路径时自动对齐方向，标志类贴到线上
    const k = nearestPath(p);
    const q = k >= 0 ? project(samplePath(doc.paths[k]), p[0], p[1]) : null;
    const heading = q?.heading ?? 0;
    const at = q ? pointAt(samplePath(doc.paths[k]), q.s) : null;
    const [x, y] = at && (t === 'zebra' || t === 'stopbar' || t === 'parking') ? [at.x, at.y] : p;
    const id = uid();
    edit((d) => {
      if (t === 'zebra') d.marks.push({ id, type: 'zebra', x, y, heading, w: 0.5, l: 0.2 });
      else if (t === 'stopbar') d.marks.push({ id, type: 'stopbar', x, y, heading, w: 0.16, l: 0.09 });
      else if (t === 'parking') d.parking = [{ id, x, y, heading, w: 0.3, l: 0.4 }];
      else d.obstacles.push({ id, type: t as 'box', x, y, heading: t === 'wall' ? heading + Math.PI / 2 : heading, w: t === 'wall' ? 0.05 : 0.12, l: t === 'wall' ? 0.4 : 0.12, h: t === 'wall' ? 0.15 : 0.2, motion: null });
    });
    setSel({ k: t === 'zebra' || t === 'stopbar' ? 'marks' : t === 'parking' ? 'parking' : 'obstacles', id });
    setTool('select');
  };

  const down = (e: React.PointerEvent) => {
    svg.current!.setPointerCapture(e.pointerId);
    const p = toW(e);
    if (e.button === 1 || e.button === 2) { drag.current = { kind: 'pan', start: p, base: doc, moved: false, px: [e.clientX, e.clientY], v0: view }; return; }
    const d = (e.target as SVGElement).dataset;
    if (tool === 'free') { setStroke([p]); drag.current = { kind: 'free', start: p, base: doc, moved: false }; return; }
    if (tool === 'pen') {
      const q = sn(p);
      const i = sel?.k === 'path' && doc.paths[sel.i] && !doc.paths[sel.i].closed ? sel.i : -1;
      if (i >= 0) {
        const a = doc.paths[i].points[0];
        if (doc.paths[i].points.length > 2 && Math.hypot(a.x - q[0], a.y - q[1]) < 0.12) { edit((t) => { t.paths[i].closed = true; }); setTool('select'); return; }
        edit((t) => { t.paths[i].points.push({ x: q[0], y: q[1], k: e.shiftKey ? 'corner' : 'auto' }); });
      } else { edit((t) => { t.paths.push({ id: uid(), role: t.paths.some((k) => k.role === 'main') ? 'branch' : 'main', closed: false, points: [{ x: q[0], y: q[1], k: 'auto' }] }); }); setSel({ k: 'path', i: doc.paths.length }); }
      return;
    }
    if (tool === 'insert' || tool === 'gap' || tool === 'start') {
      const i = tool === 'start' ? mainI : nearestPath(p);
      if (i < 0 || !doc.paths[i]) return;
      edit((t) => { if (tool === 'insert') t.paths[i] = insertPoint(t.paths[i], ...p); else if (tool === 'gap') t.paths[i] = toggleGap(t.paths[i], ...p); else t.startS = project(samplePath(t.paths[i]), ...p).s; });
      setSel({ k: 'path', i });
      return;
    }
    if (STAMPS.some((s) => s[0] === tool)) { stamp(tool, sn(p)); return; }
    if (d.pt !== undefined) { const s = { k: 'path' as const, i: +d.i!, pt: +d.pt }; setSel(s); if (tool === 'erase') { edit((t) => { if (t.paths[s.i].points.length > 2) t.paths[s.i].points.splice(s.pt, 1); }); return; } drag.current = { kind: d.h ? 'handle' : 'point', start: p, base: doc, i: s.i, pt: s.pt, h: d.h as 'in', moved: false }; return; }
    if (d.id) { const k = d.kind as 'obstacles'; if (tool === 'erase') { edit((t) => { (t[k] as { id: string }[]) = (t[k] as { id: string }[]).filter((o) => o.id !== d.id) as never; }); return; } setSel({ k, id: d.id }); drag.current = { kind: k, id: d.id, start: p, base: doc, moved: false }; return; }
    if (d.path !== undefined) { const i = +d.path; if (tool === 'erase') { edit((t) => { t.paths.splice(i, 1); if (t.paths.length && !t.paths.some((q) => q.role === 'main')) t.paths[0].role = 'main'; }); setSel(null); return; } setSel({ k: 'path', i }); drag.current = { kind: 'path', i, start: p, base: doc, moved: false }; return; }
    setSel(null);
  };
  const move = (e: React.PointerEvent) => {
    const p = toW(e);
    setCur(p);
    const g = drag.current;
    if (!g) return;
    if (g.kind === 'pan') { const r = svg.current!.getScreenCTM()!.a; setView({ ...g.v0!, x: g.v0!.x - (e.clientX - g.px![0]) / r, y: g.v0!.y + (e.clientY - g.px![1]) / r }); return; }
    if (g.kind === 'free') { setStroke((s) => (s && Math.hypot(p[0] - s[s.length - 1][0], p[1] - s[s.length - 1][1]) > 0.02 ? [...s, p] : s)); return; }
    g.moved = true;
    const t = clone(g.base);
    const dx = p[0] - g.start[0];
    const dy = p[1] - g.start[1];
    if (g.kind === 'point') { const q = t.paths[g.i!].points[g.pt!]; [q.x, q.y] = sn([q.x + dx, q.y + dy]); }
    else if (g.kind === 'handle') {
      const P = t.paths[g.i!];
      const hd = resolveHandles(P)[g.pt!];
      const q = P.points[g.pt!];
      q.k = 'bezier';
      const v: Vec2 = [p[0] - q.x, p[1] - q.y];
      const o = g.h === 'in' ? 'out' : 'in';
      const ol = Math.hypot(...hd[o]);
      const vl = Math.hypot(...v) || 1;
      q[g.h!] = v;
      q[o] = e.altKey ? hd[o] : [(-v[0] / vl) * ol, (-v[1] / vl) * ol];
    } else if (g.kind === 'path') { const [sx, sy] = sn([dx, dy]); t.paths[g.i!].points.forEach((q) => { q.x += sx; q.y += sy; }); }
    else { const o = (t[g.kind as 'obstacles'] as { id: string; x: number; y: number }[]).find((q) => q.id === g.id)!; [o.x, o.y] = sn([o.x + dx, o.y + dy]); }
    setDocRaw(t);
  };
  const up = () => {
    const g = drag.current;
    drag.current = null;
    if (!g) return;
    if (g.kind === 'free') { const p = stroke && freehand(stroke); setStroke(null); if (p) { edit((t) => { p.role = t.paths.some((q) => q.role === 'main') ? 'branch' : 'main'; t.paths.push(p); }); setSel({ k: 'path', i: doc.paths.length }); setTool('select'); } return; }
    if (g.moved && g.kind !== 'pan') { hist.current.past.push(g.base); hist.current.next = []; }
  };
  const wheel = (e: React.WheelEvent) => setView((v) => ({ ...v, z: Math.min(12, Math.max(0.5, v.z * (e.deltaY < 0 ? 1.12 : 0.893))) }));

  const st = useMemo(() => trackStats(doc), [doc]);
  const main = doc.paths[mainI];
  const startP = useMemo(() => (main && main.points.length > 1 ? pointAt(samplePath(main), doc.startS) : null), [main, doc.startS]);
  const cps = useMemo(() => { if (!main || main.points.length < 2) return []; const pl = samplePath(main); return Array.from({ length: doc.checkpoints }, (_, i) => pointAt(pl, doc.startS + ((i + 1) * pl.length) / (doc.checkpoints + 1))); }, [main, doc.checkpoints, doc.startS]);
  const err = <T,>(p: Promise<T>) => p.catch((e: Error) => app.notify(e.message, 'bad'));
  const fg = doc.invert ? '#ededed' : '#161819';
  const px = vb.w / 900;
  const obj = sel && sel.k !== 'path' ? (doc[sel.k] as { id: string; heading: number; w: number; l: number; x: number; y: number; motion?: { ax: number; ay: number; period: number } | null }[]).find((o) => o.id === sel.id) : null;
  const setPath = (f: (p: TrackPath) => TrackPath) => sel?.k === 'path' && edit((t) => { t.paths[sel.i] = f(t.paths[sel.i]); });
  const trial = () => { try { const r = runHeadless(makeSim(doc, [makeCar('v', '试跑', 'diff2', doc.obstacles.length ? 'avoid' : 'pid', doc)], { timeLimit: 120 })); const c = r.cars[0]; const m = c.metrics(r.t, r.go); app.notify(m.finished ? `可通行：用时 ${m.time.toFixed(1)} s，脱轨 ${m.offTrack} 次` : `未能跑完：${r.events[r.events.length - 1]?.msg ?? ''}`, m.finished ? 'ok' : 'bad'); } catch (e) { app.notify((e as Error).message, 'bad'); } };

  return (<>
    <aside className="w-[19rem] bg-bg1 border-r border-line overflow-y-auto shrink-0">
      <Section title="赛道文件">
        <input className="bg-bg0 border border-line rounded-[3px] px-2 py-1" value={doc.name} onChange={(e) => setDocRaw({ ...doc, name: e.target.value })} aria-label="赛道名称" />
        <div className="grid grid-cols-2 gap-1.5">
          <Btn onClick={() => { commit(newTrack()); setSel(null); setTool('free'); }}>新建</Btn>
          <Btn kind="primary" onClick={() => err(api('/tracks', { ...doc, id: doc.id.startsWith('my-') ? doc.id : `my-${uid()}`, category: '自定义' }).then(() => app.notify('赛道已保存')))}>保存</Btn>
          <Btn onClick={() => err(pickFile('.json').then((s) => { const t = JSON.parse(s); const e = validateTrack(t); if (e.length) throw new Error(`导入失败：${e[0]}`); commit(t); }))}>导入 JSON</Btn>
          <Btn onClick={() => download(`${doc.name}.json`, JSON.stringify(doc, null, 1), 'application/json')}>导出 JSON</Btn>
          <Btn onClick={() => download(`${doc.name}.svg`, trackToSvg(doc), 'image/svg+xml')} title="按毫米实际尺寸导出，可直接打印">导出 SVG</Btn>
          <Btn onClick={() => { try { const t = randomTrack(Math.floor(Math.random() * 1e6), doc.difficulty); commit({ ...t, id: `my-${uid()}` }); } catch (e) { app.notify((e as Error).message, 'bad'); } }}>随机生成</Btn>
        </div>
        <Btn onClick={trial} disabled={!main || main.points.length < 2}>试跑验证能否通行</Btn>
        <div className="grid grid-cols-2 gap-x-4"><KV k="长度" v={`${st.length.toFixed(2)} m`} /><KV k="最小半径" v={!isFinite(st.minRadius) ? '直线' : st.minRadius < 0.08 ? '直角' : `${st.minRadius.toFixed(2)} m`} tone={st.minRadius < 0.18 && st.minRadius > 0.08 ? 'warn' : undefined} /><KV k="弯道数" v={st.turns} /><KV k="曲率" v={`${st.meanCurvature.toFixed(2)} /m`} /></div>
      </Section>
      <Section title="追加元素">
        <Slider label="尺寸（长度或半径）" value={size} min={0.15} max={1.5} step={0.05} unit="m" onChange={setSize} />
        <div className="grid grid-cols-3 gap-1">{ELEMENTS.map(([k, l]) => <Btn key={k} className="!px-1" data-el={k} onClick={() => addEl(k)}>{l}</Btn>)}</div>
        <p className="text-faint leading-relaxed">元素接在所选开放路径的末端。</p>
      </Section>
      <Section title="放置物体"><div className="grid grid-cols-4 gap-1">{STAMPS.map(([k, l]) => <Btn key={k} kind={tool === k ? 'primary' : 'plain'} className="!px-1" onClick={() => setTool(tool === k ? 'select' : k)}>{l}</Btn>)}</div></Section>
      {path && sel?.k === 'path' && (
        <Section title={`所选路径（${path.role === 'main' ? '主路线' : '岔路'}）`}>
          <div className="grid grid-cols-2 gap-1.5">
            <Btn onClick={() => setPath((p) => ({ ...p, closed: !p.closed }))}>{path.closed ? '断开闭环' : '闭合路径'}</Btn><Btn onClick={() => setPath(smooth)}>曲线平滑</Btn>
            <Btn onClick={() => setPath(reversePath)}>反转方向</Btn><Btn disabled={path.role === 'main'} onClick={() => edit((t) => t.paths.forEach((p, i) => { p.role = i === sel.i ? 'main' : 'branch'; }))}>设为主路线</Btn>
          </div>
          {sel.pt !== undefined && path.points[sel.pt] && <Pick label="控制点类型" value={path.points[sel.pt].k ?? 'auto'} options={[['auto', '自动平滑'], ['corner', '折角'], ['bezier', '贝塞尔手柄']]} onChange={(v) => edit((t) => { const q = t.paths[sel.i].points[sel.pt!]; if (v === 'bezier') { const hd = resolveHandles(t.paths[sel.i])[sel.pt!]; q.in = hd.in; q.out = hd.out; } q.k = v; })} />}
          <Toggle label="虚线" value={!!path.dash} onChange={(v) => setPath((p) => ({ ...p, dash: v ? [0.08, 0.05] : null }))} />
          {path.dash && <><Slider label="实线段" value={path.dash[0]} k={1000} min={20} max={300} step={5} unit="mm" onChange={(v) => setPath((p) => ({ ...p, dash: [v, p.dash![1]] }))} /><Slider label="空白段" value={path.dash[1]} k={1000} min={10} max={200} step={5} unit="mm" onChange={(v) => setPath((p) => ({ ...p, dash: [p.dash![0], v] }))} /></>}
          <Slider label="本路径线宽" value={path.width ?? doc.lineWidth} k={1000} min={8} max={60} step={1} unit="mm" onChange={(v) => setPath((p) => ({ ...p, width: v }))} />
          <Btn kind="danger" onClick={removeSel}>删除{sel.pt !== undefined ? '控制点' : '路径'}</Btn>
        </Section>
      )}
      {obj && sel && sel.k !== 'path' && (
        <Section title="所选物体">
          {(['l', 'w'] as const).map((k) => <Slider key={k} label={k === 'l' ? '长度' : '宽度 / 直径'} value={obj[k]} k={1000} min={20} max={900} step={5} unit="mm" onChange={(v) => edit((t) => { (t[sel.k] as typeof obj[]).find((o) => o.id === sel.id)![k] = v; })} />)}
          <Slider label="朝向" value={obj.heading} k={180 / Math.PI} min={-180} max={180} step={1} unit="°" onChange={(v) => edit((t) => { (t[sel.k] as typeof obj[]).find((o) => o.id === sel.id)!.heading = v; })} />
          {sel.k === 'obstacles' && <Toggle label="往复移动" value={!!obj.motion} onChange={(v) => edit((t) => { t.obstacles.find((o) => o.id === sel.id)!.motion = v ? { ax: 0.4, ay: 0, period: 8 } : null; })} />}
          {obj.motion && (['ax', 'ay', 'period'] as const).map((k) => <Slider key={k} label={{ ax: 'x 振幅', ay: 'y 振幅', period: '周期' }[k]} value={obj.motion![k]} min={k === 'period' ? 2 : -1.5} max={k === 'period' ? 30 : 1.5} step={k === 'period' ? 0.5 : 0.05} unit={k === 'period' ? 's' : 'm'} onChange={(v) => edit((t) => { t.obstacles.find((o) => o.id === sel.id)!.motion![k] = v; })} />)}
          <Btn kind="danger" onClick={removeSel}>删除物体</Btn>
        </Section>
      )}
      <Section title="赛道设置">
        <Slider label="线宽" value={doc.lineWidth} k={1000} min={8} max={60} step={1} unit="mm" onChange={(v) => edit((t) => { t.lineWidth = v; })} />
        <Slider label="场地宽" value={w} min={2} max={12} step={0.1} unit="m" onChange={(v) => edit((t) => { t.board.w = v; })} /><Slider label="场地高" value={h} min={1.5} max={10} step={0.1} unit="m" onChange={(v) => edit((t) => { t.board.h = v; })} />
        <Toggle label="黑底白线" value={doc.invert} onChange={(v) => edit((t) => { t.invert = v; })} />
        <Slider label="检查点数量" value={doc.checkpoints} min={0} max={12} step={1} onChange={(v) => edit((t) => { t.checkpoints = Math.round(v); })} />
        <Pick label="岔路规则" value={doc.forkHint} options={[['straight', '直行优先'], ['left', '走左侧'], ['right', '走右侧']]} onChange={(v) => edit((t) => { t.forkHint = v; })} />
        <Slider label="建议速度" value={doc.suggestSpeed} min={0.2} max={1.5} step={0.05} unit="m/s" onChange={(v) => edit((t) => { t.suggestSpeed = v; })} /><Slider label="难度" value={doc.difficulty} min={1} max={5} step={1} onChange={(v) => edit((t) => { t.difficulty = v; })} />
      </Section>
    </aside>
    <div className="flex-[1.35] flex flex-col min-w-0 border-r border-line">
      <div className="h-10 flex items-center gap-0.5 px-2 bg-bg1 border-b border-line shrink-0">
        {TOOLS.map(([k, l, I]) => <button key={k} title={l} aria-label={l} data-tool={k} aria-pressed={tool === k} onClick={() => setTool(k)} className={cx('p-2 rounded-[2px]', tool === k ? 'bg-blue text-white' : 'text-dim hover:text-txt')}><I size={16} /></button>)}
        <i className="w-px h-5 bg-line mx-1.5" />
        <Btn kind="ghost" className="!px-2" onClick={undo} disabled={!hist.current.past.length} title="撤销 Ctrl+Z" aria-label="撤销"><Undo2 size={16} /></Btn><Btn kind="ghost" className="!px-2" onClick={redo} disabled={!hist.current.next.length} title="重做 Ctrl+Y" aria-label="重做"><Redo2 size={16} /></Btn>
        <i className="w-px h-5 bg-line mx-1.5" />
        <Btn kind="ghost" onClick={dup} disabled={!sel} title="复制 Ctrl+D">复制</Btn>
        <Btn kind="ghost" className="!px-2" onClick={() => xf(sel ? rotM(15) : rotM(90), sel ? 15 : 90)} title={sel ? '旋转 15°' : '整体旋转 90°'} aria-label="旋转"><RotateCw size={16} /></Btn>
        <Btn kind="ghost" className="!px-2" onClick={() => xf(MIRROR_X)} title="左右镜像" aria-label="左右镜像"><FlipHorizontal2 size={16} /></Btn><Btn kind="ghost" className="!px-2" onClick={() => xf(MIRROR_Y)} title="上下镜像" aria-label="上下镜像"><FlipVertical2 size={16} /></Btn>
        <div className="flex-1" />
        <label className="flex items-center gap-1.5 text-dim mr-2 whitespace-nowrap"><input type="checkbox" className="accent-[#3a8dde]" checked={snap} onChange={(e) => setSnap(e.target.checked)} />网格吸附</label>
        <span className="num text-faint w-32 text-right">{cur ? `${cur[0].toFixed(2)}, ${cur[1].toFixed(2)} m` : ''}</span>
      </div>
      <svg ref={svg} data-testid="editor" className={cx('flex-1 min-h-0 bg-[#1a1e22] touch-none', tool === 'select' ? 'cursor-default' : 'cursor-crosshair')} viewBox={`${view.x - vb.w / 2} ${-view.y - vb.h / 2} ${vb.w} ${vb.h}`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onWheel={wheel} onContextMenu={(e) => e.preventDefault()}>
        <defs><pattern id="g" width="0.1" height="0.1" patternUnits="userSpaceOnUse"><path d="M0.1 0H0V0.1" fill="none" stroke={doc.invert ? '#fff' : '#000'} strokeOpacity="0.08" strokeWidth={px} /></pattern><pattern id="G" width="0.5" height="0.5" patternUnits="userSpaceOnUse"><path d="M0.5 0H0V0.5" fill="none" stroke={doc.invert ? '#fff' : '#000'} strokeOpacity="0.16" strokeWidth={px} /></pattern></defs>
        <rect x={-w / 2} y={-h / 2} width={w} height={h} fill={doc.invert ? '#141618' : '#e4e6e7'} /><rect x={-w / 2} y={-h / 2} width={w} height={h} fill="url(#g)" /><rect x={-w / 2} y={-h / 2} width={w} height={h} fill="url(#G)" />
        {doc.paths.map((p, i) => { const d = pathD(p); const on = sel?.k === 'path' && sel.i === i; return (
          <g key={p.id + i}>{on && <path d={d} fill="none" stroke="#3a8dde" strokeWidth={(p.width ?? doc.lineWidth) + px * 7} strokeOpacity="0.45" />}
            <path d={d} fill="none" stroke={fg} strokeWidth={p.width ?? doc.lineWidth} strokeDasharray={p.dash?.join(' ')} />
            {p.gaps?.map((g, k) => { const pl = samplePath(p, 0.02); const pts = [0, 0.25, 0.5, 0.75, 1].map((q) => pointAt(pl, g.s + g.len * q)); return <polyline key={k} points={pts.map((q) => `${q.x},${-q.y}`).join(' ')} fill="none" stroke={doc.invert ? '#141618' : '#e4e6e7'} strokeWidth={(p.width ?? doc.lineWidth) + 0.004} />; })}
            <path d={d} data-path={i} fill="none" stroke="transparent" strokeWidth={px * 14} className={tool === 'select' ? 'cursor-move' : ''} /></g>); })}
        {doc.marks.map((m) => <g key={m.id} transform={`translate(${m.x} ${-m.y}) rotate(${(-m.heading * 180) / Math.PI})`}>{m.type === 'zebra' ? Array.from({ length: 2 * Math.floor(m.w / 0.12) + 1 }, (_, k) => k - Math.floor(m.w / 0.12)).filter(Boolean).map((k) => <rect key={k} x={-m.l / 2} y={k * 0.06 - 0.015} width={m.l} height={0.03} fill={fg} pointerEvents="none" />) : <rect x={-m.l / 2} y={-m.w / 2} width={m.l} height={m.w} fill={fg} />}<rect data-id={m.id} data-kind="marks" x={-m.l / 2} y={-m.w / 2} width={m.l} height={m.w} fill="transparent" stroke={sel && 'id' in sel && sel.id === m.id ? '#3a8dde' : 'none'} strokeWidth={px * 2} /></g>)}
        {doc.parking.map((m) => <rect key={m.id} data-id={m.id} data-kind="parking" transform={`translate(${m.x} ${-m.y}) rotate(${(-m.heading * 180) / Math.PI})`} x={-m.l / 2} y={-m.w / 2} width={m.l} height={m.w} fill="#2f7fe022" stroke="#2f7fe0" strokeWidth={px * 3} />)}
        {doc.obstacles.map((o) => { const s = sel && 'id' in sel && sel.id === o.id; const c = { 'data-id': o.id, 'data-kind': 'obstacles', fill: '#e8751a', stroke: s ? '#3a8dde' : '#8d420a', strokeWidth: px * (s ? 3 : 1.5) }; return <g key={o.id} transform={`translate(${o.x} ${-o.y}) rotate(${(-o.heading * 180) / Math.PI})`}>{o.motion && <line x1={-o.motion.ax} y1={o.motion.ay} x2={o.motion.ax} y2={-o.motion.ay} stroke="#e8751a" strokeWidth={px * 2} strokeDasharray={`${px * 6} ${px * 5}`} transform={`rotate(${(o.heading * 180) / Math.PI})`} />}{o.type === 'cone' || o.type === 'cylinder' ? <circle r={o.w / 2} {...c} /> : <rect x={-o.l / 2} y={-o.w / 2} width={o.l} height={o.w} {...c} />}</g>; })}
        {cps.map((c, i) => <line key={i} x1={c.x + Math.sin(c.heading) * 0.1} y1={-(c.y - Math.cos(c.heading) * 0.1)} x2={c.x - Math.sin(c.heading) * 0.1} y2={-(c.y + Math.cos(c.heading) * 0.1)} stroke="#2f7fe0" strokeWidth={px * 2.5} pointerEvents="none" />)}
        {startP && <g transform={`translate(${startP.x} ${-startP.y}) rotate(${(-startP.heading * 180) / Math.PI})`} pointerEvents="none"><line y1={-0.14} y2={0.14} stroke="#e8751a" strokeWidth={px * 4} /><path d={`M0.03 -0.05L0.12 0L0.03 0.05Z`} fill="#e8751a" /></g>}
        {path && sel?.k === 'path' && (tool === 'select' || tool === 'pen' || tool === 'erase') && (() => { const hd = resolveHandles(path); return path.points.map((q, k) => (
          <g key={k}>{sel.pt === k && (['in', 'out'] as const).map((s) => Math.hypot(...hd[k][s]) > 1e-4 && <g key={s}><line x1={q.x} y1={-q.y} x2={q.x + hd[k][s][0]} y2={-(q.y + hd[k][s][1])} stroke="#e8751a" strokeWidth={px * 1.5} /><circle data-pt={k} data-i={sel.i} data-h={s} cx={q.x + hd[k][s][0]} cy={-(q.y + hd[k][s][1])} r={px * 5} fill="#e8751a" /></g>)}
            <rect data-pt={k} data-i={sel.i} x={q.x - px * 5} y={-q.y - px * 5} width={px * 10} height={px * 10} fill={sel.pt === k ? '#3a8dde' : '#fff'} stroke="#3a8dde" strokeWidth={px * 2} className="cursor-pointer" /></g>)); })()}
        {stroke && <polyline points={stroke.map((q) => `${q[0]},${-q[1]}`).join(' ')} fill="none" stroke="#3a8dde" strokeWidth={0.02} />}
        {!doc.paths.length && !stroke && <text x={0} y={0} textAnchor="middle" fontSize={0.12} fill="#7a838b">按住鼠标直接画出赛道，首尾靠近会自动闭合</text>}
      </svg>
    </div>
  </>);
}

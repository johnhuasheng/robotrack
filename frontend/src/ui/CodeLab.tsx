import { Play, Square } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ALGORITHMS, builtinTrack, clone, REQ_CN, type Requirement } from '../core';
import { api, download, pickFile } from '../lib/api';
import { capsOf, EXAMPLES } from '../lib/examples';
import { monaco } from '../lib/monaco';
import { C_ALGOS, stm32Files, zip, type CAlgo } from '../lib/stm32';
import { sim } from '../sim/client';
import { selCar, useApp } from '../store';
import { Btn, confirmDelete, cx, Empty, Tabs, Toggle } from './kit';
import { AlgoDoc } from './RightPanel';

interface Mark { line: number; col: number; end: number; severity: 'error' | 'warning'; message: string }
interface Algo { id: number; name: string; versions: number; updated: string }
interface Ver { id: number; code: string; caps: Requirement[]; note: string; created: string }
const DRAFT = 'robotrack.code.draft';
// 切换工作区后保留未保存的内容
const keep: { code: string; name: string; caps: Requirement[] } = (() => { try { const d = JSON.parse(localStorage.getItem(DRAFT) ?? ''); if (typeof d.code === 'string') return d; } catch { /* 无草稿 */ } const e = EXAMPLES.find((q) => q.name.startsWith('PID')) ?? EXAMPLES[0]; return { code: e.code, name: '我的寻迹算法', caps: e.caps }; })();

export default function CodeLab() {
  const app = useApp();
  const car = selCar(app);
  const box = useRef<HTMLDivElement>(null);
  const ed = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const [name, setName] = useState(keep.name);
  const [caps, setCaps] = useState<Requirement[]>(keep.caps);
  const [marks, setMarks] = useState<Mark[]>([]);
  const [hot, setHot] = useState(true);
  const [side, setSide] = useState<'example' | 'files' | 'export'>('example');
  const [tab, setTab] = useState<'console' | 'vars' | 'errors'>('console');
  const [list, setList] = useState<Algo[]>([]);
  const [vers, setVers] = useState<Ver[]>([]);
  const [note, setNote] = useState('');
  const [doc, setDoc] = useState<string | null>(null);
  const ref = useRef({ hot, caps, id: car?.id, playing: app.playing });
  ref.current = { hot, caps, id: car?.id, playing: app.playing };
  const bad = (e: Error) => app.notify(e.message, 'bad');

  const refresh = useCallback(() => api<Algo[]>('/algos').then(setList).catch(() => {}), []);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => { keep.name = name; keep.caps = caps; localStorage.setItem(DRAFT, JSON.stringify(keep)); }, [name, caps]);
  useEffect(() => {
    const e = monaco.editor.create(box.current!, { value: keep.code, language: 'python', theme: 'robotrack', automaticLayout: true, fontSize: 14, minimap: { enabled: false }, scrollBeyondLastLine: false, tabSize: 4, fixedOverflowWidgets: true, padding: { top: 8 } });
    ed.current = e;
    let timer = 0;
    const check = async () => {
      const code = e.getValue();
      keep.code = code;
      localStorage.setItem(DRAFT, JSON.stringify(keep));
      try {
        const m = await api<Mark[]>('/lint', { code });
        if (e.getValue() !== code || ed.current !== e) return;
        setMarks(m);
        monaco.editor.setModelMarkers(e.getModel()!, 'robotrack', m.map((q) => ({ startLineNumber: q.line, endLineNumber: q.line, startColumn: q.col, endColumn: Math.max(q.end, q.col + 1), message: q.message, severity: q.severity === 'error' ? monaco.MarkerSeverity.Error : monaco.MarkerSeverity.Warning })));
        const r = ref.current;
        const c = useApp.getState().cars.find((q) => q.id === r.id);
        if (r.hot && c?.algo === 'python' && c.code !== code && useApp.getState().playing && !m.some((q) => q.severity === 'error')) {
          useApp.setState((s) => ({ cars: s.cars.map((q) => (q.id === c.id ? { ...q, code } : q)) }));
          sim.send({ type: 'code', carId: c.id, code });
        }
      } catch { /* 后端未连接时不检查 */ }
    };
    e.onDidChangeModelContent(() => { clearTimeout(timer); timer = window.setTimeout(check, 500); });
    void check();
    return () => { clearTimeout(timer); ed.current = null; e.getModel()?.dispose(); e.dispose(); };
  }, []);

  const load = (code: string, c?: Requirement[] | null) => { ed.current?.setValue(code); const q = c ?? capsOf(code); if (q) setCaps(q); };
  const run = () => {
    if (!car) return;
    const code = ed.current!.getValue();
    app.patchCar(car.id, (c) => { c.algo = 'python'; c.code = code; c.codeCaps = [...caps]; c.params = { period: c.params.period ?? 0.01 }; if (caps.includes('camera')) c.sensors.camera.enabled = true; if (caps.includes('gray')) c.sensors.gray.enabled = true; });
    setTab('console');
    setTimeout(() => useApp.getState().play(), 120);
  };
  const save = () => api<{ id: number; unchanged?: boolean }>('/algos', { name, code: ed.current!.getValue(), caps, note }).then((r) => { app.notify(r.unchanged ? '内容与最新版本相同，未新建版本' : '已保存为新版本'); setNote(''); void refresh(); return api<Ver[]>(`/algos/${r.id}/versions`).then(setVers); }).catch(bad);
  const open = (a: Algo) => api<Ver[]>(`/algos/${a.id}/versions`).then((v) => { setVers(v); setName(a.name); load(v[0].code, v[0].caps); }).catch(bad);
  const example = (i: number) => { const x = EXAMPLES[i]; load(x.code, x.caps); setName(x.name); };
  const exTrack = (i: number) => { const t = builtinTrack(EXAMPLES[i].track); if (t) app.setTrack(t); };
  const snap = app.snap?.cars.find((c) => c.id === car?.id);
  const vars = Object.entries(snap?.vars ?? {});
  const logs = app.logs.filter((l) => !l.car || l.car === car?.id);
  const running = app.playing && car?.algo === 'python';

  return (
    <div className="flex-[1.6] flex min-w-0 border-r border-line">
      <aside className="w-60 bg-bg1 border-r border-line flex flex-col min-h-0 shrink-0">
        <Tabs tabs={[['example', '算法库'], ['files', '我的代码'], ['export', '导出']]} value={side} onChange={setSide} />
        <div className="flex-1 overflow-y-auto">
          {side === 'example' && EXAMPLES.map((x, i) => { const a = ALGORITHMS[i - 1]; const o = doc === x.name; return (
            <div key={x.name} className="border-b border-line px-3 py-2">
              <button className="w-full text-left" aria-expanded={o} onClick={() => setDoc(o ? null : x.name)}><div>{x.name}</div><div className="text-faint text-[0.88em]">{x.caps.map((c) => REQ_CN[c]).join('、')}</div></button>
              {o && <div className="pt-2 flex flex-col gap-2 appear">{a && <AlgoDoc id={a.id} />}{a && <div className="text-dim leading-relaxed">主要参数：{a.params.slice(0, 6).map((p) => `${p.label}${p.unit ? `（${p.unit}）` : ''}`).join('、')}</div>}
                <Btn onClick={() => example(i)} data-ex={i}>载入代码</Btn><Btn onClick={() => exTrack(i)}>切换到示例赛道</Btn></div>}
            </div>); })}
          {side === 'files' && <div className="p-3 flex flex-col gap-2">
            <input className="bg-bg0 border border-line rounded-[3px] px-2 py-1" value={name} onChange={(e) => setName(e.target.value)} aria-label="算法名称" />
            <input className="bg-bg0 border border-line rounded-[3px] px-2 py-1" value={note} placeholder="版本说明（可不填）" onChange={(e) => setNote(e.target.value)} aria-label="版本说明" />
            <Btn kind="primary" onClick={save}>保存新版本</Btn>
            <Btn onClick={() => pickFile('.py').then((c) => load(c)).catch(bad)}>导入 .py 文件</Btn>
            <div className="text-dim pt-2">已保存</div>
            {!list.length && <div className="text-faint">还没有保存的算法。</div>}
            {list.map((a) => <div key={a.id} className="flex items-center gap-1"><button className="flex-1 text-left truncate hover:text-white" onClick={() => open(a)}>{a.name}<span className="text-faint ml-2">{a.versions} 个版本</span></button><Btn kind="ghost" className="!px-1.5" onClick={() => { if (confirmDelete(`algo${a.id}`)) api(`/algos/${a.id}`, undefined, 'DELETE').then(refresh).catch(bad); else app.notify('再次点击“删除”以确认'); }}>删除</Btn></div>)}
            {vers.length > 0 && <><div className="text-dim pt-2">版本记录</div>{vers.map((v, i) => <button key={v.id} className="text-left bg-bg0 hover:bg-bg3 rounded-[3px] px-2 py-1.5" onClick={() => load(v.code, v.caps)}><div className="num">版本 {vers.length - i}<span className="text-faint ml-2">{v.created.slice(5, 16)}</span></div>{v.note && <div className="text-dim">{v.note}</div>}</button>)}</>}
          </div>}
          {side === 'export' && <div className="p-3 flex flex-col gap-2 leading-relaxed">
            <Btn onClick={() => download(`${name}.py`, ed.current!.getValue(), 'text/x-python')}>导出 .py</Btn>
            <div className="pt-2">STM32 HAL 模板</div><p className="text-dim">导出 C 语言内置算法模板，使用当前小车的参数。Python 代码不会自动翻译，只作为参考附上。</p>
            {C_ALGOS.map((a) => <Btn key={a} disabled={!car} onClick={() => download(`stm32_${a}.zip`, zip(stm32Files(clone(car!), a as CAlgo, app.track, ed.current!.getValue())) as BlobPart, 'application/zip')}>{ALGORITHMS.find((q) => q.id === a)!.name}</Btn>)}
            <p className="text-faint">引脚、外设句柄、标定值和轮速环参数都标有【需适配】，必须按实车修改。</p>
          </div>}
        </div>
      </aside>
      <div className="flex-1 flex flex-col min-w-0">
        <div className="flex items-center gap-x-3 gap-y-1 px-3 py-1.5 bg-bg1 border-b border-line flex-wrap">
          {running ? <Btn kind="danger" onClick={() => app.pause()}><Square size={14} />停止</Btn> : <Btn kind="accent" onClick={run} disabled={marks.some((m) => m.severity === 'error') || !app.backend} data-testid="run-code"><Play size={14} />运行</Btn>}
          <span className="truncate max-w-40">{name}</span>
          <div className="flex-1" />
          <span className="text-dim">数据来源</span>
          {(Object.keys(REQ_CN) as Requirement[]).map((r) => <label key={r} className="flex items-center gap-1 text-dim"><input type="checkbox" className="accent-[#3a8dde]" checked={caps.includes(r)} onChange={(e) => setCaps(e.target.checked ? [...caps, r] : caps.filter((q) => q !== r))} />{REQ_CN[r]}</label>)}
          <Toggle label="热重载　" value={hot} onChange={setHot} />
        </div>
        {!app.backend && <div className="px-3 py-1.5 bg-[#3a2417] text-[#f3b565]">后端服务未连接，无法运行 Python 代码。请先运行 start.bat。</div>}
        <div ref={box} className="flex-1 min-h-0" data-testid="monaco" />
        <div className="h-52 border-t border-line flex flex-col bg-bg1">
          <Tabs tabs={[['console', '控制台'], ['vars', `变量监视 ${vars.length || ''}`], ['errors', `问题 ${marks.length || ''}`]]} value={tab} onChange={setTab} right={<Btn kind="ghost" className="my-1" onClick={() => app.set({ logs: [] })}>清空</Btn>} />
          {tab === 'console' && (logs.length ? <Log logs={logs} /> : <Empty>print 的输出和运行错误显示在这里。</Empty>)}
          {tab === 'vars' && (vars.length ? <div className="flex-1 overflow-y-auto grid grid-cols-2 gap-x-6 px-3 py-2 content-start">{vars.map(([k, v]) => <div key={k} className="flex justify-between gap-3 border-b border-line py-0.5"><span className="text-dim">{k}</span><span className="font-mono truncate">{Array.isArray(v) ? `[${v.join(', ')}]` : typeof v === 'number' ? +v.toFixed(5) : String(v)}</span></div>)}</div> : <Empty>运行后显示全局变量，以及用 watch("名称", 数值) 登记的数值。</Empty>)}
          {tab === 'errors' && (marks.length ? <ul className="flex-1 overflow-y-auto px-3 py-2">{marks.map((m, i) => <li key={i}><button className={cx('text-left', m.severity === 'error' ? 'text-bad' : 'text-warn')} onClick={() => { ed.current?.revealLineInCenter(m.line); ed.current?.setPosition({ lineNumber: m.line, column: m.col }); ed.current?.focus(); }}>第 {m.line} 行　{m.message}</button></li>)}</ul> : <Empty>没有发现问题。</Empty>)}
        </div>
      </div>
    </div>
  );
}
function Log({ logs }: { logs: { t: number; level: string; text: string }[] }) {
  const r = useRef<HTMLDivElement>(null);
  useEffect(() => { if (r.current) r.current.scrollTop = r.current.scrollHeight; }, [logs.length]);
  return <div ref={r} className="flex-1 overflow-y-auto px-3 py-1.5 font-mono text-[0.95em] leading-relaxed" data-testid="console">{logs.map((l, i) => <div key={i} className={cx('whitespace-pre-wrap', l.level === 'error' ? 'text-bad' : l.level === 'info' ? 'text-dim' : '')}><span className="text-faint mr-3">{l.t.toFixed(2)}</span>{l.text}</div>)}</div>;
}

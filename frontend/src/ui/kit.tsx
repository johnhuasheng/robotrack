import type { ReactNode, ButtonHTMLAttributes } from 'react';
import { useEffect, useState } from 'react';

export const cx = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join(' ');

export function Btn({ kind = 'plain', className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: 'plain' | 'primary' | 'accent' | 'danger' | 'ghost' }) {
  const k = {
    plain: 'bg-bg3 hover:bg-[#303740] border border-line', primary: 'bg-blue hover:bg-[#4d9ae6] text-white border border-transparent', accent: 'bg-orange hover:bg-[#f8923a] text-black border border-transparent font-semibold',
    danger: 'bg-bg3 hover:bg-bad hover:text-white border border-line', ghost: 'hover:bg-bg3 text-dim hover:text-txt border border-transparent',
  }[kind];
  return <button {...p} className={cx('inline-flex items-center justify-center gap-1.5 rounded-[3px] px-2.5 py-1.5 whitespace-nowrap transition-colors', k, className)} />;
}
export function Tabs<T extends string>({ tabs, value, onChange, right }: { tabs: [T, string][]; value: T; onChange: (t: T) => void; right?: ReactNode }) {
  return (
    <div className="flex items-stretch h-9 border-b border-line bg-bg1 shrink-0" role="tablist">
      {tabs.map(([k, l]) => (
        <button key={k} role="tab" aria-selected={value === k} onClick={() => onChange(k)} className={cx('px-3.5 whitespace-nowrap border-b-2 -mb-px transition-colors', value === k ? 'border-orange text-txt' : 'border-transparent text-dim hover:text-txt')}>{l}</button>
      ))}
      <div className="flex-1" />
      {right}
    </div>
  );
}
export function Section({ title, children, right, open = true }: { title: string; children: ReactNode; right?: ReactNode; open?: boolean }) {
  const [o, setO] = useState(open);
  return (
    <section className="border-b border-line">
      <div className="flex items-center px-3 h-9">
        <button className="flex-1 text-left font-semibold text-[#c3cad0]" aria-expanded={o} onClick={() => setO(!o)}>{title}<span className="text-faint font-normal ml-2">{o ? '' : '展开'}</span></button>
        {right}
      </div>
      {o && <div className="px-3 pb-3 flex flex-col gap-2">{children}</div>}
    </section>
  );
}
const dec = (step: number) => Math.max(0, Math.min(4, -Math.floor(Math.log10(step) + 1e-9)));
export function Slider({ label, value, min, max, step, unit, onChange, tip, k = 1 }: { label: string; value: number; min: number; max: number; step: number; unit?: string; onChange: (v: number) => void; tip?: string; k?: number }) {
  // k 为显示单位换算系数，内部始终保存国际单位
  const v = value * k;
  const f = v.toFixed(dec(step));
  const [txt, setTxt] = useState(f);
  useEffect(() => setTxt(f), [f]);
  const commit = () => { const n = parseFloat(txt); if (Number.isFinite(n)) onChange(Math.min(max, Math.max(min, n)) / k); else setTxt(f); };
  return (
    <label className="grid grid-cols-[1fr_5.6rem] items-center gap-x-2" title={tip}>
      <span className="text-dim">{label}</span>
      <span className="flex items-center justify-end gap-1">
        <input type="number" className="num w-14 text-right bg-bg0 border border-line rounded-[3px] px-1 py-px" value={txt} step={step} onChange={(e) => setTxt(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} aria-label={label} />
        <span className="text-faint w-7 text-left text-[0.85em]">{unit}</span>
      </span>
      <input className="col-span-2" type="range" min={min} max={max} step={step} value={v} style={{ '--p': `${((v - min) / (max - min)) * 100}%` } as React.CSSProperties} onChange={(e) => onChange(+e.target.value / k)} aria-label={`${label}滑块`} />
    </label>
  );
}
export function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center justify-between py-0.5 cursor-pointer">
      <span className="text-dim">{label}</span>
      <input type="checkbox" className="peer sr-only" checked={value} onChange={(e) => onChange(e.target.checked)} />
      <span className={cx('w-8 h-[1.1rem] rounded-[3px] p-[2px] transition-colors peer-focus-visible:outline peer-focus-visible:outline-blue', value ? 'bg-blue' : 'bg-bg3')}><span className={cx('block h-full w-[45%] rounded-[2px] bg-[#e6eaed] transition-transform', value && 'translate-x-[120%]')} /></span>
    </label>
  );
}
export function Pick<T extends string>({ label, value, options, onChange }: { label?: string; value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void }) {
  return (
    <label className={cx('grid items-center gap-2', label && 'grid-cols-[5.5rem_1fr]')}>
      {label && <span className="text-dim">{label}</span>}
      <select value={value} onChange={(e) => onChange(e.target.value as T)} aria-label={label}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
    </label>
  );
}
export function Seg<T extends string | number>({ value, options, onChange }: { value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void }) {
  return <div className="flex rounded-[3px] border border-line overflow-hidden">{options.map(([v, l]) => <button key={String(v)} aria-pressed={v === value} onClick={() => onChange(v)} className={cx('flex-1 px-2 py-1 whitespace-nowrap', v === value ? 'bg-blue text-white' : 'bg-bg0 text-dim hover:text-txt')}>{l}</button>)}</div>;
}
export function KV({ k, v, tone }: { k: string; v: ReactNode; tone?: 'ok' | 'bad' | 'warn' }) {
  return <div className="flex justify-between gap-2 py-px"><span className="text-dim">{k}</span><span className={cx('num text-right', tone === 'ok' && 'text-ok', tone === 'bad' && 'text-bad', tone === 'warn' && 'text-warn')}>{v}</span></div>;
}
export const Empty = ({ children }: { children: ReactNode }) => <div className="text-faint text-center py-8 px-4 leading-relaxed">{children}</div>;

const pending: Record<string, number> = {};
/** 两次点击确认删除，避免弹窗打断 */
export function confirmDelete(k: string) { const ok = Date.now() - (pending[k] ?? 0) < 3000; pending[k] = ok ? 0 : Date.now(); return ok; }

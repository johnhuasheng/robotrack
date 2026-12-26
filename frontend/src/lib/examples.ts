import type { Requirement } from '../core';
const raw = import.meta.glob('../../../examples/algorithms/*.py', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
export interface Example { name: string; code: string; caps: Requirement[]; track: string }
export const capsOf = (code: string): Requirement[] | null => { const m = /^#\s*数据来源[：:]\s*(.*)$/m.exec(code); return m ? (m[1].split(/[,，\s]+/).filter(Boolean) as Requirement[]) : null; };
export const EXAMPLES: Example[] = Object.keys(raw).sort().map((k) => {
  const code = raw[k];
  return { code, name: /^#\s*名称：(.*)$/m.exec(code)?.[1].trim() ?? k, caps: capsOf(code) ?? ['gray'], track: /^#\s*赛道：(.*)$/m.exec(code)?.[1].trim() ?? 'rounded' };
});

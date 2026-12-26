import * as echarts from 'echarts/core';
import { BarChart, LineChart, ScatterChart } from 'echarts/charts';
import { GridComponent, LegendComponent, MarkLineComponent, TooltipComponent, VisualMapComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import { useEffect, useRef, useState } from 'react';

echarts.use([LineChart, ScatterChart, BarChart, GridComponent, LegendComponent, TooltipComponent, MarkLineComponent, VisualMapComponent, CanvasRenderer]);
export const PAL = ['#3a8dde', '#f0801e', '#45b87a', '#d76bb0', '#e3b324', '#8f7ae0', '#c9d0d6', '#e5584f'];
export const axis = (name: string) => ({ name, nameTextStyle: { color: '#8f99a2', fontSize: 11 }, axisLine: { lineStyle: { color: '#3a4148' } }, axisLabel: { color: '#8f99a2', fontSize: 11 }, splitLine: { lineStyle: { color: '#20252a' } }, scale: true });
export const tip = { trigger: 'axis' as const, backgroundColor: '#1b1f23', borderColor: '#2b3137', textStyle: { color: '#d9dee2', fontSize: 12 }, valueFormatter: (v: unknown) => (typeof v === 'number' ? v.toFixed(3) : String(v ?? '')) };

export type Opt = echarts.EChartsCoreOption;
/** 高分屏下界面字号随根字号放大，图表按同一比例缩放 */
const uiScale = () => parseFloat(getComputedStyle(document.documentElement).fontSize) / 13;
export function Chart({ option, className, onReady }: { option: Opt; className?: string; onReady?: (c: echarts.ECharts) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const ch = useRef<echarts.ECharts | null>(null);
  const [k] = useState(uiScale);
  useEffect(() => {
    const c = echarts.init(ref.current!, undefined, { renderer: 'canvas', devicePixelRatio: devicePixelRatio * k });
    ch.current = c;
    onReady?.(c);
    const ro = new ResizeObserver(() => c.resize());
    ro.observe(ref.current!);
    return () => { ro.disconnect(); c.dispose(); ch.current = null; };
  }, []);
  useEffect(() => { ch.current?.setOption({ animation: false, ...option }, { notMerge: false, replaceMerge: ['series'] }); }, [option]);
  return <div className={className}><div ref={ref} style={{ width: `${100 / k}%`, height: `${100 / k}%`, transform: k === 1 ? undefined : `scale(${k})`, transformOrigin: '0 0' }} /></div>;
}

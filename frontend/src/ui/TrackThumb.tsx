import { memo, useMemo } from 'react';
import { resolveHandles, type Track, type TrackPath } from '../core';

export function pathD(p: TrackPath): string {
  if (p.points.length < 2) return '';
  const h = resolveHandles(p);
  const n = p.points.length;
  const f = (v: number) => v.toFixed(3);
  let d = `M${f(p.points[0].x)} ${f(-p.points[0].y)}`;
  for (let i = 0; i < (p.closed ? n : n - 1); i++) {
    const a = p.points[i];
    const b = p.points[(i + 1) % n];
    const k = h[(i + 1) % n].in;
    d += `C${f(a.x + h[i].out[0])} ${f(-a.y - h[i].out[1])} ${f(b.x + k[0])} ${f(-b.y - k[1])} ${f(b.x)} ${f(-b.y)}`;
  }
  return d + (p.closed ? 'Z' : '');
}
export const TrackThumb = memo(function TrackThumb({ track, className }: { track: Track; className?: string }) {
  const { w, h } = track.board;
  const d = useMemo(() => track.paths.map((p) => ({ d: pathD(p), dash: p.dash })), [track]);
  const fg = track.invert ? '#e8e8e8' : '#1a1c1e';
  return (
    <svg viewBox={`${-w / 2} ${-h / 2} ${w} ${h}`} className={className} style={{ background: track.invert ? '#17191b' : '#dcdfe1' }} aria-hidden>
      {d.map((p, i) => <path key={i} d={p.d} fill="none" stroke={fg} strokeWidth={Math.max(0.06, track.lineWidth * 2.5)} strokeDasharray={p.dash ? '0.2 0.13' : undefined} />)}
      {track.obstacles.map((o) => <circle key={o.id} cx={o.x} cy={-o.y} r={0.13} fill="#e8751a" />)}
      {track.parking.map((o) => <rect key={o.id} x={o.x - 0.18} y={-o.y - 0.18} width={0.36} height={0.36} fill="none" stroke="#2f7fe0" strokeWidth={0.06} />)}
    </svg>
  );
});

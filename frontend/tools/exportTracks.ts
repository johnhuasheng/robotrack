/** 把内置赛道与几条随机赛道导出为示例 JSON / SVG：npx tsx tools/exportTracks.ts */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { builtinTrack, randomTrack, trackToSvg } from '../src/core';
const dir = resolve(import.meta.dirname, '../../examples/tracks');
for (const id of ['oval', 'sbend', 'right', 'island', 'avoid', 'parking', 'champion']) {
  const t = builtinTrack(id)!;
  writeFileSync(`${dir}/${t.name}.json`, JSON.stringify(t, null, 1));
  writeFileSync(`${dir}/${t.name}.svg`, trackToSvg(t));
}
for (const seed of [11, 42]) { const t = randomTrack(seed, 3); writeFileSync(`${dir}/${t.name.replace(/[\\/:*?"<>|]/g, '_')}.json`, JSON.stringify(t, null, 1)); }

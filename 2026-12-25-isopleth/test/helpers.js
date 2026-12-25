import { design, draw, Problem } from '../src/index.js';
export { design, draw, Problem };
export const spec = (f, ranges) => `${f}\n${Object.entries(ranges).map(([k, v]) => `${k}: ${v}`).join('\n')}`;
/** Read the finished SVG as text: labelled marks only, as [value, x, y] per variable. */
export function artwork(svg) {
  const out = {};
  for (const g of svg.matchAll(/<g class="scale" data-var="([^"]+)">(.*?)<\/g>/gs))
    out[g[1]] = [...g[2].matchAll(/class="lab" data-x="([-\d.]+)" data-y="([-\d.]+)"[^>]*>([^<]+)</g)].map(m => [parseFloat(m[3].replace('−', '-')), +m[1], +m[2]]).sort((a, b) => a[0] - b[0]);
  return out;
}

// In reviewed Arkansas acts, the PDF's content stream puts a separate
// gutter number immediately AFTER the last word of each line. Never infer
// that a digit is a label from flattened text. Verify the document title,
// exact page count, column and all 36 baselines on each sheet.
import type { StructuredTextItem } from 'unpdf';

type Act = { id: string; pages: number; edge: number };
const direct = 'https://arkleg.state.ar.us/Home/FTPDocument?path=%2FACTS%2F2025R%2FPublic%2FACT';
const reviewed: readonly Act[] = [
  { id: '405', pages: 6, edge: 68.4 },
  { id: '503', pages: 9, edge: 68.4 },
  { id: '991', pages: 2, edge: 54 },
];
const address = (id: string) => direct + id + '.pdf';

export function actLayout(url: string) {
  return reviewed.find((a) => address(a.id) === url);
}

// Two former Assembly links now redirect. Require a new direct, successful
// read at the published destination. No host-wide rewrite or redirect trust.
export function directArkansasAct(url: string) {
  for (const id of ['405', '503']) {
    const former =
      'https://arkleg.state.ar.us/Acts/FTPDocument?path=%2FACTS%2F2025R%2FPublic%2F&file=' +
      id +
      '.pdf&ddBienniumSession=2025%2F2025R';
    if (url === former) return address(id);
  }
  return url;
}

type Part = Pick<StructuredTextItem, 'x' | 'y' | 'width' | 'fontSize' | 'str' | 'hasEOL'>;

export function actPages(layout: Act, pages: readonly (readonly Part[])[]): string[] | null {
  if (pages.length !== layout.pages) return null;
  const out: string[] = [];
  for (const page of pages) {
    const margin = page.filter((p) => p.str.trim() !== '' && p.x < layout.edge + 1);
    if (
      margin.length !== 36 ||
      !margin.every(
        (p, i) =>
          p.str === String(i + 1) &&
          Math.abs(p.x + p.width - layout.edge) <= 0.2 &&
          Math.abs(p.fontSize - 10) <= 0.2 &&
          Math.abs(p.y - (705.6 - 18 * i)) <= 0.2,
      )
    )
      return null;
    const labels = new Set(margin);
    out.push(page.map((p) => (labels.has(p) ? ' ' : p.str) + (p.hasEOL ? '\n' : '')).join(''));
  }
  const heading = out[0]?.slice(0, 500).replace(/\s+/gu, ' ');
  if (
    !heading?.includes('Act ' + layout.id + ' of the Regular Session') ||
    !heading.includes('State of Arkansas')
  )
    return null;
  return out;
}

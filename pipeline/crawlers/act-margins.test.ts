import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { calendarSource } from '../templates/calendar-source.ts';
import { actLayout, actPages } from './act-margins.ts';
import { PdfUnreadable, extractPdfText } from './text-pdf.ts';

const target = (id: string) =>
  'https://arkleg.state.ar.us/Home/FTPDocument?path=%2FACTS%2F2025R%2FPublic%2FACT' + id + '.pdf';
const old = (id: string) =>
  'https://arkleg.state.ar.us/Acts/FTPDocument?path=%2FACTS%2F2025R%2FPublic%2F&file=' +
  id +
  '.pdf&ddBienniumSession=2025%2F2025R';

function sample(id = '405') {
  const layout = actLayout(target(id));
  if (!layout) throw Error('Unknown fixture');
  const { edge } = layout;
  const pages = Array.from({ length: layout.pages }, () =>
    Array.from({ length: 36 }, (_, i) => {
      const y = 705.6 - 18 * i;
      const width = i < 9 ? 5 : 10;
      return [
        {
          str:
            i === 0
              ? 'Act ' + id + ' of the Regular Session State of Arkansas'
              : i === 1
                ? 'File by 8 on October 10, 2027.'
                : 'Fee $36 and 8 signatures',
          y,
          x: 109,
          width: 192,
          fontSize: 10,
          hasEOL: false,
        },
        { str: String(i + 1), y, x: edge - width, width, fontSize: 10, hasEOL: true },
      ];
    }).flat(),
  );
  return { layout, pages };
}

describe('reviewed Arkansas acts', () => {
  it.each(['405', '503', '991'])('keeps dates, charges and quantities in act %s', (id) => {
    const { layout, pages } = sample(id);
    const result = actPages(layout, pages);
    expect(result).toHaveLength(layout.pages);
    for (const text of result ?? []) {
      expect(text).toContain('Arkansas \nFile by 8 on October 10, 2027. \n');
      expect(text.match(/Fee \$36 and 8 signatures \n/gu)).toHaveLength(34);
    }
  });
  it('rejects any changed label grid and any substituted or truncated sheet', () => {
    const { layout, pages } = sample();
    expect(actPages(layout, pages.slice(1))).toBeNull();
    expect(actPages({ ...layout, id: '503' }, pages)).toBeNull();
    for (const change of [
      { x: 10 },
      { width: 1 },
      { y: 24 },
      { str: '5' },
      { str: ' 1' },
      { fontSize: 8 },
    ]) {
      const copy = structuredClone(pages);
      const last = copy.at(-1);
      if (!last?.[1]) throw Error('Missing margin');
      Object.assign(last[1], change);
      expect(actPages(layout, copy)).toBeNull();
    }
    expect(
      actPages(
        layout,
        pages.map((parts) => parts.slice(0, -1)),
      ),
    ).toBeNull();
  });
  it('selects only exact reviewed URLs, scoped to the previous state citation', () => {
    for (const id of ['405', '503']) {
      expect(calendarSource('AR', old(id))).toBe(target(id));
      expect(calendarSource('NY', old(id))).toBe(old(id));
      expect(actLayout(old(id))).toBeUndefined();
    }
    for (const address of [
      old('991'),
      old('405') + '#later',
      old('405').replace('.us/', '.us.example/'),
      target('404'),
      target('405') + '?www',
      target('405').replace('https:', 'http:'),
    ]) {
      expect(calendarSource('AR', address)).toBe(address);
      expect(actLayout(address)).toBeUndefined();
    }
  });
  it('rejects a mismatched document instead of falling back to ordinary text', async () => {
    const bytes = await readFile(
      join(import.meta.dirname, '..', '__fixtures__', 's03', 'zz-statute-section.pdf'),
    );
    await expect(extractPdfText(bytes, target('405'))).rejects.toBeInstanceOf(PdfUnreadable);
    expect((await extractPdfText(bytes, target('404'))).text).toContain('ZZ Fixture Code 24.050');
  });
});

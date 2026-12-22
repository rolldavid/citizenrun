import { describe, expect, it } from 'vitest';
import {
  SD_SUPREME_COURT_URL,
  parseSdJusticeBioHtml,
  parseSdSupremeIndexHtml,
} from './sd-supreme-court.ts';

describe('sd-supreme-court', () => {
  it('extracts justice bio links and maps each bio to its exact retention district', () => {
    const indexHtml = `
      <html><body>
        <a href="/sd-unified-judicial-system-directory/avery-bennett/">Chief Justice Avery R. Bennett</a>
        <a href="/sd-unified-judicial-system-directory/justice-jordan-hale/">Justice Jordan E. Hale</a>
      </body></html>
    `;
    const links = parseSdSupremeIndexHtml(indexHtml, SD_SUPREME_COURT_URL);
    expect(links).toHaveLength(2);

    const bio1 = `<html><body><main><p>Chief Justice Avery R. Bennett represents the Supreme Court Fourth District.</p></main></body></html>`;
    const bio2 = `<html><body><main><p>Justice Jordan E. Hale represents the Third Supreme Court District.</p></main></body></html>`;

    const [firstLink, secondLink] = links;
    if (!firstLink || !secondLink) throw new Error('expected two justice links');
    const row1 = parseSdJusticeBioHtml(bio1, firstLink, '2026-12-22');
    const row2 = parseSdJusticeBioHtml(bio2, secondLink, '2026-12-22');

    expect(row1?.officeTitle).toBe(
      'South Dakota Supreme Court Justice, Fourth District (retention)',
    );
    expect(row1?.holder?.full).toBe('Avery R. Bennett');
    expect(row2?.officeTitle).toBe(
      'South Dakota Supreme Court Justice, Third District (retention)',
    );
    expect(row2?.holder?.full).toBe('Jordan E. Hale');
  });
});

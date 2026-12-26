import { describe, expect, it } from 'vitest';
import { directoryHolderOf } from '../../stages/s09-local.ts';
import {
  extractDallasGopPdfUrl,
  extractTarrantSheetCsvUrl,
  parseDallasRepublicanChairsText,
  parseGraysonRepublicanChairs,
  parseHaysRepublicanChairs,
  parseTarrantDemocraticChairsCsv,
  TX_PARTY_BATCH6_SOURCES,
  txBatch6District,
  txBatch6Title,
  txBatch6Unit,
} from './tx-party-batch6.ts';

describe('tx-party-batch6', () => {
  it('registers all four TX batch 6 sources', () => {
    expect(TX_PARTY_BATCH6_SOURCES.map((s) => s.key)).toEqual([
      'tx-tarrant-democratic-precinct-chairs',
      'tx-dallas-republican-precinct-chairs',
      'tx-grayson-republican-precinct-chairs',
      'tx-hays-republican-precinct-chairs',
    ]);
  });

  it('extracts Tarrant Google Sheet CSV link and parses sitting chairs without PII', () => {
    const html = `<html><head><title>Precinct Chair Lookup - Tarrant County Democratic Party</title></head><body>
      <a href="https://docs.google.com/spreadsheets/d/1QsYjIowzU4a6d0TlXYtOEhJZ_EEOcNp3TBDUuOLbEAs/edit?gid=0#gid=0">Sheet</a>
    </body></html>`;
    const lookup = extractTarrantSheetCsvUrl(html);
    expect(lookup?.kind).toBe('ok');

    const lines = [
      ',Name,Email Address,Phone Number,US Rep',
      ...Array.from({ length: 20 }, (_, i) => {
        const pct = String(1001 + i);
        if (i === 1) return `${pct},Open,,,12`;
        return `${pct},Sample Person ${String.fromCharCode(65 + i)},p${String(i)}@example.com,555-555-01${String(i).padStart(2, '0')},12`;
      }),
      ',Nbr of Zero Pcts,,,',
    ].join('\n');

    const res = parseTarrantDemocraticChairsCsv(
      lines,
      'https://docs.google.com/sheet',
      '2026-12-22',
    );
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(19);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.rows[0]?.seat).toBe('1001');
    expect(res.rows[0]?.quote).not.toContain('example.com');
  });

  it('extracts Dallas GOP PDF link and strips email and phone columns', () => {
    const html = `<html><head><title>Current Precinct Chairs - Dallas County Republican Party</title></head><body>
      <nav><a href="https://dallasgop.org/wp-content/uploads/2024/06/2021-PRECINCTS.pdf">Map</a></nav>
      <article><a href="https://dallasgop.org/wp-content/uploads/2026/08/Chairs-Final.pdf">Download</a></article>
    </body></html>`;
    const lookup = extractDallasGopPdfUrl(html);
    expect(lookup).toEqual({
      kind: 'ok',
      pdfUrl: 'https://dallasgop.org/wp-content/uploads/2026/08/Chairs-Final.pdf',
    });

    const text = [
      'PRECINCT NAME EMAIL NUMBER',
      ...Array.from(
        { length: 22 },
        (_, i) =>
          `${String(1001 + i)} ALEX SAMPLE${String.fromCharCode(65 + i)} user${String(i)}@example.com 555-555-01${String(i).padStart(2, '0')}`,
      ),
    ].join('\n');

    const res = parseDallasRepublicanChairsText(
      text,
      'https://dallasgop.org/wp-content/uploads/2026/08/Chairs-Final.pdf',
      '2026-12-22',
    );
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(22);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.rows[0]?.holder?.full).toBe('ALEX SAMPLEA');
  });

  it('parses Grayson GOP table on the 2026 primary map and skips officers and vacancies', () => {
    const rows = [
      '<tr><th>Precinct</th><th>NAME</th></tr>',
      '<tr><td>Chair</td><td>Officer One</td></tr>',
      ...Array.from({ length: 12 }, (_, i) => {
        const pct = String(101 + i);
        if (i === 3) return `<tr><td>${pct}</td><td>Vacant</td></tr>`;
        return `<tr><td>${pct}</td><td>Jordan Test${String.fromCharCode(65 + i)}</td></tr>`;
      }),
    ].join('');
    const html = `<html><head><title>Grayson County Precinct Chairs - Grayson County Republican Party</title></head><body><table>${rows}</table></body></html>`;
    const res = parseGraysonRepublicanChairs(html, '2026-12-22');
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(11);
    const first = res.rows[0];
    expect(first).toBeDefined();
    if (!first) return;
    expect(first.seat).toBe('0101');
    expect(txBatch6Title(first.unit.name, first.officeTitle ?? '', first.seat)).toBe(
      'Grayson County Republican Party Precinct Chair, Precinct 0101',
    );
    expect(
      txBatch6District({
        directory: 'tx-grayson-republican-precinct-chairs',
        seat: '0101',
      } as Parameters<typeof txBatch6District>[0]),
    ).toBe('precinct:TX:48181:1810101');
    const saved = directoryHolderOf(first);
    expect(saved).not.toBeNull();
    if (!saved) return;
    const graysonUnits = [
      {
        source_key: 'party:TX:48181:republican',
        state: 'TX',
        kind: 'party' as const,
        name: 'Grayson County Republican Party',
      },
    ];
    expect(txBatch6Unit(saved, graysonUnits, '2026-12-29')).toBe('party:TX:48181:republican');
    expect(txBatch6Unit(saved, graysonUnits, '2026-12-30')).toBeNull();
    expect(txBatch6Unit(saved, graysonUnits, '2026-12-30', true)).toBe('party:TX:48181:republican');
    expect(txBatch6Unit(saved, graysonUnits, '2027-02-20', true)).toBe('party:TX:48181:republican');
    expect(txBatch6Unit(saved, graysonUnits, '2027-02-21', true)).toBeNull();
  });

  it('parses Hays GOP precinct chair cards and skips vacant cards', () => {
    const cards = Array.from({ length: 22 }, (_, i) => {
      const pct = String(120 + i);
      if (i % 2 === 1) {
        return `<div class="precinct-chair-card"><h4>Precinct ${pct}</h4><p><strong>Vacant</strong></p></div>`;
      }
      return `<div class="precinct-chair-card"><h4>Precinct ${pct}</h4><p><strong>Casey Sample${String.fromCharCode(65 + i)}</strong></p></div>`;
    }).join('');
    const html = `<html><head><title>Precinct Chairs - Hays County GOP</title></head><body>${cards}</body></html>`;
    const res = parseHaysRepublicanChairs(html, '2026-12-22');
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(11);
    expect(res.counts.droppedContact).toBe(0);
  });
});

import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { DirectoryHolder } from '../../stages/local/state.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  WA_LD38_DEMOCRATIC_PCOS,
  ld38SheetCsvUrl,
  parseLd38PcoCsv,
  waBatch3Period,
  waBatch3Title,
  waBatch3Unit,
} from './wa-party-batch3.ts';

describe('Washington party batch 3 (Snohomish 38th LD Democratic PCOs)', () => {
  it('uses the canonical www.38thlddemocrats.com address and host', () => {
    expect(WA_LD38_DEMOCRATIC_PCOS.url).toBe('https://www.38thlddemocrats.com/pco');
    expect(WA_LD38_DEMOCRATIC_PCOS.hosts).toEqual(['www.38thlddemocrats.com', 'docs.google.com']);
  });

  it('parses the redacted 38th LD PCO CSV fixture cleanly', async () => {
    const { bytes, meta } = await readSavedSample(
      join(import.meta.dirname, '__fixtures__', 'wa-snohomish-ld38-democratic-pcos.csv'),
    );
    const read = parseLd38PcoCsv(new TextDecoder().decode(bytes), meta.url, '2026-12-27');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['COHO', 'Alex Example'],
      ['EVERETT 1', 'Jordan Sample'],
      ['MARYSVILLE 4', 'Taylor Placeholder'],
    ]);
  });

  it('validates the 2026-2028 PCO term window', () => {
    expect(waBatch3Period('2026-12-22')).toBe(true);
    expect(waBatch3Period('2026-11-30')).toBe(false);
    expect(waBatch3Period('2028-12-01')).toBe(false);
  });

  it('resolves the published spreadsheet CSV export URL and refuses terms links', () => {
    const landing = `<html><head><title>Precinct Committee Officers (PCO) — 38th Legislative District Democrats</title></head><body>
      <a href="https://docs.google.com/spreadsheets/u/2/d/e/2PACX-example-id/pubhtml">PCO List</a>
    </body></html>`;
    expect(ld38SheetCsvUrl(landing)).toEqual({
      kind: 'ok',
      pubUrl: 'https://docs.google.com/spreadsheets/u/2/d/e/2PACX-example-id/pubhtml',
      csvUrl: 'https://docs.google.com/spreadsheets/u/2/d/e/2PACX-example-id/pub?output=csv',
    });
    expect(
      ld38SheetCsvUrl(landing.replace('</body>', '<a href="/terms">Terms of Use</a></body>')),
    ).toEqual({ kind: 'refused' });
    expect(
      ld38SheetCsvUrl('<html><head><title>Wrong</title></head><body></body></html>'),
    ).toBeNull();
  });

  it('parses the CSV roster, skips blanks/vacancies/duplicates, and resolves placement helpers', () => {
    const blankPrecincts = Array.from({ length: 48 }, (_, i) => `,,EVERETT ${String(20 + i)}`);
    const csv = [
      'LastName,FirstName,Precinct',
      'Sample,Alex,COHO',
      'Example,Jordan,EVERETT 12',
      ',,EVERETT 13',
      'Vacant,Seat,EVERETT 14',
      'Duplicate,Holder,EVERETT 15',
      'Duplicate,Holder,EVERETT 16',
      ...blankPrecincts,
    ].join('\n');
    const pubUrl = 'https://docs.google.com/spreadsheets/u/2/d/e/2PACX-example-id/pubhtml';
    const read = parseLd38PcoCsv(csv, pubUrl, '2026-12-22');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(WA_LD38_DEMOCRATIC_PCOS.key);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(2);
    expect(read.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['COHO', 'Alex Sample'],
      ['EVERETT 12', 'Jordan Example'],
    ]);

    const first = read.rows[0];
    expect(first?.holder).toBeTruthy();
    if (!first?.holder) return;
    expect(waBatch3Title(first.unit.name, first.officeTitle ?? '', first.seat)).toBe(
      'Snohomish County Democratic Party Precinct Committee Officer, Precinct COHO',
    );
    const holder: DirectoryHolder = {
      directory: WA_LD38_DEMOCRATIC_PCOS.key,
      unit_name: first.unit.name,
      unit_kind: null,
      office_title: first.officeTitle,
      body_name: null,
      seat: first.seat,
      name: first.holder.full,
      first: first.holder.first,
      middle: first.holder.middle,
      last: first.holder.last,
      suffix: first.holder.suffix,
      role: null,
      roster_party: 'democratic',
      term_start: null,
      term_end: null,
      term_years: null,
      body_size: null,
      meeting_schedule: null,
      unit_site: null,
      body_page: WA_LD38_DEMOCRATIC_PCOS.url,
      source_url: pubUrl,
      quote: first.quote,
      read_on: '2026-12-22',
    };
    expect(
      waBatch3Unit(
        holder,
        [
          {
            source_key: 'party:WA:53061:democratic',
            kind: 'party',
            state: 'WA',
            name: 'Snohomish County Democratic Party',
          },
        ],
        '2026-12-22',
      ),
    ).toBe('party:WA:53061:democratic');

    // Rejects unexpected CSV columns (e.g., if an Email column is added).
    expect(
      parseLd38PcoCsv(
        'LastName,FirstName,Precinct,Email\nSample,Alex,COHO,a@b.org',
        pubUrl,
        '2026-12-22',
      ).kind,
    ).toBe('format');
  });
});

import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  MT_PRECINCT_COMMITTEE_SOURCES,
  SOURCE_IDS,
  mtPrecinctCommitteePeriod,
  normalizeMtPrecinctSeat,
  parseCarbonMtPostsJson,
  parseCascadeMtNoticePages,
  parseFergusMtPages,
  parseFlatheadMtPages,
  parseRavalliMtPrimaryLines,
} from './mt-precinct-committee.ts';
import type { PdfItem } from './va.ts';

const DAY = '2026-12-27';

const item = (str: string, x: number, y: number): PdfItem => ({ str, x, y, width: 0 });

describe('Montana five-county precinct committee readers', () => {
  it('registers SOURCE_IDS, validates period bounds, and normalizes precinct codes', () => {
    expect(MT_PRECINCT_COMMITTEE_SOURCES.map((s) => s.key)).toEqual([...SOURCE_IDS]);
    expect(mtPrecinctCommitteePeriod('2026-06-02')).toBe(true);
    expect(mtPrecinctCommitteePeriod('2026-12-27')).toBe(true);
    expect(mtPrecinctCommitteePeriod('2026-06-01')).toBe(false);
    expect(mtPrecinctCommitteePeriod('2028-07-01')).toBe(false);

    expect(normalizeMtPrecinctSeat('01')).toBe('Precinct 1');
    expect(normalizeMtPrecinctSeat('PRECINCT 02')).toBe('Precinct 2');
    expect(normalizeMtPrecinctSeat('19A')).toBe('Precinct 19A');
    expect(normalizeMtPrecinctSeat('Pct. 55')).toBe('Precinct 55');
  });

  it('parses Flathead sole filers by x-coordinate, holds contested seats open, and strips all contact PII', () => {
    const page1: PdfItem[] = [
      item('2026 Flathead County Precinct Committee People', 487, 720),
      item('2026 Precinct Committee People Positions', 43, 690),
      item('First Name', 293, 690),
      item('Last Name', 389, 690),
      item('Mailing Address', 498, 690),
      item('Email', 905, 690),
      item('Phone', 1041, 690),
      // Sole Republican Committeeman filer in Precinct 1 (with PII at x >= 490)
      item('Alex', 309, 662),
      item('Example', 400, 662),
      item('123 Private Rd', 507, 662),
      item('Kalispell', 633, 662),
      item('MT', 711, 662),
      item('59901', 767, 662),
      item('alex@example.invalid', 861, 662),
      item('406-555-0100', 1023, 662),
      item('Republican Precinct 1 - Committeeman', 53, 649),
      // Sole Democratic Committeewoman filer in Precinct 1
      item('Jordan', 305, 606),
      item('Sample', 398, 606),
      item('PO Box 100 Sample', 507, 606),
      item('jordan@example.invalid', 877, 606),
      item('406-555-0199', 1023, 606),
      item('Democrat Precinct 1 - Committeewoman', 49, 592),
      // Contested Republican Committeeman in Precinct 5 (2 filers -> held open!)
      item('Casey', 305, 436),
      item('Rivalone', 400, 436),
      item('Republican Precinct 5 - Committeeman', 53, 422),
      item('Riley', 305, 407),
      item('Rivaltwo', 400, 407),
    ];

    const read = parseFlatheadMtPages(
      [page1],
      'https://flatheadcounty.gov/download_file/view/aca75d39-484a-448a-88ac-98f82d29b1a0/1951',
      DAY,
    );
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.counts.unread).toBe(1);
    expect(read.rows.map((r) => [r.party, r.seat, r.officeTitle, r.holder?.full])).toEqual([
      ['democratic', 'Precinct 1', 'Precinct Committee Representative (Female)', 'Jordan Sample'],
      ['republican', 'Precinct 1', 'Precinct Committee Representative (Male)', 'Alex Example'],
    ]);
    const serialized = JSON.stringify(read.rows);
    for (const pii of [
      '123 Private Rd',
      'PO Box 100 Sample',
      '59901',
      'example.invalid',
      '406-555',
      'Rivalone',
      'Rivaltwo',
    ]) {
      expect(serialized).not.toContain(pii);
    }
  });

  it('parses Cascade cancelation notices by x-coordinate for single-column Committeeman vs Committeewoman rows', () => {
    const demPage: PdfItem[] = [
      item('Cascade County Democrats of Montana', 36, 600),
      item('RE: Primary Election Cancelation Notice – Committeeman & Committeewoman', 36, 555),
      item('Committeeman', 72, 474),
      item('Committeewoman', 180, 474),
      item('19A', 36, 459),
      item('Alex Example', 72, 459),
      item('19B', 36, 447),
      item('Jordan Sample', 180, 447),
      item('20B', 36, 432),
      item('Casey Male', 72, 432),
      item('Morgan Female', 180, 432),
      item('In accordance with 13-38-201 (4) MCA.', 36, 300),
    ];
    const rows = parseCascadeMtNoticePages(
      [demPage],
      'democratic',
      'https://cascadecountymt.gov/DocumentCenter/View/7773',
      DAY,
    );
    expect(rows).not.toBeNull();
    expect(rows?.map((r) => [r.seat, r.officeTitle, r.holder?.full])).toEqual([
      ['Precinct 19A', 'Precinct Committee Representative (Male)', 'Alex Example'],
      ['Precinct 19B', 'Precinct Committee Representative (Female)', 'Jordan Sample'],
      ['Precinct 20B', 'Precinct Committee Representative (Male)', 'Casey Male'],
      ['Precinct 20B', 'Precinct Committee Representative (Female)', 'Morgan Female'],
    ]);
  });

  it('parses the redacted Ravalli primary summary fixture with normalized precinct seats', async () => {
    const { bytes, meta } = await readSavedSample(
      join(import.meta.dirname, '__fixtures__', 'mt-ravalli-precinct-committee.txt'),
    );
    const lines = new TextDecoder().decode(bytes).split('\n');
    const read = parseRavalliMtPrimaryLines(lines, meta.url, DAY);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows.map((r) => [r.seat, r.officeTitle, r.holder?.full])).toEqual([
      ['Precinct 1', 'Precinct Committee Representative (Male)', 'Alex Example'],
      ['Precinct 2', 'Precinct Committee Representative (Female)', 'Morgan Sample'],
      ['Precinct 7', 'Precinct Committee Representative (Male)', 'Taylor Example, Sr.'],
    ]);
  });

  it('parses Fergus elected rosters by x-coordinate across male-only, female-only, and paired rows', () => {
    const page1: PdfItem[] = [
      item('Precinct Committee REPUBLICAN- ELECTED', 117, 700),
      item('PRECINCT', 150, 670),
      item('COMMITTEEMAN', 271, 670),
      item('COMMITTEEWOMAN', 431, 670),
      item('2', 170, 640),
      item('ALEX EXAMPLE', 251, 640),
      item('JORDAN EXAMPLE', 416, 640),
      item('6', 170, 610),
      item('MORGAN WOMANONLY', 425, 610),
      item('11', 166, 580),
      item('CASEY MANONLY', 259, 580),
    ];
    const rows = parseFergusMtPages(
      [page1],
      'republican',
      'https://fergusmt.gov/images/elections/26.RepsElectionPeople.pdf',
      DAY,
    );
    expect(rows).not.toBeNull();
    expect(rows?.map((r) => [r.seat, r.officeTitle, r.holder?.full])).toEqual([
      ['Precinct 2', 'Precinct Committee Representative (Male)', 'Alex Example'],
      ['Precinct 2', 'Precinct Committee Representative (Female)', 'Jordan Example'],
      ['Precinct 6', 'Precinct Committee Representative (Female)', 'Morgan Womanonly'],
      ['Precinct 11', 'Precinct Committee Representative (Male)', 'Casey Manonly'],
    ]);
  });

  it('parses the redacted Carbon WordPress posts fixture, dropping withdrawals and contested races', async () => {
    const { bytes, meta } = await readSavedSample(
      join(import.meta.dirname, '__fixtures__', 'mt-carbon-precinct-committee.json'),
    );
    const json = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    const read = parseCarbonMtPostsJson(json, meta.url, DAY);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.unread).toBe(1);
    expect(read.rows.map((r) => [r.seat, r.officeTitle, r.holder?.full])).toEqual([
      ['Precinct 16', 'Precinct Committee Representative (Female)', 'Carla Example'],
      ['Precinct 3', 'Precinct Committee Representative (Male)', 'William L Sample II'],
      ['Precinct 8', 'Precinct Committee Representative (Male)', 'Taylor Soleafter'],
    ]);
  });
});

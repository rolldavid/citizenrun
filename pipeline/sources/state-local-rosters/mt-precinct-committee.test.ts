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
      { str: '2026 Flathead County Precinct Committee People', x: 487, y: 720 },
      { str: '2026 Precinct Committee People Positions', x: 43, y: 690 },
      { str: 'First Name', x: 293, y: 690 },
      { str: 'Last Name', x: 389, y: 690 },
      { str: 'Mailing Address', x: 498, y: 690 },
      { str: 'Email', x: 905, y: 690 },
      { str: 'Phone', x: 1041, y: 690 },
      // Sole Republican Committeeman filer in Precinct 1 (with PII at x >= 490)
      { str: 'Alex', x: 309, y: 662 },
      { str: 'Example', x: 400, y: 662 },
      { str: '123 Private Rd', x: 507, y: 662 },
      { str: 'Kalispell', x: 633, y: 662 },
      { str: 'MT', x: 711, y: 662 },
      { str: '59901', x: 767, y: 662 },
      { str: 'alex@example.invalid', x: 861, y: 662 },
      { str: '406-555-0100', x: 1023, y: 662 },
      { str: 'Republican Precinct 1 - Committeeman', x: 53, y: 649 },
      // Sole Democratic Committeewoman filer in Precinct 1
      { str: 'Jordan', x: 305, y: 606 },
      { str: 'Sample', x: 398, y: 606 },
      { str: 'PO Box 100 Sample', x: 507, y: 606 },
      { str: 'jordan@example.invalid', x: 877, y: 606 },
      { str: '406-555-0199', x: 1023, y: 606 },
      { str: 'Democrat Precinct 1 - Committeewoman', x: 49, y: 592 },
      // Contested Republican Committeeman in Precinct 5 (2 filers -> held open!)
      { str: 'Casey', x: 305, y: 436 },
      { str: 'Rivalone', x: 400, y: 436 },
      { str: 'Republican Precinct 5 - Committeeman', x: 53, y: 422 },
      { str: 'Riley', x: 305, y: 407 },
      { str: 'Rivaltwo', x: 400, y: 407 },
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
      { str: 'Cascade County Democrats of Montana', x: 36, y: 600 },
      {
        str: 'RE: Primary Election Cancelation Notice – Committeeman & Committeewoman',
        x: 36,
        y: 555,
      },
      { str: 'Committeeman', x: 72, y: 474 },
      { str: 'Committeewoman', x: 180, y: 474 },
      { str: '19A', x: 36, y: 459 },
      { str: 'Alex Example', x: 72, y: 459 },
      { str: '19B', x: 36, y: 447 },
      { str: 'Jordan Sample', x: 180, y: 447 },
      { str: '20B', x: 36, y: 432 },
      { str: 'Casey Male', x: 72, y: 432 },
      { str: 'Morgan Female', x: 180, y: 432 },
      { str: 'In accordance with 13-38-201 (4) MCA.', x: 36, y: 300 },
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
      { str: 'Precinct Committee REPUBLICAN- ELECTED', x: 117, y: 700 },
      { str: 'PRECINCT', x: 150, y: 670 },
      { str: 'COMMITTEEMAN', x: 271, y: 670 },
      { str: 'COMMITTEEWOMAN', x: 431, y: 670 },
      { str: '2', x: 170, y: 640 },
      { str: 'ALEX EXAMPLE', x: 251, y: 640 },
      { str: 'JORDAN EXAMPLE', x: 416, y: 640 },
      { str: '6', x: 170, y: 610 },
      { str: 'MORGAN WOMANONLY', x: 425, y: 610 },
      { str: '11', x: 166, y: 580 },
      { str: 'CASEY MANONLY', x: 259, y: 580 },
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

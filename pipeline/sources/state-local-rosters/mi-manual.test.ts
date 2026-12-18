import { describe, expect, it } from 'vitest';
import {
  MI_MANUAL,
  michiganWinnerOffice,
  readMichiganElectionPages,
  readMichiganManual,
} from './mi-manual.ts';
import type { PdfItem } from './va.ts';
import type { RunContext } from '../../lib/runner.ts';

const day = '2026-12-17';
const item = (x: number, y: number, str: string): PdfItem => ({ x, y, str, width: 10 });

function pages() {
  const doc: PdfItem[][] = Array.from({ length: 17 }, () => []);
  doc[0] = [
    item(66, 612, 'COUNTY OFFICERS ELECTED IN NOVEMBER 2024'),
    item(61, 597, 'County'),
    item(61, 579, 'Alcona'),
    item(176, 581, 'Board of Commissioners –'),
    item(280, 581, 'Alex Example, Sam Sample'),
    item(176, 570, 'Road Commissioner –'),
    item(261, 570, 'Taylor Sample'),
    item(176, 560, 'Sheriff –'),
    item(240, 560, 'Example'),
    item(215, 560, 'Alex'),
    item(176, 550, 'Clerk –'),
    item(206, 550, 'Casey Example'),
    item(176, 540, 'Register of Deeds –'),
    item(260, 540, 'Casey Example'),
    item(61, 490, 'Fixture'),
    item(176, 492, 'County Executive –'),
    item(263, 492, 'Robin Example, Jr.'),
    item(176, 480, 'Sheriff –'),
    item(215, 480, 'Sam Sample'),
    item(176, 470, 'Water Resources Commissioner –'),
    item(305, 470, 'Taylor Sample'),
  ];
  for (let n = 0; n < 80; n++) {
    const county = 'Sample' + String.fromCharCode(65 + Math.floor(n / 26), 65 + (n % 26));
    const y = 595 - 90 * (n % 6);
    doc[1 + Math.floor(n / 6)]?.push(
      item(61, y, county),
      item(176, y - 22, 'Sheriff –'),
      item(217, y - 22, 'Robin Sample'),
    );
  }
  doc[16] = [
    item(61, 595, 'Wexford'),
    item(176, 566, 'Clerk –'),
    item(208, 566, 'Pat Sample'),
    item(87, 391, 'Election results as reported by the counties.'),
  ];
  return doc;
}

function evidence() {
  const result = readMichiganElectionPages(pages(), day);
  if (result.kind !== 'ok') throw Error('Missing evidence');
  return result.winners;
}

describe('Michigan Manual county election evidence', () => {
  it('preserves the election month and county across adjacent sections without claiming an incumbent', () => {
    const entries = evidence();
    expect(entries).toHaveLength(87);
    expect(entries[0]).toEqual({
      state: 'MI',
      county: 'Alcona County',
      officeTitle: 'Sheriff',
      winner: 'Alex Example',
      electionMonth: '2024-11',
      readOn: day,
      quote: 'Sheriff – Alex Example',
      sourceUrl: MI_MANUAL.url + '#page=1',
      possibleCombinedOffice: false,
    });
    expect(entries[3]).toMatchObject({
      county: 'Fixture County',
      officeTitle: 'County Executive',
      winner: 'Robin Example, Jr.',
    });
    expect(entries[4]).toMatchObject({ county: 'Fixture County', winner: 'Sam Sample' });
    expect(entries.at(-1)).toMatchObject({
      county: 'Wexford County',
      sourceUrl: MI_MANUAL.url + '#page=17',
    });
    expect(readMichiganElectionPages(pages(), '2027-01-01')).toMatchObject({
      kind: 'ok',
      winners: expect.arrayContaining([expect.objectContaining({ electionMonth: '2024-11' })]),
    });
  });
  it('requires one exact existing seat and withholds potential combined offices', () => {
    const [sheriff, clerk, deeds, executive, , water] = evidence();
    if (!sheriff || !clerk || !deeds || !executive || !water) throw Error('Missing fixture');
    const office = {
      state: 'MI',
      county: 'Alcona County',
      title: 'Alcona County Sheriff',
      slug: 'sheriff',
      seats: 1,
      placeholder: false,
    };
    expect(michiganWinnerOffice(sheriff, [office])).toBe('sheriff');
    expect(
      michiganWinnerOffice({ ...sheriff, officeTitle: 'Prosecuting Attorney' }, [
        { ...office, title: 'Alcona County Prosecuting Attorney' },
      ]),
    ).toBeNull();
    for (const change of [
      { state: 'WI' },
      { county: 'Fixture County' },
      { title: 'Fixture County Sheriff' },
      { seats: 2 },
      { placeholder: true },
    ])
      expect(michiganWinnerOffice(sheriff, [{ ...office, ...change }])).toBeNull();
    expect(michiganWinnerOffice(sheriff, [office, { ...office, slug: 'other' }])).toBeNull();
    for (const entry of [clerk, deeds]) {
      expect(entry.possibleCombinedOffice).toBe(true);
      expect(
        michiganWinnerOffice(entry, [{ ...office, title: 'Alcona County ' + entry.officeTitle }]),
      ).toBeNull();
    }
    const other = {
      ...office,
      county: 'Fixture County',
      slug: 'executive',
      title: 'Fixture County Executive',
    };
    expect(michiganWinnerOffice(executive, [other])).toBe('executive');
    expect(
      michiganWinnerOffice(water, [{ ...other, title: 'Fixture County Drain Commissioner' }]),
    ).toBeNull();
  });
  it('rejects missing headings, duplicated roles, unreadable winners and contact details', () => {
    for (const raw of [
      'Vacant Office',
      'Robin Sample 555',
      'Sam Example, Taylor Sample',
      'Sample',
      'Casey Example @invalid',
    ]) {
      const doc = pages();
      doc[0]?.push(item(176, 525, 'Treasurer –'), item(215, 525, raw));
      expect(readMichiganElectionPages(doc, day)).toEqual({ kind: 'format' });
    }
    for (const remove of [
      'Alcona',
      'Fixture',
      'COUNTY OFFICERS ELECTED IN NOVEMBER 2024',
      'Election results as reported by the counties.',
    ])
      expect(
        readMichiganElectionPages(
          pages().map((page) => page.filter((t) => t.str !== remove)),
          day,
        ).kind,
      ).toBe('format');
    const doc = pages();
    doc[0]?.push(item(176, 525, 'Sheriff –'), item(215, 525, 'Blake Sample'));
    expect(readMichiganElectionPages(doc, day).kind).toBe('format');
    expect(readMichiganElectionPages(pages().slice(0, -1), day).kind).toBe('format');
  });
  it('fails closed before parsing a changed document', async () => {
    const context = {
      today: day,
      fetcher: {
        fetch: () => Promise.resolve({ kind: 'ok', finalUrl: MI_MANUAL.url, cacheKey: 'fixture' }),
      },
      bucket: { getBytes: () => Promise.resolve(new Uint8Array([1])) },
    } as unknown as RunContext;
    expect(await readMichiganManual(context)).toEqual({ kind: 'format' });
  });
});

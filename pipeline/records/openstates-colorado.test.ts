import { describe, expect, it } from 'vitest';
import { coloradoVersionDates } from './openstates-colorado.ts';
import { textChangedOn } from './versions.ts';

const sha = '1'.repeat(64);
const url = 'https://leg.colorado.gov/bills/hb24-1901';
const notes = [
  'Signed Act (05/30/2024)',
  'Final Act (05/16/2024)',
  'Rerevised (05/06/2024)',
  'Revised (05/04/2024)',
  'Reengrossed (04/24/2024)',
  'Engrossed (04/23/2024)',
  'Introduced (01/10/2024)',
  'PA2 (05/01/2024)',
  'PA1 (02/29/2024)',
  'Committee Amendment',
];
function versions(input: readonly string[]) {
  return input.map((note) => ({ date: '', note }));
}
const bill = {
  session: '2024A',
  identifier: 'HB 24-1901',
  bodyKey: 'co-house',
  sourceUrl: url,
  sources: [url],
  versions: versions(notes),
  votes: ['2024-04-24', '2024-05-06'],
  today: '2026-12-01',
  basis: 'abstract',
  summarySha: sha,
  textSha: sha,
};
describe('Colorado historical Open States version notes', () => {
  it('keeps the complete original chronology and treats the signed text as later', () => {
    const result = coloradoVersionDates(bill);
    expect(result?.map((v) => v.note)).toEqual([6, 8, 5, 4, 7, 3, 2, 1, 0].map((i) => notes[i]));
    expect(result?.[1]?.date).toBe('2024-02-29');
    expect(textChangedOn(result ?? [])).toBe('2024-05-30');
    expect(coloradoVersionDates({ ...bill, versions: [...bill.versions].reverse() })).toEqual(
      result,
    );
  });
  it('accepts an unamended Senate bill with all official stages', () => {
    const senate = 'https://leg.colorado.gov/bills/sb24-012';
    expect(
      coloradoVersionDates({
        ...bill,
        identifier: 'SB 24-012',
        bodyKey: 'co-senate',
        sourceUrl: senate,
        sources: [senate],
        versions: bill.versions.slice(0, 7),
      }),
    ).toHaveLength(7);
  });
  it('computes 2026 and 2027 regular session years without hardcoding 2023-2025', () => {
    for (const [session, yy, year] of [
      ['2026A', '26', '2026'],
      ['2027A', '27', '2027'],
    ] as const) {
      const sUrl = `https://leg.colorado.gov/bills/sb${yy}-012`;
      const sNotes = notes.slice(0, 7).map((note) => note.replaceAll('2024', year));
      expect(
        coloradoVersionDates({
          ...bill,
          session,
          identifier: `SB ${yy}-012`,
          bodyKey: 'co-senate',
          sourceUrl: sUrl,
          sources: [sUrl],
          versions: versions(sNotes),
          votes: [`${year}-04-24`, `${year}-05-06`],
          today: `${year}-12-01`,
        }),
      ).toHaveLength(7);
    }
  });
  it('holds missing amendment dates, missing stages, ambiguous dates and revisions', () => {
    for (const replacement of [
      notes.filter((n) => !n.startsWith('PA')),
      notes.filter((n) => !n.startsWith('PA1')),
      notes.filter((n) => !n.startsWith('Reengrossed')),
      notes.slice(1),
      ['Introduced (01/09/2024)', ...notes],
      ['Modified (05/29/2024)', ...notes],
      ['Committee Amendment', ...notes],
      ...[
        ['PA1 (02/29/2024)', 'PA1'],
        ['02/29/2024', '02/30/2024'],
        ['05/16/2024', '05/06/2024'],
        ['05/16/2024', '05/16/2023'],
        ['05/01/2024', '04/23/2024'],
        ['05/01/2024', '02/01/2024'],
        ['05/01/2024', '05/07/2024'],
        ['Revised', 'Revised A'],
        ['Introduced', 'Introduced/Modified'],
        ['Introduced', 'Introduced on'],
        ['05/06/2024', '05/03/2024'],
      ].map(([a, b]) => notes.map((note) => note.replace(a ?? '', b ?? ''))),
    ])
      expect(coloradoVersionDates({ ...bill, versions: versions(replacement) })).toBeNull();
    for (const date of ['2024', '2024-05-30', 'bad'])
      expect(
        coloradoVersionDates({ ...bill, versions: bill.versions.map((r) => ({ ...r, date })) }),
      ).toBeNull();
  });
  it('requires the exact session, official source, chamber, abstract hash and historical votes', () => {
    for (const patch of [
      { session: '2024B' },
      { session: '2025A' },
      { session: '2026A' },
      { identifier: 'HCR 24-1901' },
      { bodyKey: 'co-senate' },
      { sources: [url, url + '0'] },
      { sources: [] },
      { sourceUrl: null },
      { sourceUrl: url + '?other=1' },
      { sourceUrl: url.replace('gov', 'gov.example.org') },
      { textSha: '0'.repeat(64) },
      { summarySha: null },
      { summarySha: 'invalid', textSha: 'invalid' },
      { basis: 'title' },
      { basis: 'whole' },
      { today: '2024-05-29' },
      { votes: [] },
      { votes: ['2024-01-09'] },
      { votes: [...bill.votes, '2024-05-30'] },
      { votes: ['2024-04-31'] },
    ])
      expect(coloradoVersionDates({ ...bill, ...patch })).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import { ballotLineOf } from '../ops/office-coverage/report/adapt.ts';
import { loadFormsLibrary } from '../stages/s12-forms.ts';
import { entryRows } from './collect.ts';

const base = 'https://elections.ny.gov/system/files/documents/2023/';
const samples = [
  [
    'ny-designating-petition',
    '07/designatingpetition.pdf',
    'df3f85c352a7465dd97f15f34475ec14434ac995a954aa97d22dabd41a5507fa',
  ],
  [
    'ny-opportunity-to-ballot-petition',
    '10/sample-opportunity-to-ballot-petition.pdf',
    '8ff9060c0ee28b64d0c3b6ee4804ba688546f95273849ce00832c29a3784b6f7',
  ],
  [
    'ny-petition-cover-sheet',
    '11/coversheetdesignatingindependentcombined.pdf',
    '41b233597d19f38454201949e534d61c0dc5ae6d17de87f1273868d380766ad8',
  ],
] as const;

describe('New York State Board of Elections petition samples', async () => {
  const { entries } = await loadFormsLibrary('NY');
  const rows = samples.flatMap(([id]) => {
    const entry = entries.find((e) => e.id === id);
    if (!entry) throw new Error('missing petition sample');
    return entryRows('NY', entry).map((row) => ({ ...row, id }));
  });
  const matches = (type: string, line: string | null) =>
    rows
      .filter(
        (row) =>
          (row.officeTypeId === null || row.officeTypeId === type) &&
          (row.ballotLine === null || row.ballotLine === line),
      )
      .map((row) => row.id);

  it('retains three reviewed originals for hand completion with separate applicability keys', () => {
    for (const [id, path, sha] of samples) {
      expect(entries.find((e) => e.id === id)).toMatchObject({
        source_url: base + path,
        reviewed_sha256: sha,
        field_map: null,
        jurisdiction_key: null,
      });
      const urls = rows.filter((row) => row.id === id).map((row) => row.sourceUrl);
      expect(new Set(urls)).toEqual(new Set([base + path]));
    }
    expect(new Set(rows.map((r) => r.sourceKey)).size).toBe(rows.length);
    expect(rows.every((r) => r.officeTypeId && r.ballotLine)).toBe(true);
  });

  it.each([
    'us-house',
    'state-senate',
    'state-house',
    'county-clerk',
    'township-board',
    'township-officer',
  ])('separates party, write-in and independent routes for %s', (type) => {
    for (const party of ['democratic', 'republican', 'conservative', 'working_families']) {
      expect(matches(type, ballotLineOf('party_primary', party))).toEqual([
        'ny-designating-petition',
        'ny-petition-cover-sheet',
      ]);
      expect(matches(type, ballotLineOf('write_in', party))).toEqual([
        'ny-opportunity-to-ballot-petition',
      ]);
    }
    expect(matches(type, 'independent')).toEqual(['ny-petition-cover-sheet']);
    expect(matches(type, 'party:other')).toEqual([]);
    expect(matches(type, null)).toEqual([]);
  });

  it('holds village and committee independent routes, judicial write-ins and unrelated offices', () => {
    for (const type of ['mayor', 'city-council', 'party-precinct-committee']) {
      expect(matches(type, 'independent')).toEqual([]);
      expect(matches(type, 'party:democratic')).toEqual(['ny-designating-petition']);
    }
    expect(matches('trial-judge', 'write_in')).toEqual([]);
    for (const type of ['school-board', 'fire-district-board', 'special-district-other']) {
      for (const line of [null, 'party:democratic', 'write_in', 'independent'])
        expect(matches(type, line)).toEqual([]);
    }
  });

  it('keeps the conditional cover sheet separate from petitions or declarations', () => {
    expect(entries.find((e) => e.id === 'ny-petition-cover-sheet')).toMatchObject({
      kind: 'other',
      title: expect.stringContaining('10 or more pages'),
    });
  });
});

import { describe, it, expect } from 'vitest';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import {
  manhattanDirectory,
  manhattanPresentation,
  reconcileManhattan,
  reviewManhattan,
} from './ny-manhattan-review.ts';
const title = '2025 Manhattan County Committee Full - Google Drive';
const source =
  'https://docs.google.com/spreadsheets/d/e/2PACX-1vQizPiW0QObjlhMr4yEql1JnFbNPDGKTo3PLcrCt1MEcHzInjD9Dc0dBeBSLUb9Zq7jqKoK7aWjEzrc/pubhtml';
const url = source + '?gid=1207831823&single=true';
const units = [
  { ad: '61', ed: '001', county: '36061', on_map: true, combined_into: null },
  { ad: '62', ed: '001', county: '36061', on_map: true, combined_into: null },
];
function tab(input: string[][]) {
  return (
    '<title>' +
    title +
    '</title><table><tr><th></th></tr><tr><td>ED</td><td>AD</td><td>Full Name</td><td>Part</td></tr>' +
    input.map((t) => '<tr><td>' + t.join('</td><td>') + '</td></tr>').join('') +
    '</table>'
  );
}
const example = [
  ['1', '61', 'Alex Example', 'A'],
  ['1', '61', 'Vacant', 'A'],
  ['1', '62', 'Casey Sample', 'B'],
  ['1', '62', 'VACANT (resigned)', 'B'],
  ['1', '62', 'Taylor Demo', 'B'],
];
describe('New York County review, never a legacy precinct assignment', () => {
  it('checks both public links, the cohort and the exact published presentation', () => {
    const link = '<a href="' + url + '">County Committee List</a>';
    const home =
      '<title>County Committee / Find Your District – Manhattan Democratic Party</title>This County Committee list shows which Part of the Assembly District your Election District is in, as well as the respective County Committee Members.' +
      link;
    expect(manhattanDirectory(home)).toBe(true);
    for (const other of [
      home + link,
      home.replace('Members', 'Candidates'),
      home.replace('1207831823', '1207831824'),
    ])
      expect(manhattanDirectory(other)).toBe(false);
    const shell =
      '<title>' +
      title +
      '</title><script>"' +
      source +
      '/sheet?headers=false&gid=1207831823"</script>';
    expect(
      manhattanPresentation(shell.replaceAll('/', '\\/').replace('<\\/title>', '</title>')),
    ).toBe(true);
    for (const other of [
      shell + shell,
      shell.replace('2025', '2023'),
      shell.replace('1207831823', '1207831824'),
      shell.replace('google.com', 'example.test'),
    ])
      expect(manhattanPresentation(other)).toBe(false);
  });
  it('retains AD and ED, exact position counts and explicit vacancies only, without names', () => {
    const result = reconcileManhattan(tab(example), units);
    expect(result?.observations).toEqual([
      {
        ad: '61',
        ed: '001',
        part: 'A',
        positions: 2,
        vacancies: 1,
        unambiguous: 1,
        withheld: 0,
        held: null,
        review_key: 'nyc:ed:2026-11-02:36061:61001',
      },
      {
        ad: '62',
        ed: '001',
        part: 'B',
        positions: 3,
        vacancies: 1,
        unambiguous: 2,
        withheld: 0,
        held: null,
        review_key: 'nyc:ed:2026-11-02:36061:62001',
      },
    ]);
    expect(JSON.stringify(result)).not.toMatch(/Alex|Sample|Taylor|resigned|tiger:vtd/i);
    expect(reconcileManhattan(tab(example.slice().reverse()), units)).toEqual(result);
  });
  it('counts duplicated names, contact-shaped text and status notes as withheld', () => {
    const modified = tab(example)
      .replace('Casey Sample', 'Alex Example')
      .replace('Taylor Demo', 'test@example.test')
      .replace('>Vacant<', '>Deceased Member<');
    const result = reconcileManhattan(modified, units);
    expect(result?.observations.map((x) => x.withheld)).toEqual([2, 2]);
    expect(JSON.stringify(result)).not.toContain('@');
    expect(result?.layout_sha256).toBe(reconcileManhattan(tab(example), units)?.layout_sha256);
  });
  it('does not bridge off-map, wrong county, duplicate or combined entries', () => {
    for (const change of [{ county: '36047' }, { combined_into: '61001' }, { on_map: false }]) {
      const result = reconcileManhattan(
        tab(example),
        units.map((r) => ({ ...r, ...change })),
      );
      expect(result?.observations.map((x) => x.review_key)).toEqual([null, null]);
    }
    expect(reconcileManhattan(tab(example), [...units, ...units])).toBeNull();
  });
  it('rejects malformed and mixed-part groups and out-of-range capacities', () => {
    for (const bad of [
      tab([]),
      tab(example.slice(1)),
      tab(example.concat(example)),
      tab(example).replace('>A<', '>B<'),
      tab(example).replace('>1<', '>001/20<'),
      tab(example).replace('2025', '2023'),
      tab(example).replace('Full Name', 'Candidates'),
    ])
      expect(reconcileManhattan(bad, units)).toBeNull();
  });
  it('does not fetch without a valid, pinned current board and DCP inventory', async () => {
    const bucket = createMemoryBucket();
    let calls = 0;
    const fetcher = {
      ...fakeFetcher(bucket, {}),
      stream: () => {
        calls++;
        throw Error('unexpected request');
      },
    };
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-20') });
    expect(await reviewManhattan(ctx, { kind: 'ok', districts: units })).toEqual({
      kind: 'review',
    });
    expect(calls).toBe(0);
    expect(bucket.keys()).toEqual([]);
  });
});

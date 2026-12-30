import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ParseContext } from '../../filings/types.ts';
import { storedZip } from '../../lib/zip.fixtures.ts';
import { resolveResultContest } from './contest.ts';
import {
  NC_HISTORY_FROM,
  NC_RESULTS_LAYOUTS,
  enrsDates,
  enrsListingUrl,
  ncEnrs,
  parseNcText,
  parseS3Listing,
} from './nc.ts';
import { decodeText, withZip } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally } from './types.ts';

const DIR = join(import.meta.dirname, '../../__fixtures__/state-results/nc');

function bytes(file: string): Uint8Array {
  return new Uint8Array(readFileSync(join(DIR, file)));
}

function contest(list: readonly ContestTally[], name: string): ContestTally {
  const found = list.filter((t) => t.contestName === name);
  if (found.length !== 1 || found[0] === undefined) throw new Error(`not one tally ${name}`);
  return found[0];
}

function votesOf(t: ContestTally): Record<string, number> {
  return Object.fromEntries(
    t.candidates.map((c) => [`${c.name}${c.writeIn ? ' (w)' : ''}`, c.votes]),
  );
}

async function fixtureText(): Promise<string> {
  return withZip('nc-enrs', bytes('results_pct_20251104.zip'), async (zip) =>
    decodeText(await zip.read('results_pct_20251104.txt')),
  );
}

describe('nc-enrs parse', () => {
  it('reads the saved file', async () => {
    const list = await ncEnrs.parse(bytes('results_pct_20251104.zip'), '2025-11-04');
    expect(list).toHaveLength(951);
    // Hand-checked against the file: the Total Votes cells of each contest's rows, summed.
    const mayor = contest(list, 'CITY OF CHARLOTTE MAYOR');
    expect(mayor).toMatchObject({ jurisdictionText: 'MECKLENBURG', magnitude: 1, partyText: null });
    expect(votesOf(mayor)).toEqual({
      'Vi Lyles': 92537,
      'Terrie D. Donovan': 33533,
      'Rob Yates': 4717,
      'Jennifer Roberts (w)': 29,
      'Lia White (w)': 11,
      'Samir Hamid (w)': 10,
    });
    expect(mayor.writeInTotal).toBe(505);
    // A town in two counties: Wake's and Chatham's rows are one contest.
    const apex = contest(list, 'TOWN OF APEX TOWN COUNCIL');
    expect(apex).toMatchObject({ jurisdictionText: null, magnitude: 3 });
    expect(votesOf(apex)).toMatchObject({ 'Sue Mu': 8516, 'Shane Reese': 8330, 'Ed Gray': 8197 });
    expect(apex.writeInTotal).toBe(179);
  });

  it('only the total column is summed', async () => {
    const mayor = contest(
      await ncEnrs.parse(bytes('results_pct_20251104.zip'), '2025-11-04'),
      'CITY OF CHARLOTTE MAYOR',
    );
    const summed = mayor.candidates.reduce((sum, c) => sum + c.votes, 0) + mayor.writeInTotal;
    // The Total Votes cells sum to 131,342; every vote column together (modes and total) to 262,684.
    expect(summed).toBe(131342);
  });

  it('an aggregated write-in line is no candidate', async () => {
    const mayor = contest(
      await ncEnrs.parse(bytes('results_pct_20251104.zip'), '2025-11-04'),
      'CITY OF CHARLOTTE MAYOR',
    );
    expect(mayor.candidates.map((c) => c.name)).not.toContain('Write-In (Miscellaneous)');
    expect(mayor.writeInTotal).toBe(505);
    expect(mayor.candidates.find((c) => c.name === 'Jennifer Roberts')?.writeIn).toBe(true);
  });

  it('each known layout parses', async () => {
    const cases: [file: string, count: number, name: string, votes: Record<string, number>][] = [
      // 2010: quoted, comma; the contest spans Guilford and Randolph.
      ['layout-2010.zip', 1, 'CITY OF ARCHDALE MAYOR', { 'Bert Lance-Stone': 1969 }],
      [
        'layout-2014.zip',
        2,
        'POLK COUNTY BOARD OF EDUCATION GREEN CREEK TOWNSHIP',
        { 'Sherry Horne Page': 3970, 'Jeff Weaver': 1605 },
      ],
      [
        'layout-2016-11.zip',
        1,
        'ALEXANDER COUNTY BOARD OF EDUCATION DISTRICT 3',
        { 'Caryn Lee Brzykcy': 1869, 'Shannon Oxentine (w)': 5 },
      ],
      ['layout-2022.zip', 1, 'CITY OF ARCHDALE MAYOR', { 'Lewis W. Dorsett': 3164 }],
      [
        'layout-2023.zip',
        1,
        'TOWN OF BAILEY BOARD OF COMMISSIONERS',
        { 'Walter Wells': 68, 'Ervin Powell': 61 },
      ],
      [
        'layout-2024.zip',
        1,
        'TOWN OF RIVER BEND MAYOR',
        { 'Mark Bledsoe': 802, 'Jim Gadwell': 460 },
      ],
    ];
    for (const [file, count, name, votes] of cases) {
      const list = await ncEnrs.parse(bytes(file), '2010-11-02');
      expect(list, file).toHaveLength(count);
      expect(votesOf(contest(list, name)), file).toMatchObject(votes);
    }
    expect(NC_RESULTS_LAYOUTS).toHaveLength(7);
  });

  it('one name in several counties is several contests', async () => {
    const list = await ncEnrs.parse(bytes('same-name-2016-03-15.zip'), '2016-03-15');
    expect(list.map((t) => [t.jurisdictionText, t.magnitude, t.partyText])).toEqual([
      ['GRANVILLE', 1, 'DEM'],
      ['NORTHAMPTON', 1, 'DEM'],
      ['ORANGE', 2, 'DEM'],
      ['ROBESON', 1, 'DEM'],
      ['VANCE', 1, 'DEM'],
    ]);
  });

  it('a date with no data reads as no tallies', async () => {
    expect(await ncEnrs.parse(bytes('results_pct_20131105.zip'), '2013-11-05')).toEqual([]);
  });

  it('an unknown header fails', async () => {
    const text = (await fixtureText()).replace('Total Votes', 'Votes Total');
    expect(() => parseNcText(text)).toThrow(ResultsFormatError);
    const zip = storedZip([{ name: 'results_pct_20251104.txt', data: Buffer.from(text, 'utf8') }]);
    await expect(ncEnrs.parse(new Uint8Array(zip), '2025-11-04')).rejects.toThrow(
      ResultsFormatError,
    );
  });

  it('malformed file', async () => {
    await expect(
      ncEnrs.parse(bytes('results_pct_20251104-truncated.zip'), '2025-11-04'),
    ).rejects.toThrow(ResultsFormatError);
  });

  it('a negative adjustment row is summed', () => {
    // Made-up rows in the 2014 layout: a one-stop correction of -13 on a write-in line.
    const header = NC_RESULTS_LAYOUTS[4]?.join('\t') ?? '';
    const text = [
      header,
      'FIXTURE\t11/04/2014\tP1\t1\tC\tFIXTURE COUNTY SHERIFF\tAlex Fixture\tDEM\t1\t5\t5\t0\t0\t10',
      'FIXTURE\t11/04/2014\tP1\t1\tC\tFIXTURE COUNTY SHERIFF\tWrite-In (Miscellaneous)\t\u0000\t1\t20\t0\t0\t0\t20',
      'FIXTURE\t11/04/2014\tONESTOP\t1\tC\tFIXTURE COUNTY SHERIFF\tWrite-In (Miscellaneous)\t\u0000\t1\t0\t-13\t0\t0\t-13',
      '',
    ].join('\r\n');
    const [sheriff] = parseNcText(text);
    expect(sheriff?.writeInTotal).toBe(7);
    expect(sheriff?.candidates).toEqual([
      { name: 'Alex Fixture', partyText: 'DEM', votes: 10, writeIn: false },
    ]);
  });
});

describe('nc-enrs listing', () => {
  it('dates from the listing', () => {
    const dates = enrsDates(parseS3Listing(decodeText(bytes('enrs-listing.xml'))).prefixes);
    expect(dates).toHaveLength(55);
    expect(dates[0]).toBe('2010-05-04');
    expect(dates.at(-1)).toBe('2026-11-03');
    expect([...dates].sort()).toEqual(dates);
    expect(dates.every((date) => date >= NC_HISTORY_FROM && /^\d{4}-\d{2}-\d{2}$/.test(date))).toBe(
      true,
    );
  });

  it('a truncated listing names its next page', () => {
    // A made-up listing page in the bucket's version 1 form.
    const xml =
      '<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><Name>dl.ncsbe.gov</Name><Prefix>ENRS/</Prefix>' +
      '<IsTruncated>true</IsTruncated><NextMarker>ENRS/2012_11_06/</NextMarker>' +
      '<CommonPrefixes><Prefix>ENRS/2012_11_06/</Prefix></CommonPrefixes></ListBucketResult>';
    const page = parseS3Listing(xml);
    expect(page.next).toEqual({ marker: 'ENRS/2012_11_06/' });
    expect(enrsListingUrl('ENRS/', page.next ?? {})).toBe(
      'https://s3.amazonaws.com/dl.ncsbe.gov?delimiter=/&prefix=ENRS/&marker=ENRS%2F2012_11_06%2F',
    );
  });

  it('places regular and unexpired municipal mayor contests from the 2026-11-03 layout', () => {
    const header = NC_RESULTS_LAYOUTS[0]?.join('\t') ?? '';
    const text = [
      header,
      'BUNCOMBE\t11/03/2026\tP1\t9\tC\tCITY OF ASHEVILLE MAYOR\tAlex Mercer\t\t1\t100\t200\t50\t0\t350\tY',
      'RUTHERFORD\t11/03/2026\tP1\t14\tC\tTOWN OF FOREST CITY MAYOR\tJordan Vale\t\t1\t40\t60\t10\t0\t110\tY',
      'PITT\t11/03/2026\tP1\t14\tC\tVILLAGE OF SIMPSON MAYOR\tMorgan Hale\t\t1\t20\t30\t5\t0\t55\tY',
      'WILKES\t11/03/2026\tP1\t6\tC\tTOWN OF RONDA MAYOR (UNEXPIRED)\tTaylor Brooks\t\t1\t30\t20\t5\t0\t55\tY',
      '',
    ].join('\r\n');
    const tallies = parseNcText(text);
    const parse: ParseContext = {
      state: 'NC',
      today: '2026-12-28',
      checkedAt: '2026-12-28T00:00:00.000Z',
      tracks: [],
      officeholders: [],
      jurisdictions: [
        { key: 'census:171149', kind: 'city', name: 'Asheville city', parentKey: 'state:NC' },
        { key: 'census:193819', kind: 'city', name: 'Forest City town', parentKey: 'state:NC' },
        { key: 'census:131760', kind: 'city', name: 'Simpson village', parentKey: 'state:NC' },
        { key: 'census:131782', kind: 'city', name: 'Ronda town', parentKey: 'state:NC' },
      ],
      districts: [],
      offices: [
        {
          slug: 'nc-asheville-city-mayor',
          officeTypeId: 'mayor',
          jurisdictionKey: 'census:171149',
          districtKey: 'tiger:place:3702140',
          title: 'Asheville city Mayor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nc-forest-city-town-mayor',
          officeTypeId: 'mayor',
          jurisdictionKey: 'census:193819',
          districtKey: 'tiger:place:3724120',
          title: 'Forest City town Mayor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nc-simpson-village-mayor',
          officeTypeId: 'mayor',
          jurisdictionKey: 'census:131760',
          districtKey: 'tiger:place:3762040',
          title: 'Simpson village Mayor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nc-ronda-town-mayor',
          officeTypeId: 'mayor',
          jurisdictionKey: 'census:131782',
          districtKey: 'tiger:place:3757700',
          title: 'Ronda town Mayor',
          seats: 1,
          placeholder: false,
        },
      ],
      elections: [],
    };

    const resolved = tallies.map((t) => [
      t.contestName,
      resolveResultContest('NC', t, '2026-11-03', 'https://example.invalid/nc.zip', parse),
    ]);
    expect(resolved).toEqual([
      [
        'CITY OF ASHEVILLE MAYOR',
        { officeSlug: 'nc-asheville-city-mayor', kind: 'general', party: null, electionKey: null },
      ],
      [
        'TOWN OF FOREST CITY MAYOR',
        {
          officeSlug: 'nc-forest-city-town-mayor',
          kind: 'general',
          party: null,
          electionKey: null,
        },
      ],
      [
        'TOWN OF RONDA MAYOR (UNEXPIRED)',
        {
          officeSlug: 'nc-ronda-town-mayor',
          kind: 'special',
          party: null,
          electionKey: null,
          seatKey: 'short-term',
        },
      ],
      [
        'VILLAGE OF SIMPSON MAYOR',
        { officeSlug: 'nc-simpson-village-mayor', kind: 'general', party: null, electionKey: null },
      ],
    ]);
  });
});

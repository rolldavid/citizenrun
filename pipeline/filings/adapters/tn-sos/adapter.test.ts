import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AllowedFilingRowSchema } from '@citizenrun/shared';
import { parse as parseCsv } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import { writeXlsx } from '../../../lib/xlsx.ts';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { FilingFormatError } from '../../types.ts';
import type { ParseContext, RawPart } from '../../types.ts';
import {
  TN_SOS_COLUMNS,
  TN_SOS_PRIMARY_COLUMNS,
  combineTnParts,
  listLinks,
  parseTnLists,
  resolveTnElection,
  splitOffice,
  tnFiledOn,
  tnLabelOfFile,
  tnSos,
} from './adapter.ts';
import { resolveOffice, tnDistrictNumber } from './contest-map.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const LIST = readFileSync(join(FIXTURES, 'tn-sos-2026-10-22.csv'));
const DOC = 'https://sos-prod.tnsosgovfiles.com/s3fs-public/document/';

/** Tennessee's context as the cases need it: the governor's office, a congressional and a state house seat, and the November 3, 2026 general. */
const context: ParseContext = {
  state: 'TN',
  today: '2026-12-06',
  checkedAt: '2026-12-06T00:00:00.000Z',
  jurisdictions: [{ key: 'state:TN', kind: 'state', name: 'Tennessee', parentKey: null }],
  districts: [],
  offices: [
    {
      slug: 'tn-governor-of-tennessee',
      title: 'Governor of Tennessee',
      jurisdictionKey: 'state:TN',
      districtKey: 'tiger:state:47',
      officeTypeId: 'governor',
      seats: 1,
      placeholder: false,
    },
    {
      slug: 'tn-us-house-2',
      title: 'U.S. Representative, District 2',
      jurisdictionKey: 'state:TN',
      districtKey: 'tiger:cd:4702',
      officeTypeId: 'us-house',
      seats: 1,
      placeholder: false,
    },
    {
      slug: 'tn-state-house-3',
      title: 'State Representative, District 3',
      jurisdictionKey: 'state:TN',
      districtKey: 'tiger:sldl:47003',
      officeTypeId: 'state-house',
      seats: 1,
      placeholder: false,
    },
  ],
  elections: [
    {
      key: 'tn-governor-of-tennessee|2026-11-03|general|',
      officeSlug: 'tn-governor-of-tennessee',
      date: '2026-11-03',
      kind: 'general',
      party: null,
    },
    {
      key: 'tn-us-house-2|2026-11-03|general|',
      officeSlug: 'tn-us-house-2',
      date: '2026-11-03',
      kind: 'general',
      party: null,
    },
  ],
  tracks: [],
  officeholders: [],
};

/** The fixture's records, header first. */
function records(): string[][] {
  return parseCsv(LIST.toString('utf8'));
}

function body(rows: readonly (readonly string[])[]): Uint8Array {
  return new TextEncoder().encode(
    rows.map((row) => row.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(',')).join('\r\n'),
  );
}

describe('the Tennessee candidate lists', () => {
  it('reads every candidate of the saved lists, with allow-listed fields only', () => {
    const result = parseTnLists(LIST, context);
    // 19 records, one of them the list's "No Candidate Qualified" row for an office with none.
    expect(result.rows).toHaveLength(18);
    expect(result.errors).toBe(0);
    expect(result.statusLabels).toEqual([]);
    expect(result.partyLabels).toEqual(['Democratic', 'Independent', 'Republican']);
    for (const filing of result.rows) {
      expect(AllowedFilingRowSchema.parse(filing.row)).toEqual(filing.row);
      expect(filing.row.status).toBe('qualified');
      expect(filing.row.election_date).toBe('2026-11-03');
      expect(filing.electionKind).toBe('general');
      expect(filing.row.filed_on).toBeNull();
      expect(filing.row.source_url.startsWith(DOC)).toBe(true);
      expect(JSON.stringify(filing.row)).not.toContain('Testville');
    }
    expectNoPersonalData(result.rows);
  });

  it('keeps the name as written, in its parts, and the party as a key', () => {
    const rows = parseTnLists(LIST, context).rows.map((filing) => filing.row);
    const whitson = rows.find((row) => row.last_name === 'Whitson');
    expect(whitson?.name).toBe('Catherine Barcel "Barcy" Whitson');
    expect(whitson?.first_name).toBe('Catherine');
    expect(whitson?.party).toBe('independent');
    const lowe = rows.find((row) => row.name === 'J. Adam Lowe');
    expect(lowe?.office_text).toBe('Tennessee Senate District 1');
    expect(lowe?.district_text).toBe('District 1');
    expect(lowe?.party).toBe('republican');
  });

  it('places the governor by type and district seats by their TIGER key', () => {
    const result = parseTnLists(LIST, context);
    const hint = (name: string) => result.rows.find((f) => f.row.name === name)?.officeHint;
    expect(hint('Marsha Blackburn')).toBe('tn-governor-of-tennessee');
    expect(hint('Tim Burchett')).toBe('tn-us-house-2');
    expect(hint('Timothy Hill')).toBe('tn-state-house-3');
    expect(hint('Diana Harshbarger')).toBeNull();
    expect(hint('Bill Hagerty')).toBeNull();
    expect(tnDistrictNumber('District 07')).toBe('7');
    expect(tnDistrictNumber(null)).toBeNull();
    expect(splitOffice('United States Senate')).toEqual({
      office: 'United States Senate',
      district: null,
    });
    const row = result.rows[0]?.row;
    expect(
      row === undefined ? null : resolveOffice({ ...row, office_text: 'Mayor' }, context),
    ).toBeNull();
  });

  it('counts a row it cannot read and reads none when the month has no election', () => {
    const [header, first, ...rest] = records();
    if (header === undefined || first === undefined) {
      throw new Error('the fixture has no rows');
    }
    const unknownMonth = [...first];
    unknownMonth[1] = 'March 2027';
    const short = first.slice(0, 4);
    const result = parseTnLists(body([header, unknownMonth, short, ...rest]), context);
    expect(result.errors).toBe(2);
    expect(result.rows).toHaveLength(17);
    expect(resolveTnElection('November 2026', { ...context, elections: [] })).toBeNull();
    expect(resolveTnElection('Nov 2026', context)).toBeNull();
  });

  it('no personal data in any row', () => {
    const [header, first] = records();
    if (header === undefined || first === undefined) {
      throw new Error('the fixture has no rows');
    }
    expect(first.at(-1)).toBe('Testville');
    const planted = [...first];
    planted[planted.length - 1] =
      '123 Fixture St, Testville, ZZ 00000 919-555-0100 fixture@example.test';
    const result = parseTnLists(body([header, planted]), context);
    expect(result.rows).toHaveLength(1);
    expectNoPersonalData(result.rows);
    const text = JSON.stringify(result.rows);
    for (const value of ['123 Fixture St', '919-555-0100', 'fixture@example.test', 'Testville']) {
      expect(text).not.toContain(value);
    }
  });

  it('refuses a changed header', () => {
    const malformed = readFileSync(join(FIXTURES, 'tn-sos-malformed.csv'));
    expect(() => parseTnLists(malformed, context)).toThrow(FilingFormatError);
  });

  it('refuses a page or another header', () => {
    expect(() =>
      parseTnLists(new TextEncoder().encode('<html>Request blocked</html>'), context),
    ).toThrow(FilingFormatError);
    expect(() => parseTnLists(body([['Office', 'Candidate']]), context)).toThrow(FilingFormatError);
  });
});

describe('combineTnParts', () => {
  async function part(
    name: string,
    header: readonly string[],
    rows: readonly (readonly string[])[],
  ): Promise<RawPart> {
    return {
      url: `${DOC}${name}`,
      label: tnLabelOfFile(`${DOC}${name}`),
      fetchedAt: '2026-10-22T20:40:50.000Z',
      body: await writeXlsx([{ name: 'Sheet1', rows: [header, ...rows] }]),
    };
  }

  it('turns each list into rows of one CSV, sorted by URL, every column kept', async () => {
    const senate = await part(
      'USSenate_Nov2026.xlsx',
      ['Office', 'Candidate', 'Party Name', 'City'],
      [['United States Senate', 'Fixture Person', 'Independent', 'Testville']],
    );
    const house = await part(
      'TNHouse_Nov2026.xlsx',
      ['Office', 'Candidate', 'Party', 'City'],
      [
        [
          'Tennessee House of Representatives District 3',
          'Other Person',
          'Republican',
          'Testville',
        ],
      ],
    );
    const combined = combineTnParts([senate, house]);
    expect(combineTnParts([house, senate])).toEqual(combined);
    const rows: string[][] = parseCsv(Buffer.from(combined).toString('utf8'));
    expect(rows[0]).toEqual(['PartUrl', 'PartLabel', ...TN_SOS_COLUMNS]);
    expect(rows.slice(1)).toEqual([
      [
        `${DOC}TNHouse_Nov2026.xlsx`,
        'November 2026',
        'Tennessee House of Representatives District 3',
        'Other Person',
        'Republican',
        'Testville',
      ],
      [
        `${DOC}USSenate_Nov2026.xlsx`,
        'November 2026',
        'United States Senate',
        'Fixture Person',
        'Independent',
        'Testville',
      ],
    ]);
    const parsed = parseTnLists(combined, context);
    expect(parsed.rows.map((f) => f.officeHint)).toEqual(['tn-state-house-3', null]);
  });

  it('refuses a list with another header or a part that is not a workbook', async () => {
    const other = await part(
      'Governor_Nov2026.xlsx',
      ['Office', 'Name', 'Party', 'Address'],
      [['Governor', 'Fixture Person', 'Independent', '123 Fixture St']],
    );
    expect(() => combineTnParts([other])).toThrow(FilingFormatError);
    expect(() =>
      combineTnParts([
        {
          url: `${DOC}x.xlsx`,
          label: null,
          fetchedAt: '2026-10-22T20:40:50.000Z',
          body: new TextEncoder().encode('<html></html>'),
        },
      ]),
    ).toThrow(FilingFormatError);
    expect(() => combineTnParts([])).toThrow(FilingFormatError);
  });

  it('labels a list by the month and year of its file name, and finds the lists a page links', () => {
    expect(tnLabelOfFile(`${DOC}Governor_Nov2026.xlsx`)).toBe('November 2026');
    expect(tnLabelOfFile(`${DOC}TNHouse_Filed_2026-03-24.xlsx`)).toBeNull();
    const html = `<a href="${DOC}Governor_Nov2026.xlsx">Excel</a><a href="${DOC}Governor_Nov2026.pdf">PDF</a>
      <a href="http://${DOC.slice(8)}USHouse_Nov2026.xlsx">Excel</a><a href="https://example.test/x.xlsx">x</a>
      <a href="${DOC}Governor_Nov2026.xlsx">again</a>`;
    expect(listLinks(html, 'https://sos.tn.gov/elections/2026-candidate-lists')).toEqual([
      `${DOC}Governor_Nov2026.xlsx`,
    ]);
  });

  it('is registered as a fragmented state list that does not cover local offices', () => {
    expect(tnSos.id).toBe('tn-sos');
    expect(tnSos.class).toBe('fragmented');
    expect(tnSos.coversLocalOffices).toBe(false);
  });
});

describe('the August primary lists', () => {
  const fetchedAt = '2026-12-09T16:59:45.000Z';
  /** The context with the August 6, 2026 primaries of the governor's office. */
  const primaryContext: ParseContext = {
    ...context,
    elections: [
      ...context.elections,
      {
        key: 'tn-governor-of-tennessee|2026-08-06|primary|republican',
        officeSlug: 'tn-governor-of-tennessee',
        date: '2026-08-06',
        kind: 'primary',
        party: 'republican',
      },
      {
        key: 'tn-governor-of-tennessee|2026-08-06|primary|democratic',
        officeSlug: 'tn-governor-of-tennessee',
        date: '2026-08-06',
        kind: 'primary',
        party: 'democratic',
      },
      // The county general elections of the same day outnumber the state primaries.
      ...['a', 'b', 'c'].map((county) => ({
        key: `tn-county-${county}|2026-08-06|general|`,
        officeSlug: `tn-county-${county}`,
        date: '2026-08-06',
        kind: 'general' as const,
        party: null,
      })),
    ],
  };

  async function part(
    name: string,
    label: string | null,
    rows: readonly (readonly string[])[],
  ): Promise<RawPart> {
    return {
      url: `${DOC}${name}`,
      label,
      fetchedAt,
      body: await writeXlsx([{ name: 'Sheet1', rows }]),
    };
  }

  it('reads the status and filing date, withholds independents and widens a November part', async () => {
    const governor = await part('Governor_2026.xlsx', 'August 2026', [
      ['Office', 'Candidate', 'Party Name', 'City', 'Filing Date', 'Status'],
      ['Governor', 'Fixture Person', 'Republican', 'Testville', '3/6/2026', 'Signatures Approved'],
      ['Governor', 'Other Person', 'Independent', 'Testville', '2/2/2026', 'Signatures Approved'],
    ]);
    const senate = await part('TNSenate_2026.xlsx', 'August 2026', [
      ['Office', 'Candidate', 'Party', 'City', 'Filed', 'Status'],
      [
        'Tennessee Senate District 1',
        'Third Person',
        'Democratic',
        'Testville',
        '4/4',
        'Signatures Approved',
      ],
      ['Tennessee Senate District 1', 'Fourth Person', 'Democratic', 'Testville', '4/4', 'Pending'],
    ]);
    const house = await part('TNHouse_Nov2026.xlsx', 'November 2026', [
      ['Office', 'Candidate', 'Party', 'City'],
      ['Tennessee House of Representatives District 3', 'Fifth Person', 'Republican', 'Testville'],
    ]);
    const combined = combineTnParts([senate, house, governor]);
    expect(combineTnParts([governor, senate, house])).toEqual(combined);
    const rows: string[][] = parseCsv(Buffer.from(combined).toString('utf8'));
    expect(rows[0]).toEqual(['PartUrl', 'PartLabel', ...TN_SOS_PRIMARY_COLUMNS]);
    expect(rows.find((row) => row[3] === 'Fifth Person')?.slice(6)).toEqual(['', '']);

    const result = parseTnLists(combined, primaryContext);
    expect(result.errors).toBe(1);
    expect(result.withheld).toBe(1);
    expect(result.statusLabels).toEqual(['Pending', 'Signatures Approved']);
    const byName = new Map(result.rows.map((filing) => [filing.row.name, filing]));
    expect([...byName.keys()].sort()).toEqual(['Fifth Person', 'Fixture Person', 'Third Person']);
    const fixture = byName.get('Fixture Person');
    expect(fixture?.row.status).toBe('qualified');
    expect(fixture?.row.filed_on).toBe('2026-03-06');
    expect(fixture?.row.election_date).toBe('2026-08-06');
    expect(fixture?.electionKind).toBe('primary');
    expect(fixture?.officeHint).toBe('tn-governor-of-tennessee');
    expect(byName.get('Third Person')?.row.filed_on).toBeNull();
    expect(byName.get('Third Person')?.electionKind).toBe('primary');
    expect(byName.get('Fifth Person')?.electionKind).toBe('general');
    expect(byName.get('Fifth Person')?.row.election_date).toBe('2026-11-03');
    expect(byName.get('Fifth Person')?.row.filed_on).toBeNull();
    for (const filing of result.rows) {
      expect(AllowedFilingRowSchema.parse(filing.row)).toEqual(filing.row);
    }
    expectNoPersonalData(result.rows);
    expect(JSON.stringify(result.rows)).not.toContain('Testville');
  });

  it('reads a filing date only when it is one', () => {
    expect(tnFiledOn('3/6/2026')).toBe('2026-03-06');
    expect(tnFiledOn(' 12/10/2025 ')).toBe('2025-12-10');
    expect(tnFiledOn('4/4')).toBeNull();
    expect(tnFiledOn('2/30/2026')).toBeNull();
    expect(tnFiledOn('')).toBeNull();
  });

  it('refuses a primary list whose last columns are not the filing and status columns', async () => {
    const other = await part('Governor_2026.xlsx', 'August 2026', [
      ['Office', 'Candidate', 'Party Name', 'City', 'Address', 'Phone'],
      ['Governor', 'Fixture Person', 'Republican', 'Testville', '123 Fixture St', '555-0100'],
    ]);
    expect(() => combineTnParts([other])).toThrow(FilingFormatError);
  });
});

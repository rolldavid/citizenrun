import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AllowedFilingRowSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { writeXlsx } from '../../../lib/xlsx.ts';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { ParseContext, RawPart } from '../../types.ts';
import {
  NE_SHEETS,
  NE_SOS_PERSONAL_COLUMNS,
  combineNeParts,
  neSos,
  parseNeLists,
} from './adapter.ts';

const LIST = readFileSync(join(import.meta.dirname, '__fixtures__', 'ne-sos-2026-12-06.csv'));
const EMPTY: ParseContext = {
  state: 'NE',
  today: '2026-12-06',
  checkedAt: '2026-12-06T00:00:00.000Z',
  jurisdictions: [],
  districts: [],
  offices: [],
  elections: [],
  tracks: [],
  officeholders: [],
};
const URL =
  'https://sos.nebraska.gov/sites/default/files/doc/elections/2026/Statewide_Candidate_Filing_List.xlsx';
const LABEL = 'General Election Candidates, General Election: November 3, 2026';

const CANDIDATE_HEADINGS = [
  'Office',
  'District Name (if applicable)',
  'Term',
  'Vote For',
  'Party (if applicable)',
  'Candidate Name',
  'City of Residence',
  'Incumbency Status',
  'Mailing Address',
  'Phone/Email',
];
const PETITION_HEADINGS = [
  'Office',
  'District (if applicable)',
  'Term',
  'Vote For',
  'Party (if applicable)',
  'Candidate Name',
  'Status',
  'City of Residence',
  'Incumbency Status',
  'Mailing Address',
  'Phone/Email',
  'Start of Circulation Date',
  'Turn-In Deadline',
];

async function workbook(petitions: readonly (readonly string[])[]): Promise<RawPart> {
  const body = await writeXlsx([
    {
      name: NE_SHEETS.candidates,
      rows: [
        CANDIDATE_HEADINGS,
        [
          'For Governor',
          '',
          '4',
          '1',
          'Republican',
          'Fixture Person',
          'Testville',
          'Incumbent',
          '1 Fixture St',
          '555-0100',
        ],
      ],
    },
    {
      name: NE_SHEETS.retention,
      rows: [
        ['Office', 'District (if applicable)', 'Term', 'Judge (Ballot Name)', 'Ballot Question'],
        [
          'Judge of the County Court',
          '3',
          '6',
          'Other Person',
          'Shall Judge Other Person be retained in office?',
        ],
      ],
    },
    { name: NE_SHEETS.petitions, rows: [PETITION_HEADINGS, ...petitions] },
  ]);
  return { url: URL, label: LABEL, fetchedAt: '2026-12-06T18:10:33.000Z', body };
}

function rowsOf(name: string) {
  return parseNeLists(LIST).rows.filter((filing) => filing.row.name === name);
}

describe('the Nebraska statewide candidate filing list', () => {
  it('combines every sheet onto one set of columns and reads each by its sheet', async () => {
    const petition = [
      'Governor',
      'N/A',
      '4',
      '1',
      'Nonpartisan',
      'Fixture Person',
      'Verified',
      'Testville',
      'Nonincumbent',
      '',
      '',
      '46009',
      '46237',
    ];
    const rejected = [
      'U.S. Senator',
      'N/A',
      '6',
      '1',
      'Nonpartisan',
      'Third Person',
      'Rejected - Insufficient Signatures',
      '',
      '',
      '',
      '',
      '',
      '',
    ];
    const body = combineNeParts([await workbook([petition, rejected])]);
    const result = parseNeLists(body);
    expect(result.errors).toBe(0);
    // The verified petition candidate is the general list's own candidate: one row, not two.
    expect(
      result.rows.map((filing) => [filing.row.name, filing.electionKind, filing.row.status]),
    ).toEqual([
      ['Fixture Person', 'general', 'on_ballot'],
      ['Other Person', 'retention', 'on_ballot'],
      ['Third Person', 'general', 'disqualified'],
    ]);
    for (const column of NE_SOS_PERSONAL_COLUMNS) {
      expect(Buffer.from(body).toString('utf8').split('\r\n')[0]).toContain(column);
    }
    expect(JSON.stringify(result.rows)).not.toMatch(/Testville|Fixture St|555-0100/u);
  });

  it('refuses a workbook with a sheet or heading the list does not have', async () => {
    const other = await writeXlsx([{ name: 'Other', rows: [['Office']] }]);
    expect(() =>
      combineNeParts([
        { url: URL, label: LABEL, fetchedAt: '2026-12-06T18:10:33.000Z', body: other },
      ]),
    ).toThrow(FilingFormatError);
    const heading = await writeXlsx([
      { name: NE_SHEETS.candidates, rows: [['Office', 'Surprise']] },
    ]);
    expect(() =>
      combineNeParts([
        { url: URL, label: LABEL, fetchedAt: '2026-12-06T18:10:33.000Z', body: heading },
      ]),
    ).toThrow(FilingFormatError);
  });

  it('gives allow-listed rows on the general election, with no personal data', () => {
    const result = neSos.parse(LIST, EMPTY);
    // The two "Did Not Submit by Deadline" petitions were read, and no status means them.
    expect(result.errors).toBe(0);
    expect(result.unstated?.map(({ reason }) => reason)).toEqual([
      'not_submitted',
      'not_submitted',
    ]);
    expect(result.rows).toHaveLength(15);
    for (const filing of result.rows) {
      expect(AllowedFilingRowSchema.parse(filing.row)).toEqual(filing.row);
      expect(filing.row.election_date).toBe('2026-11-03');
      expect(filing.row.source_url).toBe(URL);
    }
    expectNoPersonalData(result.rows);
    expect(JSON.stringify(result.rows)).not.toMatch(/Testville|Fixture St|555-0100|example\.test/u);
  });

  it('reads parties, districts and retention judges as the list writes them', () => {
    expect(rowsOf('Pete Ricketts')[0]?.row.party).toBe('republican');
    expect(rowsOf('Mike Marvin')[0]?.row.party).toBe('legal_marijuana_now');
    expect(rowsOf('Dean Helmick')[0]?.row.party).toBeNull();
    expect(rowsOf('Dean Helmick')[0]?.row.district_text).toBe('District 02');
    expect(rowsOf('Mike Flood')[0]?.row.status).toBe('on_ballot');
    const [pirtle] = rowsOf('Michael W. Pirtle');
    expect(pirtle?.electionKind).toBe('retention');
    expect(pirtle?.row.district_text).toBe('2');
    expect(rowsOf('Thomas E. Stine')[0]?.row.district_text).toBeNull();
    expect(rowsOf('Dan Osborn')[0]?.row.status).toBe('qualified');
    expect(rowsOf('Dan Osborn')[0]?.row.party).toBeNull();
    expect(rowsOf('Christopher J. Feuerbach')[0]?.row.status).toBe('disqualified');
    expect(rowsOf('Macey Budke')).toHaveLength(0);
  });

  it('never requests the host', async () => {
    await expect(neSos.fetch({} as never)).rejects.toMatchObject({
      name: FilingFetchError.name,
      reason: 'disallowed',
    });
  });
});

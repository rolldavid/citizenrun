import { Readable } from 'node:stream';
import { AllowedFilingRowSchema, looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { writeXlsx } from '../../../lib/xlsx.ts';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import type { FetchRequest, Fetcher, StreamResult } from '../../../lib/fetch/types.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { AdapterContext, ParseContext, RawPart } from '../../types.ts';
import {
  IN_GENERAL_COLUMNS,
  IN_PRIMARY_COLUMNS,
  IN_SOS_ELECTIONS_URL,
  IN_SOS_PAGE_URL,
  IN_SOS_PERSONAL_COLUMNS,
  combineInParts,
  extractInCandidateListLinks,
  inElectionOfLabel,
  inFiledOn,
  inParty,
  inSos,
  parseInLists,
} from './adapter.ts';

const EMPTY: ParseContext = {
  state: 'IN',
  today: '2026-12-20',
  checkedAt: '2026-12-20T00:00:00.000Z',
  jurisdictions: [],
  districts: [],
  offices: [],
  elections: [],
  tracks: [],
  officeholders: [],
};

const PRIMARY_URL = `${IN_SOS_PAGE_URL}Primary-Candidate-List.xlsx`;
const GENERAL_URL = `${IN_SOS_PAGE_URL}Candidate_List_Abbreviated.xlsx`;

async function primaryWorkbook(): Promise<RawPart> {
  const body = await writeXlsx([
    {
      name: 'Primary',
      rows: [
        ['ALL COUNTIES', '2026 PRIMARY ELECTION - 5/5/2026', '', '', ''],
        [],
        [...IN_PRIMARY_COLUMNS, 'Mailing Address', 'Email', 'Phone'],
        [
          'US REPRESENTATIVE',
          'Alex Rivera',
          'Democratic',
          'United States Representative, Eighth District',
          '46042',
          '123 Fixture St',
          'alex@example.test',
          '555-0100',
        ],
        [
          'TOWNSHIP BOARD MEMBER',
          'Jordan Chen, Jr.',
          'Republican',
          'Fixture Township Board Member, Sample County',
          '46056',
          '456 Sample Ave',
          'jordan@example.test',
          '555-0199',
        ],
        [
          'TOWNSHIP BOARD MEMBER',
          'Jordan Chen, Jr.',
          'Republican',
          'Fixture Township Board Member, Sample County',
          '46056',
          '456 Sample Ave',
          'jordan@example.test',
          '555-0199',
        ],
      ],
    },
  ]);
  return {
    url: PRIMARY_URL,
    label: null,
    fetchedAt: '2026-12-22T21:12:00.000Z',
    body,
  };
}

async function generalWorkbook(): Promise<RawPart> {
  const body = await writeXlsx([
    {
      name: 'General',
      rows: [
        ['Candidate List - Abbreviated'],
        ['ALL COUNTIES'],
        ['2026 GENERAL ELECTION - 11/3/2026 11:59:00 PM'],
        [],
        ['OFFICE CATEGORY:', 'SECRETARY OF STATE'],
        [...IN_GENERAL_COLUMNS, 'Mailing Address'],
        ['Morgan Patel', 'Democratic', 'Secretary of State', '6/29/2026', '789 Test Rd'],
        ['Sam Okafor', 'Write-In (Independent)', 'Secretary of State', '7/10/2026', ''],
        ['OFFICE CATEGORY:', 'SCHOOL BOARD MEMBER'],
        [...IN_GENERAL_COLUMNS],
        ['Casey Lopez', '(  )', 'Sample City School Board, District 1', '6/17/2026'],
        ['Casey Lopez', 'Non Partisan', 'Sample City School Board, District 1', '6/17/2026'],
        ['OFFICE CATEGORY:', 'TOWNSHIP TRUSTEE'],
        [...IN_GENERAL_COLUMNS],
        ['Dana Brooks', 'Republican', 'Fixture Township Trustee, Sample County', ''],
      ],
    },
  ]);
  return {
    url: GENERAL_URL,
    label: null,
    fetchedAt: '2026-12-22T21:12:00.000Z',
    body,
  };
}

describe('the Indiana Election Division candidate lists adapter', () => {
  it('combines both primary and general workbooks deterministically and drops any extra contact columns', async () => {
    const primary = await primaryWorkbook();
    const general = await generalWorkbook();
    const combined = combineInParts([primary, general]);
    expect(Buffer.from(combineInParts([general, primary])).equals(Buffer.from(combined))).toBe(
      true,
    );
    const text = Buffer.from(combined).toString('utf8');
    for (const marker of [
      '123 Fixture St',
      'alex@example.test',
      '555-0100',
      '456 Sample Ave',
      '789 Test Rd',
    ]) {
      expect(text).not.toContain(marker);
    }
    const header = text.split('\r\n')[0] ?? '';
    for (const personal of IN_SOS_PERSONAL_COLUMNS) {
      expect(header).not.toContain(`"${personal}"`);
    }
    const parsed = inSos.parse(combined, EMPTY);
    expect(parsed.errors).toBe(0);
    expect(parsed.rows).toHaveLength(6);
    for (const filing of parsed.rows) {
      expect(AllowedFilingRowSchema.parse(filing.row)).toEqual(filing.row);
      expect(filing.row.status).toBe('filed');
      expect(filing.row.jurisdiction_text).toBeNull();
      expect(looksPersonal(JSON.stringify(filing.row))).toBe(false);
    }
    expectNoPersonalData(parsed.rows);
    const byName = new Map(parsed.rows.map((filing) => [filing.row.name, filing]));
    expect(byName.get('Alex Rivera')).toMatchObject({
      electionKind: 'primary',
      row: {
        election_date: '2026-05-05',
        filed_on: '2026-01-20',
        party: 'democratic',
        office_text: 'United States Representative, Eighth District',
        district_text: 'United States Representative, Eighth District',
      },
    });
    expect(byName.get('Jordan Chen, Jr.')).toMatchObject({
      electionKind: 'primary',
      row: {
        election_date: '2026-05-05',
        filed_on: '2026-02-03',
        party: 'republican',
        suffix: 'jr',
      },
    });
    expect(byName.get('Morgan Patel')).toMatchObject({
      electionKind: 'general',
      row: {
        election_date: '2026-11-03',
        filed_on: '2026-06-29',
        party: 'democratic',
        office_text: 'Secretary of State',
        district_text: null,
      },
    });
    expect(byName.get('Sam Okafor')?.row.party).toBe('independent');
    // Both `(  )` and `Non Partisan` normalise to null, so the duplicate school board rows collapse.
    expect(byName.get('Casey Lopez')?.row.party).toBeNull();
    expect(byName.get('Dana Brooks')?.row.filed_on).toBeNull();
  });

  it('parses Excel serial dates, slash dates, election banners and Indiana party notations', () => {
    expect(inFiledOn('46042')).toBe('2026-01-20');
    expect(inFiledOn('6/29/2026')).toBe('2026-06-29');
    expect(inFiledOn('2026-03-23')).toBe('2026-03-23');
    expect(inFiledOn('2/30/2026')).toBeNull();
    expect(inFiledOn('not-a-date')).toBeNull();
    expect(inElectionOfLabel('2026 PRIMARY ELECTION - 5/5/2026')).toEqual({
      date: '2026-05-05',
      kind: 'primary',
    });
    expect(inElectionOfLabel('2026 GENERAL ELECTION - 11/3/2026 11:59:00 PM')).toEqual({
      date: '2026-11-03',
      kind: 'general',
    });
    expect(inParty('(  )')).toBeNull();
    expect(inParty('Non Partisan')).toBeNull();
    expect(inParty('Write-In ((  ))')).toBeNull();
    expect(inParty('Write-In (Non Partisan)')).toBeNull();
    expect(inParty('Write-In (Other)')).toBeNull();
    expect(inParty('Write-In (Independent)')).toBe('independent');
    expect(inParty('Democratic')).toBe('democratic');
  });

  it('counts invalid filing dates and personal-data strings as errors', async () => {
    const body = await writeXlsx([
      {
        name: 'Primary',
        rows: [
          ['ALL COUNTIES', '2026 PRIMARY ELECTION - 5/5/2026'],
          [...IN_PRIMARY_COLUMNS],
          ['US REPRESENTATIVE', 'Taylor Kim', 'Democratic', 'First District', 'bad-date'],
          ['US REPRESENTATIVE', 'person@example.test', 'Republican', 'First District', '46042'],
        ],
      },
    ]);
    const combined = combineInParts([
      { url: PRIMARY_URL, label: null, fetchedAt: '2026-12-22T21:12:00.000Z', body },
    ]);
    const parsed = parseInLists(combined);
    expect(parsed.rows).toHaveLength(0);
    expect(parsed.errors).toBe(2);
  });

  it('keeps a candidate printed above the first header of its columns', async () => {
    const body = await writeXlsx([
      {
        name: 'General',
        rows: [
          ['2026 GENERAL ELECTION - 11/3/2026 11:59:00 PM'],
          ['OFFICE CATEGORY:', 'SECRETARY OF STATE'],
          ['A note on the office'],
          ['Morgan Patel', 'Democratic', 'Secretary of State', '6/29/2026'],
          [...IN_GENERAL_COLUMNS],
          ['Sam Okafor', 'Republican', 'Secretary of State', '7/10/2026'],
        ],
      },
    ]);
    const text = Buffer.from(
      combineInParts([
        { url: GENERAL_URL, label: null, fetchedAt: '2026-12-22T21:12:00.000Z', body },
      ]),
    ).toString('utf8');
    expect(text).toContain('Morgan Patel');
    expect(text).toContain('Sam Okafor');
    expect(text).not.toContain('A note on the office');
  });

  it('refuses HTML pages and unrecognised workbook layouts', async () => {
    expect(() =>
      combineInParts([
        {
          url: PRIMARY_URL,
          label: null,
          fetchedAt: '2026-12-22T21:12:00.000Z',
          body: new TextEncoder().encode('<html>blocked</html>'),
        },
      ]),
    ).toThrow(FilingFormatError);
    const bad = await writeXlsx([{ name: 'Sheet1', rows: [['Unrelated', 'Columns']] }]);
    expect(() =>
      combineInParts([
        { url: PRIMARY_URL, label: null, fetchedAt: '2026-12-22T21:12:00.000Z', body: bad },
      ]),
    ).toThrow(FilingFormatError);
    expect(() => parseInLists(new TextEncoder().encode('<html>blocked</html>'))).toThrow(
      FilingFormatError,
    );
  });

  it('discovers Candidate List workbooks across both Indiana pages and stores a combined snapshot', async () => {
    const xlsxUrl = 'https://www.in.gov/sos/elections/files/2026-Primary-Candidate-List.xlsx';
    const electionsHtml = `<html><body><a href="${xlsxUrl}">2026 Primary Candidate List</a></body></html>`;
    const candidateInfoHtml = `<html><body><a href="${xlsxUrl}">2026 Primary Candidate List</a></body></html>`;
    expect(extractInCandidateListLinks(electionsHtml, IN_SOS_ELECTIONS_URL)).toEqual([
      { url: xlsxUrl, label: '2026 Primary Candidate List' },
    ]);
    const wb = await writeXlsx([
      {
        name: 'Candidates',
        rows: [
          ['2026 PRIMARY ELECTION - 5/5/2026'],
          [...IN_PRIMARY_COLUMNS],
          ['Secretary of State', 'Riley Park', 'Republican', 'Statewide', '1/15/2026'],
        ],
      },
    ]);
    const requested: string[] = [];
    const fetcher = {
      userAgent: 'test-agent',
      async stream(
        req: FetchRequest,
        consume: (
          body: Readable,
          meta: { status: number; finalUrl: string; contentType: string | null },
        ) => Promise<'done' | 'abort'>,
      ): Promise<StreamResult> {
        requested.push(req.url);
        const bytes =
          req.url === IN_SOS_ELECTIONS_URL
            ? Buffer.from(electionsHtml, 'utf8')
            : req.url === IN_SOS_PAGE_URL
              ? Buffer.from(candidateInfoHtml, 'utf8')
              : Buffer.from(wb);
        await consume(Readable.from([bytes]), {
          status: 200,
          finalUrl: req.url,
          contentType: 'application/octet-stream',
        });
        return {
          kind: 'streamed',
          status: 200,
          finalUrl: req.url,
          bytes: bytes.byteLength,
          aborted: false,
        };
      },
    } as unknown as Fetcher;
    const bucket = createMemoryBucket();
    const ctx: AdapterContext = {
      run: {
        bucket,
        fetcher,
        now: new Date('2026-12-30T09:29:00.000Z'),
        today: '2026-12-30',
        runId: 'test-in-sos',
        dryRun: false,
        log: { info: () => undefined, warn: () => undefined, error: () => undefined },
      } as unknown as AdapterContext['run'],
      parse: EMPTY,
      previous: null,
    };
    const snap = await inSos.fetch(ctx);
    if (snap === null) {
      throw new Error('expected snapshot');
    }
    expect(requested).toEqual([IN_SOS_ELECTIONS_URL, IN_SOS_PAGE_URL, xlsxUrl]);
    const saved = await bucket.getBytes(snap.bodyKey);
    if (saved === null) {
      throw new Error('expected saved snapshot body');
    }
    const parsed = parseInLists(saved);
    expect(parsed.errors).toBe(0);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]?.row.name).toBe('Riley Park');
    expect(parsed.rows[0]?.row.election_date).toBe('2026-05-05');
    expect(FilingFetchError.name).toBe('FilingFetchError');
  });
});

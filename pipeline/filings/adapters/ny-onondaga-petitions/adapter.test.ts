import { Readable } from 'node:stream';
import { AllowedFilingRowSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, Fetcher } from '../../../lib/fetch/types.ts';
import type { PositionedPdfItem } from '../../../lib/pdf-columns.ts';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import { fixtureContext } from '../../../templates/__fixtures__/zz-fake-fetcher.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { ParseContext } from '../../types.ts';
import {
  NY_ONONDAGA_HUB_URL,
  NY_ONONDAGA_SOURCE_ID,
  NY_ONONDAGA_STATE,
  classifyOnondagaCategory,
  createNyOnondagaPetitions,
  discoverOnondagaPetitionLinks,
  nyOnondagaPetitions,
  parseNyOnondagaPetitions,
  parseOnondagaDate,
  parseOnondagaPetitionPdfPages,
  reduceOnondagaPetitionEditions,
  stripTrailingSignatureCount,
} from './adapter.ts';

function buildParseContext(): ParseContext {
  return {
    state: 'NY',
    today: '2026-05-30',
    checkedAt: '2026-05-30T12:00:00.000Z',
    jurisdictions: [
      { key: 'state:NY', name: 'New York', kind: 'state', parentKey: null },
      { key: 'tiger:county:36067', name: 'Onondaga County', kind: 'county', parentKey: 'state:NY' },
    ],
    districts: [],
    offices: [
      {
        slug: 'ny-onondaga-town-justice',
        title: 'Town Justice',
        officeTypeId: 'municipal-judge',
        jurisdictionKey: 'tiger:county:36067',
        districtKey: 'tiger:county:36067',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ny-onondaga-county-legislator-district-4',
        title: 'County Legislator District 4',
        officeTypeId: 'county-council',
        jurisdictionKey: 'tiger:county:36067',
        districtKey: 'onondaga:leg4',
        seats: 1,
        placeholder: false,
      },
    ],
    elections: [],
    tracks: [],
    officeholders: [],
  };
}

function pdfLine(y: number, cols: readonly [number, string][]): PositionedPdfItem[] {
  return cols.map(([x, str]) => ({ x, y, str, width: Math.max(20, str.length * 6) }));
}

function fakeStreamFetcher(responses: Readonly<Record<string, Uint8Array | string>>): Fetcher {
  const stream: Fetcher['stream'] = async (req: FetchRequest, consume) => {
    const payload = responses[req.url];
    if (payload === undefined) {
      return { kind: 'error', status: 404, reason: 'http_status' };
    }
    const buf = typeof payload === 'string' ? Buffer.from(payload, 'utf8') : Buffer.from(payload);
    const outcome = await consume(Readable.from([buf]), {
      status: 200,
      contentType: req.url.endsWith('.pdf') ? 'application/pdf' : 'text/html',
      etag: null,
      lastModified: null,
      contentRange: null,
      contentLength: buf.byteLength,
    });
    return {
      kind: 'streamed',
      status: 200,
      finalUrl: req.url,
      bytes: buf.byteLength,
      aborted: outcome === 'abort',
    };
  };
  return { stream } as unknown as Fetcher;
}

describe('ny-onondaga-petitions adapter (CR-31)', () => {
  it('exports adapter metadata with id ny-onondaga-petitions and coversLocalOffices=true', () => {
    expect(nyOnondagaPetitions.id).toBe(NY_ONONDAGA_SOURCE_ID);
    expect(nyOnondagaPetitions.state).toBe(NY_ONONDAGA_STATE);
    expect(nyOnondagaPetitions.class).toBe('single_file');
    expect(nyOnondagaPetitions.conditional).toBe(false);
    expect(nyOnondagaPetitions.coversLocalOffices).toBe(true);
  });

  it('discovers designating, ultimate, valid-petition, and objection PDFs dynamically from the filings hub without hard-coding 2025 URLs', () => {
    const html = `
      <html><body>
        <a href="https://onondaga.gov/elections/wp-content/uploads/sites/191/2026/05/Designating-Petitions-2026.pdf">2026 Designating Petitions</a>
        <a href="https://onondaga.gov/elections/wp-content/uploads/sites/191/2026/06/UltimatePetitionReport-6.4.26.pdf">Ultimate Petition Report</a>
        <a href="https://onondaga.gov/elections/wp-content/uploads/sites/191/2026/05/052626-Filing.pdf">Valid Petition Filing Report</a>
        <a href="https://onondaga.gov/elections/wp-content/uploads/sites/191/2026/05/OBJECTIONREPORT-5.29.26.pdf">Objection Report</a>
        <a href="https://evil.example.com/OBJECTIONREPORT-5.29.26.pdf">Off-host ignored</a>
      </body></html>
    `;
    const links = discoverOnondagaPetitionLinks(html, NY_ONONDAGA_HUB_URL);
    expect(links.designatingReport).toContain('Designating-Petitions-2026.pdf');
    expect(links.ultimateReport).toContain('UltimatePetitionReport-6.4.26.pdf');
    expect(links.validPetitionReport).toContain('052626-Filing.pdf');
    expect(links.objectionReport).toContain('OBJECTIONREPORT-5.29.26.pdf');
    expect(links.allLinks).toHaveLength(4);
  });

  it('handles cross-page office rows, pre-break dates with post-break labels (25-000361), 1753 placeholder dates, trailing signature counts, party columns, and non-candidate exclusions', () => {
    const page1: PositionedPdfItem[] = [
      ...pdfLine(760, [[30, 'Onondaga County Board of Elections']]),
      // Petition 25-000361 with independent ballot line 'IND' and Town Justice 103 (signature count)
      ...pdfLine(720, [
        [30, '25-000361'],
        [130, 'IND'],
        [200, 'Town Justice 103'],
        [400, 'Petition Valid'],
      ]),
      ...pdfLine(700, [
        [40, '1. Alice Rivera'],
        [330, 'BLK'],
        [400, 'Candidate Status: Valid'],
      ]),
      // Non-candidate contact / objector / filing rep lines must NEVER become candidates
      ...pdfLine(685, [[40, 'Contact: Jordan Contact']]),
      ...pdfLine(670, [[40, 'Objector: Morgan Objector']]),
      ...pdfLine(655, [[40, 'Filing Representative: Taylor Rep']]),
      // Pre-break acceptance dates + filing timestamp printed BEFORE page break
      ...pdfLine(60, [[200, '04/05/2025, 04/06/2025, 04/07/2025 02:15 PM']]),
    ];

    const page2: PositionedPdfItem[] = [
      ...pdfLine(760, [[30, 'Page 2 of 2']]),
      // Post-break labels attaching pre-break dates to carried pendingCandidate on petition 25-000361
      ...pdfLine(735, [[400, 'Acc']]),
      ...pdfLine(720, [[400, 'Filed']]),
      // SQL 1753 placeholder authorization date -> nulled with invalid_placeholder_date
      ...pdfLine(705, [[200, 'Auth 01/01/1753']]),
      // Cross-page continuation: second candidate under carried Town Justice office with Decl + Sub
      ...pdfLine(680, [
        [40, '2. Devon Carter'],
        [330, 'DEM'],
        [400, 'Decl Sub'],
      ]),
      // New petition with Judicial Convention Delegate + State Committee + civic cross-party enrollment
      ...pdfLine(640, [
        [30, '25-000400'],
        [130, 'CON'],
        [200, 'County Legislator District 4'],
        [400, 'Petition Valid'],
      ]),
      ...pdfLine(620, [
        [40, '1. Casey Quinn'],
        [330, 'REP'],
        [400, 'Acc 04/10/2025'],
      ]),
      ...pdfLine(590, [
        [30, '25-000500'],
        [130, 'DEM'],
        [200, 'Judicial Convention Delegate 5th Judicial District'],
      ]),
      ...pdfLine(570, [
        [40, '1. Jordan Patel'],
        [330, 'DEM'],
        [400, 'Valid'],
      ]),
      ...pdfLine(540, [
        [30, '25-000600'],
        [130, 'REP'],
        [200, 'Member of State Committee 128th Assembly District'],
      ]),
      ...pdfLine(520, [
        [40, '1. Morgan Ellis'],
        [330, 'REP'],
        [400, 'Valid'],
      ]),
    ];

    const parsed = parseOnondagaPetitionPdfPages([page1, page2], {
      county: 'Onondaga',
      cycle: 2025,
      edition: 'ultimate',
      sourceUrl: NY_ONONDAGA_HUB_URL,
    });

    expect(parsed.excludedNonCandidateLines).toBe(3);
    expect(parsed.civic).toHaveLength(3);
    expect(parsed.judicialDelegates).toHaveLength(1);
    expect(parsed.stateCommittee).toHaveLength(1);

    const alice = parsed.civic.find((r) => r.candidateName === 'Alice Rivera');
    expect(alice).toMatchObject({
      petitionId: '25-000361',
      officeText: 'Town Justice',
      signaturesRequired: 103,
      petitionPartyCode: 'IND',
      candidatePartyCode: 'BLK',
      isIndependentBallotLine: true,
      accepted: true,
      acceptanceDates: ['2025-04-05', '2025-04-06'],
      filedAt: '2025-04-07',
      authorizationDate: null,
      reviewReasons: ['invalid_placeholder_date'],
      petitionDisposition: 'valid',
      candidateStatus: 'valid',
    });

    const devon = parsed.civic.find((r) => r.candidateName === 'Devon Carter');
    expect(devon).toMatchObject({
      petitionId: '25-000361',
      officeText: 'Town Justice',
      declined: true,
      substituted: true,
      candidatePartyCode: 'DEM',
    });

    const casey = parsed.civic.find((r) => r.candidateName === 'Casey Quinn');
    expect(casey).toMatchObject({
      petitionPartyCode: 'CON',
      candidatePartyCode: 'REP',
      isIndependentBallotLine: false,
      officeText: 'County Legislator District 4',
      signaturesRequired: null,
      accepted: true,
      acceptanceDates: ['2025-04-10'],
    });

    expect(parsed.judicialDelegates[0]?.candidateName).toBe('Jordan Patel');
    expect(parsed.stateCommittee[0]?.candidateName).toBe('Morgan Ellis');
  });

  it('joins valid-petition and objection reports by (county, cycle, petitionId, line), keeps unmatched committee objections, and NEVER transfers petition/objection disposition onto candidateStatus', () => {
    const validPetitions = [
      {
        county: 'Onondaga',
        cycle: 2026,
        petitionId: '26-000101',
        line: 1,
        officeText: 'Town Justice 103',
        signaturesRequired: 103,
        petitionPartyCode: 'DEM',
        petitionDisposition: 'valid' as const,
        sourceUrl: 'https://onondaga.gov/elections/wp-content/uploads/2026/05/052626-Filing.pdf',
      },
      {
        county: 'Onondaga',
        cycle: 2026,
        petitionId: '26-000101',
        line: 2,
        officeText: 'Town Justice 103',
        signaturesRequired: 103,
        petitionPartyCode: 'DEM',
        petitionDisposition: 'valid' as const,
        sourceUrl: 'https://onondaga.gov/elections/wp-content/uploads/2026/05/052626-Filing.pdf',
      },
    ];

    const objections = [
      // Inside a VALID petition with NOT SUSTAINED objection, candidate is STILL invalid!
      {
        county: 'Onondaga',
        cycle: 2026,
        petitionId: '26-000101',
        line: 1,
        category: 'civic' as const,
        officeText: 'Town Justice 103',
        candidateName: 'Alice Rivera',
        petitionPartyCode: 'DEM',
        candidatePartyCode: 'BLK',
        candidateStatus: 'invalid' as const,
        objectionDisposition: 'not_sustained' as const,
        sourceUrl:
          'https://onondaga.gov/elections/wp-content/uploads/2026/05/OBJECTIONREPORT-5.29.26.pdf',
      },
      // Inside a VALID petition, candidate status is BLANK — must remain blank!
      {
        county: 'Onondaga',
        cycle: 2026,
        petitionId: '26-000101',
        line: 2,
        category: 'civic' as const,
        officeText: 'Town Justice 103',
        candidateName: 'Devon Carter',
        petitionPartyCode: 'DEM',
        candidatePartyCode: 'DEM',
        candidateStatus: 'blank' as const,
        objectionDisposition: 'not_sustained' as const,
        sourceUrl:
          'https://onondaga.gov/elections/wp-content/uploads/2026/05/OBJECTIONREPORT-5.29.26.pdf',
      },
      // Unmatched Pompey Republican committee objection across 5 EDs (kept intact!)
      ...[1, 2, 3, 4, 5].map((ed) => ({
        county: 'Onondaga',
        cycle: 2026,
        petitionId: '26-000900',
        line: ed,
        category: 'party_committee' as const,
        officeText: `Pompey Republican Committee ED ${String(ed)}`,
        candidateName: `Taylor Brooks ${String(ed)}`,
        petitionPartyCode: 'REP',
        candidatePartyCode: 'REP',
        candidateStatus: 'valid' as const,
        objectionDisposition: 'not_sustained' as const,
        sourceUrl:
          'https://onondaga.gov/elections/wp-content/uploads/2026/05/OBJECTIONREPORT-5.29.26.pdf',
      })),
    ];

    const reduced = reduceOnondagaPetitionEditions({
      validPetitionRows: validPetitions,
      objectionRows: objections,
      earlierEditions: [],
    });

    expect(reduced.joined).toHaveLength(2);
    expect(reduced.joined[0]).toMatchObject({
      candidateName: 'Alice Rivera',
      officeText: 'Town Justice',
      signaturesRequired: 103,
      petitionDisposition: 'valid',
      objectionDisposition: 'not_sustained',
      candidateStatus: 'invalid',
      matchedValidPetition: true,
    });
    expect(reduced.joined[1]).toMatchObject({
      candidateName: 'Devon Carter',
      petitionDisposition: 'valid',
      objectionDisposition: 'not_sustained',
      candidateStatus: 'blank',
      matchedValidPetition: true,
    });
    expect(reduced.unmatchedObjections).toHaveLength(5);
    expect(reduced.unmatchedObjections.every((r) => !r.matchedValidPetition)).toBe(true);
  });

  it('fetches hub + PDFs, persists sanitized snapshot, and parses withdrawn/disqualified/filed civic rows while withholding non-civic rows', async () => {
    const pdfUrl =
      'https://onondaga.gov/elections/wp-content/uploads/sites/191/2026/05/Designating-Petitions-2026.pdf';
    const hubHtml = `<html><body><a href="${pdfUrl}">Designating Petitions</a></body></html>`;
    const fetcher = fakeStreamFetcher({
      [NY_ONONDAGA_HUB_URL]: hubHtml,
      [pdfUrl]: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
    });
    const fakePages: PositionedPdfItem[][] = [
      [
        ...pdfLine(720, [
          [30, '26-000111'],
          [130, 'DEM'],
          [200, 'Town Justice 103'],
          [400, 'Petition Valid'],
        ]),
        ...pdfLine(700, [
          [40, '1. Alice Rivera'],
          [330, 'DEM'],
          [400, 'Valid'],
        ]),
        ...pdfLine(680, [
          [40, '2. Devon Carter'],
          [330, 'DEM'],
          [400, 'Decl'],
        ]),
        ...pdfLine(660, [
          [40, '3. Jordan Patel'],
          [330, 'DEM'],
          [400, 'Candidate Status: Invalid'],
        ]),
        ...pdfLine(620, [
          [30, '26-000222'],
          [130, 'DEM'],
          [200, 'Judicial Convention Delegate'],
        ]),
        ...pdfLine(600, [
          [40, '1. Casey Quinn'],
          [330, 'DEM'],
          [400, 'Valid'],
        ]),
      ],
    ];

    const bucket = createMemoryBucket();
    const adapter = createNyOnondagaPetitions({
      fetcher,
      readPdf: () => Promise.resolve(fakePages),
    });
    const run = fixtureContext({ bucket, fetcher, now: new Date('2026-05-30T12:00:00.000Z') });
    const parse = buildParseContext();

    const snap = await adapter.fetch({ run, parse, previous: null });
    expect(snap).not.toBeNull();
    const rawBytes = snap ? await bucket.getBytes(snap.bodyKey) : null;
    expect(rawBytes).not.toBeNull();
    if (rawBytes === null) return;

    const res = adapter.parse(rawBytes, parse);
    expect(res.errors).toBe(0);
    expect(res.withheld).toBe(1); // Judicial delegate withheld from civic filing rows
    expect(res.rows).toHaveLength(3);
    for (const filing of res.rows) {
      expect(AllowedFilingRowSchema.safeParse(filing.row).success).toBe(true);
    }
    expectNoPersonalData(res.rows);

    expect(res.rows.find((r) => r.row.name === 'Alice Rivera')?.row.status).toBe('filed');
    expect(res.rows.find((r) => r.row.name === 'Devon Carter')?.row.status).toBe('withdrawn');
    expect(res.rows.find((r) => r.row.name === 'Jordan Patel')?.row.status).toBe('disqualified');
    expect(res.rows.find((r) => r.row.name === 'Alice Rivera')?.officeHint).toBe(
      'ny-onondaga-town-justice',
    );
  });

  it('validates helper edge cases and error handling', async () => {
    expect(parseOnondagaDate('1753-01-01')).toEqual({ iso: null, isPlaceholder1753: true });
    expect(parseOnondagaDate('01/01/1753')).toEqual({ iso: null, isPlaceholder1753: true });
    expect(stripTrailingSignatureCount('Town Justice 103')).toEqual({
      officeText: 'Town Justice',
      signaturesRequired: 103,
    });
    expect(stripTrailingSignatureCount('County Legislator District 12')).toEqual({
      officeText: 'County Legislator District 12',
      signaturesRequired: null,
    });
    expect(classifyOnondagaCategory('Judicial Convention Delegate')).toBe('judicial_delegate');
    expect(classifyOnondagaCategory('Member of State Committee')).toBe('state_committee');
    expect(classifyOnondagaCategory('Pompey Republican Committee')).toBe('party_committee');
    expect(classifyOnondagaCategory('Town Justice')).toBe('civic');

    expect(() =>
      parseNyOnondagaPetitions(new TextEncoder().encode('not json'), buildParseContext()),
    ).toThrow(FilingFormatError);

    const fetcher = fakeStreamFetcher({
      [NY_ONONDAGA_HUB_URL]: '<html><body>No PDFs</body></html>',
    });
    const adapter = createNyOnondagaPetitions({ fetcher });
    const run = fixtureContext({
      bucket: createMemoryBucket(),
      fetcher,
      now: new Date('2026-05-30T12:00:00.000Z'),
    });
    await expect(
      adapter.fetch({ run, parse: buildParseContext(), previous: null }),
    ).rejects.toThrow(FilingFetchError);
  });

  it('skips Petition Standard Report furniture/slugs and parses tabular Objection Report rows without emitting objectors or party committees as civic rows', () => {
    const standardSummaryPage: PositionedPdfItem[] = [
      ...pdfLine(711, [
        [18, 'Onondaga County Board of Elections'],
        [562, 'Page 1'],
      ]),
      ...pdfLine(695, [
        [18, 'Petition Standard Report'],
        [509, '5/26/2026 5:05 PM'],
      ]),
      ...pdfLine(668, [
        [18, 'Petition ID'],
        [90, 'Petition Name'],
        [306, 'Disposition'],
        [378, 'Type'],
        [421, 'Filed Date'],
        [478, 'Party'],
      ]),
      ...pdfLine(649, [
        [18, '26-000509'],
        [90, 'DEW_TOWN SUPERVISOR_MERCER_DEM'],
        [306, 'VALID'],
        [378, 'CNOM'],
        [421, '03/18/2026'],
        [478, 'DEM'],
      ]),
      ...pdfLine(40, [[18, 'User ID: SAMPLE\\clerk01']]),
    ];
    const summaryParsed = parseOnondagaPetitionPdfPages([standardSummaryPage], {
      county: 'Onondaga',
      cycle: 2026,
      edition: 'valid_petition',
      sourceUrl: 'https://onondaga.gov/elections/wp-content/uploads/2026/05/052626-Filing.pdf',
    });
    expect(summaryParsed.rows).toEqual([]);

    const objectionPage: PositionedPdfItem[] = [
      ...pdfLine(546, [
        [53, 'Petition ID Petition Party'],
        [142, 'Candidate Name'],
        [194, 'Objector Name'],
        [246, 'Candidate Status'],
        [297, 'Office Type Office Description'],
        [400, 'Signatures Req.'],
        [452, 'General File Date'],
      ]),
      ...pdfLine(531, [
        [53, '26-000631 DEM'],
        [142, 'ALEX MERCER'],
        [194, 'TAYLOR OBJECTOR'],
        [246, 'VALID'],
        [297, 'COUNTY LEGISLATURE'],
        [349, 'COUNTY LEGISLATIVE DISTRICT 11'],
        [431, '320'],
        [459, '4/9/2026 FILED'],
        [556, '4/15/2026 NOT SUSTAINED'],
      ]),
      ...pdfLine(516, [
        [53, '26-000632 DEM'],
        [142, 'JORDAN VANCE TAYLOR OBJECTOR'],
        [246, 'INVALID'],
        [297, 'TOWN JUSTICE'],
        [349, 'TOWN JUSTICE 103'],
        [459, '4/9/2026 FILED'],
      ]),
      ...pdfLine(500, [
        [53, '26-000601 REP'],
        [142, 'CASEY QUINN'],
        [194, 'MORGAN OBJECTOR'],
        [246, 'VALID'],
        [297, 'COUNTY COMMITTEE'],
        [349, 'Pompey/000/001-CC-Republican'],
        [437, '18'],
        [459, '4/6/2026 FILED'],
      ]),
    ];

    const objParsed = parseOnondagaPetitionPdfPages([objectionPage], {
      county: 'Onondaga',
      cycle: 2026,
      edition: 'objection',
      sourceUrl: 'https://onondaga.gov/elections/wp-content/uploads/2026/05/OBJECTIONREPORT.pdf',
    });
    expect(objParsed.civic).toHaveLength(2);
    expect(objParsed.partyCommittee).toHaveLength(1);
    expect(objParsed.civic[0]).toMatchObject({
      petitionId: '26-000631',
      petitionPartyCode: 'DEM',
      candidateName: 'ALEX MERCER',
      officeText: 'COUNTY LEGISLATIVE DISTRICT 11',
      signaturesRequired: 320,
      candidateStatus: 'valid',
      objectionDisposition: 'not_sustained',
      filedAt: '2026-04-09',
    });
    expect(objParsed.civic[1]).toMatchObject({
      candidateName: 'JORDAN VANCE',
      officeText: 'TOWN JUSTICE',
      signaturesRequired: 103,
      candidateStatus: 'invalid',
    });

    const snap = Buffer.from(
      JSON.stringify({ version: 1, cycle: 2026, electionDate: '2026-06-23', rows: objParsed.rows }),
      'utf8',
    );
    const finalRes = parseNyOnondagaPetitions(snap, buildParseContext());
    expect(finalRes.errors).toBe(0);
    expect(finalRes.rows).toHaveLength(2);
    expect(finalRes.withheld).toBe(1);
    expectNoPersonalData(finalRes.rows);
  });
});

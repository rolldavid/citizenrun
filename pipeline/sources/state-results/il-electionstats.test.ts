import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../env.ts';
import type { ParseContext } from '../../filings/types.ts';
import { NO_FETCHER, createRunContext } from '../../lib/runner.ts';
import { foldUnitName } from '../../stages/contests/resolve.ts';
import type { UnitIndexEntry } from '../../stages/contests/resolve.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { InventoryResolveContext } from './contest.ts';
import { ilCountyPdfResults } from './il-county-pdfs.ts';
import {
  IL_ELECTIONSTATS_COUNTIES,
  assertIlElectionStatsCsvUrl,
  buildIlElectionStatsCsvUrl,
  composeIlElectionStatsContestName,
  deriveVoteForFromBallotCounts,
  ilElectionStatsResults,
  parseIlElectionStatsCsvStream,
} from './il-electionstats.ts';
import { runStateResults } from './index.ts';
import { ExportSidecarSchema, exportKey } from './store.ts';
import { ResultsFormatError } from './types.ts';

const ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'fixture',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'fixture',
  DATA_SECRET_ACCESS_KEY: 'fixture',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'error',
  PIPELINE_RUN_ID: 'fixture-run',
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});

const HEADER = [
  'contest_id',
  'election_date',
  'election_type',
  'primary_party',
  'is_voter_statistics',
  'question_number',
  'question_text',
  'question_type',
  'question_grouping',
  'office_name',
  'district_type',
  'district_name',
  'candidate_name',
  'is_pseudocandidate',
  'candidate_party',
  'candidate_party_2',
  'candidate_party3',
  'candidate_party4',
  'candidate_for_retention_or_recall',
  'granular_division_type',
  'granular_division_name',
  'votes',
].join(',');

/** Realistic Hancock County April 2025 CSV with both normal contests and 0-ballot contests. */
const HANCOCK_2025_CSV = [
  HEADER,
  // Voter statistics row -> skipped
  '1,"2025-04-01 00:00:00",Consolidated,,1,,,,,"Registered Voters",County,Hancock,"Registered Voters",1,,,,,,Precinct,"CARTHAGE 1",1200',
  // Contest 3000: Carthage City Mayor (1 seat derived from (82+41)/123 = 1 and (66+35)/101 = 1)
  '3000,"2025-04-01 00:00:00",Consolidated,,0,,,,,"City Mayor",City,Carthage,"Gary Smith",0,Democratic,,,,,Precinct,"CARTHAGE 1",82',
  '3000,"2025-04-01 00:00:00",Consolidated,,0,,,,,"City Mayor",City,Carthage,"Gary Smith",0,Democratic,,,,,Precinct,"CARTHAGE 2",66',
  '3000,"2025-04-01 00:00:00",Consolidated,,0,,,,,"City Mayor",City,Carthage,Overvotes,1,,,,,,Precinct,"CARTHAGE 1",0',
  '3000,"2025-04-01 00:00:00",Consolidated,,0,,,,,"City Mayor",City,Carthage,Overvotes,1,,,,,,Precinct,"CARTHAGE 2",0',
  '3000,"2025-04-01 00:00:00",Consolidated,,0,,,,,"City Mayor",City,Carthage,Undervotes,1,,,,,,Precinct,"CARTHAGE 1",41',
  '3000,"2025-04-01 00:00:00",Consolidated,,0,,,,,"City Mayor",City,Carthage,Undervotes,1,,,,,,Precinct,"CARTHAGE 2",35',
  '3000,"2025-04-01 00:00:00",Consolidated,,0,,,,,"City Mayor",City,Carthage,"Total Votes Cast",1,,,,,,Precinct,"CARTHAGE 1",82',
  '3000,"2025-04-01 00:00:00",Consolidated,,0,,,,,"City Mayor",City,Carthage,"Total Ballots Cast",1,,,,,,Precinct,"CARTHAGE 1",123',
  '3000,"2025-04-01 00:00:00",Consolidated,,0,,,,,"City Mayor",City,Carthage,"Total Votes Cast",1,,,,,,Precinct,"CARTHAGE 2",66',
  '3000,"2025-04-01 00:00:00",Consolidated,,0,,,,,"City Mayor",City,Carthage,"Total Ballots Cast",1,,,,,,Precinct,"CARTHAGE 2",101',
  // Contest 3010: Carthage Township Board of Trustees — prints 0 ballots (like 54/204 Hancock 2025 contests!)
  '3010,"2025-04-01 00:00:00",Consolidated,,0,,,,,"Board of Trustees",Township,Carthage,"Jane Miller",0,Nonpartisan,,,,,Precinct,"CARTHAGE 1",120',
  '3010,"2025-04-01 00:00:00",Consolidated,,0,,,,,"Board of Trustees",Township,Carthage,"Paul Carter",0,Nonpartisan,,,,,Precinct,"CARTHAGE 1",115',
  '3010,"2025-04-01 00:00:00",Consolidated,,0,,,,,"Board of Trustees",Township,Carthage,"Nora Vance",0,Nonpartisan,,,,,Precinct,"CARTHAGE 1",110',
  '3010,"2025-04-01 00:00:00",Consolidated,,0,,,,,"Board of Trustees",Township,Carthage,"Sam Ortiz",0,Nonpartisan,,,,,Precinct,"CARTHAGE 1",105',
  '3010,"2025-04-01 00:00:00",Consolidated,,0,,,,,"Board of Trustees",Township,Carthage,"Mark Bell",0,Nonpartisan,,,,,Precinct,"CARTHAGE 1",60',
  '3010,"2025-04-01 00:00:00",Consolidated,,0,,,,,"Board of Trustees",Township,Carthage,"Total Votes Cast",1,,,,,,Precinct,"CARTHAGE 1",510',
  '3010,"2025-04-01 00:00:00",Consolidated,,0,,,,,"Board of Trustees",Township,Carthage,"Total Ballots Cast",1,,,,,,Precinct,"CARTHAGE 1",0',
  // Ballot referendum -> skipped
  '3099,"2025-04-01 00:00:00",Consolidated,,0,1,"Shall the tax rate increase?",Referendum,,Referendum,City,Carthage,Yes,0,,,,,,Precinct,"CARTHAGE 1",200',
  '3099,"2025-04-01 00:00:00",Consolidated,,0,1,"Shall the tax rate increase?",Referendum,,Referendum,City,Carthage,No,0,,,,,,Precinct,"CARTHAGE 1",150',
].join('\n');

/** Madison County April 2023 CSV slice for Collinsville CUSD 10 (4 seats up, crosses Madison & St. Clair). */
const MADISON_2023_COLLINSVILLE_CSV = [
  HEADER,
  // 4-seat school board contest: Total Votes Cast = 7200, Undervotes = 800, Overvotes = 0, Total Ballots Cast = 2000 -> (7200+800)/2000 = 4 seats!
  '6540,"2023-04-04 00:00:00",Consolidated,,0,,,,,"Board of Education","School District","Collinsville CUSD 10","Alice Mercer",0,Nonpartisan,,,,,Precinct,"COLLINSVILLE 1",1000',
  '6540,"2023-04-04 00:00:00",Consolidated,,0,,,,,"Board of Education","School District","Collinsville CUSD 10","Alice Mercer",0,Nonpartisan,,,,,Precinct,"COLLINSVILLE 2",800',
  '6540,"2023-04-04 00:00:00",Consolidated,,0,,,,,"Board of Education","School District","Collinsville CUSD 10","Bob Reyes",0,Nonpartisan,,,,,Precinct,"COLLINSVILLE 1",900',
  '6540,"2023-04-04 00:00:00",Consolidated,,0,,,,,"Board of Education","School District","Collinsville CUSD 10","Bob Reyes",0,Nonpartisan,,,,,Precinct,"COLLINSVILLE 2",750',
  '6540,"2023-04-04 00:00:00",Consolidated,,0,,,,,"Board of Education","School District","Collinsville CUSD 10","Carol Chen",0,Nonpartisan,,,,,Precinct,"COLLINSVILLE 1",800',
  '6540,"2023-04-04 00:00:00",Consolidated,,0,,,,,"Board of Education","School District","Collinsville CUSD 10","Carol Chen",0,Nonpartisan,,,,,Precinct,"COLLINSVILLE 2",700',
  '6540,"2023-04-04 00:00:00",Consolidated,,0,,,,,"Board of Education","School District","Collinsville CUSD 10","Evan Brooks",0,Nonpartisan,,,,,Precinct,"COLLINSVILLE 1",700',
  '6540,"2023-04-04 00:00:00",Consolidated,,0,,,,,"Board of Education","School District","Collinsville CUSD 10","Evan Brooks",0,Nonpartisan,,,,,Precinct,"COLLINSVILLE 2",500',
  '6540,"2023-04-04 00:00:00",Consolidated,,0,,,,,"Board of Education","School District","Collinsville CUSD 10","Diana P. Morales",0,Nonpartisan,,,,,Precinct,"COLLINSVILLE 1",600',
  '6540,"2023-04-04 00:00:00",Consolidated,,0,,,,,"Board of Education","School District","Collinsville CUSD 10","Diana P. Morales",0,Nonpartisan,,,,,Precinct,"COLLINSVILLE 2",450',
  '6540,"2023-04-04 00:00:00",Consolidated,,0,,,,,"Board of Education","School District","Collinsville CUSD 10","Write-Ins",1,,,,,,Precinct,"COLLINSVILLE 1",14',
  '6540,"2023-04-04 00:00:00",Consolidated,,0,,,,,"Board of Education","School District","Collinsville CUSD 10","Total Votes Cast",1,,,,,,Precinct,"COLLINSVILLE 1",4014',
  '6540,"2023-04-04 00:00:00",Consolidated,,0,,,,,"Board of Education","School District","Collinsville CUSD 10","Undervotes",1,,,,,,Precinct,"COLLINSVILLE 1",386',
  '6540,"2023-04-04 00:00:00",Consolidated,,0,,,,,"Board of Education","School District","Collinsville CUSD 10","Overvotes",1,,,,,,Precinct,"COLLINSVILLE 1",0',
  '6540,"2023-04-04 00:00:00",Consolidated,,0,,,,,"Board of Education","School District","Collinsville CUSD 10","Total Ballots Cast",1,,,,,,Precinct,"COLLINSVILLE 1",1100',
  '6540,"2023-04-04 00:00:00",Consolidated,,0,,,,,"Board of Education","School District","Collinsville CUSD 10","Total Votes Cast",1,,,,,,Precinct,"COLLINSVILLE 2",3200',
  '6540,"2023-04-04 00:00:00",Consolidated,,0,,,,,"Board of Education","School District","Collinsville CUSD 10","Undervotes",1,,,,,,Precinct,"COLLINSVILLE 2",400',
  '6540,"2023-04-04 00:00:00",Consolidated,,0,,,,,"Board of Education","School District","Collinsville CUSD 10","Overvotes",1,,,,,,Precinct,"COLLINSVILLE 2",0',
  '6540,"2023-04-04 00:00:00",Consolidated,,0,,,,,"Board of Education","School District","Collinsville CUSD 10","Total Ballots Cast",1,,,,,,Precinct,"COLLINSVILLE 2",900',
  // Special district contest in Madison (Glen Carbon Centennial Library District)
  '6528,"2023-04-04 00:00:00",Consolidated,,0,,,,,"Library Trustee","Library District","Glen Carbon Centennial","Kevin Shea",0,Nonpartisan,,,,,Precinct,"EDWARDSVILLE 10",270',
  '6528,"2023-04-04 00:00:00",Consolidated,,0,,,,,"Library Trustee","Library District","Glen Carbon Centennial","Total Votes Cast",1,,,,,,Precinct,"EDWARDSVILLE 10",270',
  '6528,"2023-04-04 00:00:00",Consolidated,,0,,,,,"Library Trustee","Library District","Glen Carbon Centennial","Undervotes",1,,,,,,Precinct,"EDWARDSVILLE 10",57',
  '6528,"2023-04-04 00:00:00",Consolidated,,0,,,,,"Library Trustee","Library District","Glen Carbon Centennial","Overvotes",1,,,,,,Precinct,"EDWARDSVILLE 10",0',
  '6528,"2023-04-04 00:00:00",Consolidated,,0,,,,,"Library Trustee","Library District","Glen Carbon Centennial","Total Ballots Cast",1,,,,,,Precinct,"EDWARDSVILLE 10",327',
].join('\n');

async function buildSyntheticPdf(lines: readonly string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  let y = 750;
  for (const line of lines) {
    page.drawText(line, { x: 40, y, size: 9, font });
    y -= 14;
  }
  return new Uint8Array(await doc.save());
}

describe('il-electionstats', () => {
  it('builds verified CSV feed URLs for Madison and Hancock and strictly rejects Hancock PDF URLs', () => {
    expect(IL_ELECTIONSTATS_COUNTIES.map((c) => c.slug)).toEqual(['madison', 'hancock']);
    expect(buildIlElectionStatsCsvUrl('electionhistory.madisoncountyil.gov', '2025-04-01')).toBe(
      'https://electionhistory.madisoncountyil.gov/eng/contests/search/date:2025-04-01/show_granularity_dt_id:7.csv',
    );
    expect(buildIlElectionStatsCsvUrl('electionstats.hancockcounty-il.gov', '2023-04-04')).toBe(
      'https://electionstats.hancockcounty-il.gov/eng/contests/search/date:2023-04-04/show_granularity_dt_id:7.csv',
    );
    expect(ilElectionStatsResults.expectedExportUrls?.('2025-04-01')).toEqual([
      'https://electionhistory.madisoncountyil.gov/eng/contests/search/date:2025-04-01/show_granularity_dt_id:7.csv',
      'https://electionstats.hancockcounty-il.gov/eng/contests/search/date:2025-04-01/show_granularity_dt_id:7.csv',
    ]);
    // Hancock April 2025 PDF (election-night print) MUST be rejected!
    expect(() =>
      assertIlElectionStatsCsvUrl(
        'https://hancockcounty-il.gov/wp-content/uploads/2025/04/Consolidated-April-1-2025-Official-Results.pdf',
      ),
    ).toThrow(ResultsFormatError);
  });

  it('composes canonical Illinois contest titles from office_name, district_type, and district_name', () => {
    expect(composeIlElectionStatsContestName('City Mayor', 'City', 'Carthage')).toBe(
      'City of Carthage City Mayor',
    );
    expect(composeIlElectionStatsContestName('Board of Trustees', 'Township', 'Carthage')).toBe(
      'Carthage Township Board of Trustees',
    );
    expect(
      composeIlElectionStatsContestName(
        'Board of Education',
        'School District',
        'Collinsville CUSD 10',
      ),
    ).toBe('Collinsville CUSD 10 Board of Education');
    expect(
      composeIlElectionStatsContestName(
        'Library Trustee',
        'Library District',
        'Glen Carbon Centennial',
      ),
    ).toBe('Library Trustee of Glen Carbon Centennial Library District');
  });

  it('derives vote-for counts by ballot accounting and returns null when ballots are zero', () => {
    expect(
      deriveVoteForFromBallotCounts({
        totalVotesCast: 7214,
        overvotes: 0,
        undervotes: 786,
        totalBallotsCast: 2000,
      }),
    ).toBe(4);
    expect(
      deriveVoteForFromBallotCounts({
        totalVotesCast: 510,
        overvotes: 0,
        undervotes: 0,
        totalBallotsCast: 0,
      }),
    ).toBeNull();
  });

  it('streams Hancock CSV, strips pseudocandidates and ballot questions, and leaves 0-ballot contests with null magnitude', async () => {
    // Stream in small chunks to verify incremental streaming parser behavior.
    async function* chunked(text: string): AsyncGenerator<string> {
      for (let i = 0; i < text.length; i += 256) {
        await Promise.resolve();
        yield text.slice(i, i + 256);
      }
    }

    const tallies = await parseIlElectionStatsCsvStream(chunked(HANCOCK_2025_CSV), {
      county: 'Hancock County',
      date: '2025-04-01',
    });
    expect(tallies).toHaveLength(2);

    const mayor = tallies.find((t) => t.contestName === 'City of Carthage City Mayor');
    expect(mayor).toEqual({
      contestName: 'City of Carthage City Mayor',
      jurisdictionText: 'Hancock County',
      districtText: 'Carthage',
      partyText: null,
      electionLabel: '2025 Consolidated',
      magnitude: 1,
      candidates: [{ name: 'Gary Smith', partyText: 'Democratic', votes: 148, writeIn: false }],
      writeInTotal: 0,
    });

    const trustees = tallies.find((t) => t.contestName === 'Carthage Township Board of Trustees');
    expect(trustees?.magnitude).toBeNull();
    expect(trustees?.candidates).toHaveLength(5);
  });

  it('seats Hancock 0-ballot multi-member contests via allowOfficeSizeFallback in runStateResults', async () => {
    const bucket = createMemoryBucket();
    const ctx = createRunContext({
      env: ENV,
      now: new Date('2026-12-26T18:00:00.000Z'),
      bucket,
      fetcher: NO_FETCHER,
      log: captureLogger().log,
    });

    const url = buildIlElectionStatsCsvUrl('electionstats.hancockcounty-il.gov', '2025-04-01');
    const key = exportKey(
      ilElectionStatsResults,
      '2025-04-01',
      '2025-05-01',
      '17067-hancock-2025-04-01.csv',
    );
    const bytes = Buffer.from(HANCOCK_2025_CSV, 'utf8');
    const written = await bucket.putBytes(key, bytes, 'text/csv');
    await bucket.putJson(
      `${key}.json`,
      {
        url,
        fetched_at: '2025-05-01T12:00:00.000Z',
        sha256: written.sha256,
        etag: null,
        last_modified: null,
        bytes: written.bytes,
      },
      ExportSidecarSchema,
    );

    const units: readonly UnitIndexEntry[] = [
      {
        key: 'census:170067',
        kind: 'county',
        name: 'Hancock County',
        folded: foldUnitName('Hancock County', []),
        countyGeoids: ['17067'],
        active: true,
      },
      {
        key: 'census:170671',
        kind: 'township',
        name: 'Carthage Township',
        folded: foldUnitName('Carthage Township', []),
        countyGeoids: ['17067'],
        active: true,
      },
    ];
    const parseContext: ParseContext = {
      state: 'IL',
      today: ctx.today,
      checkedAt: ctx.now.toISOString(),
      jurisdictions: [
        { key: 'census:170067', kind: 'county', name: 'Hancock County', parentKey: null },
        {
          key: 'census:170671',
          kind: 'township',
          name: 'Carthage Township',
          parentKey: 'census:170067',
        },
      ],
      districts: [],
      offices: [
        {
          slug: 'il-carthage-township-board-of-trustees',
          title: 'Carthage Township Board of Trustees',
          jurisdictionKey: 'census:170671',
          districtKey: 'tiger:cousub:1706711488',
          officeTypeId: 'township-board',
          seats: 4,
          placeholder: false,
        },
      ],
      elections: [],
      tracks: [],
      officeholders: [],
    };
    const inventory: InventoryResolveContext = {
      rules: [],
      units,
      offices: [],
    };

    const offlineElectionStats = {
      ...ilElectionStatsResults,
      listDates: () => Promise.resolve([]),
      expectedExportUrls: undefined,
      fetchDate: () => Promise.resolve(null),
    };

    const outcome = await runStateResults(ctx, 'IL', {
      parseContext,
      certificationByElectionKey: new Map(),
      inventory,
      sources: [offlineElectionStats],
    });

    expect(outcome.rows).toHaveLength(1);
    const [row] = outcome.rows;
    expect(row?.office_key).toBe('il-carthage-township-board-of-trustees');
    expect(row?.certified).toBe(true);
    expect((row?.candidates ?? []).filter((c) => c.winner).map((c) => c.name)).toEqual([
      'Jane Miller',
      'Paul Carter',
      'Nora Vance',
      'Sam Ortiz',
    ]);
    expect((row?.candidates ?? []).find((c) => c.name === 'Mark Bell')?.winner).toBe(false);
  });

  it('aggregates Madison ElectionStats CSV + St. Clair official abstract PDF for Collinsville CUSD 10 end-to-end', async () => {
    const bucket = createMemoryBucket();
    const ctx = createRunContext({
      env: ENV,
      now: new Date('2026-12-26T18:00:00.000Z'),
      bucket,
      fetcher: NO_FETCHER,
      log: captureLogger().log,
    });

    // Store Madison County April 2023 ElectionStats CSV (where Evan Brooks leads Diana Morales 1200 to 1050)
    const madisonUrl = buildIlElectionStatsCsvUrl(
      'electionhistory.madisoncountyil.gov',
      '2023-04-04',
    );
    const madisonKey = exportKey(
      ilElectionStatsResults,
      '2023-04-04',
      '2023-05-01',
      '17119-madison-2023-04-04.csv',
    );
    const madisonBytes = Buffer.from(MADISON_2023_COLLINSVILLE_CSV, 'utf8');
    const madisonWritten = await bucket.putBytes(madisonKey, madisonBytes, 'text/csv');
    await bucket.putJson(
      `${madisonKey}.json`,
      {
        url: madisonUrl,
        fetched_at: '2023-05-01T12:00:00.000Z',
        sha256: madisonWritten.sha256,
        etag: null,
        last_modified: null,
        bytes: madisonWritten.bytes,
      },
      ExportSidecarSchema,
    );

    // Store St. Clair County April 2023 signed abstract PDF (where Diana Morales surges 900 to 250)
    const stClairUrl =
      'https://www.stclaircountyil.gov/WebDocuments/Departments/CountyClerk/previousResults/2023%20Consolidated%20Election%20Abstract%204-4-23.pdf';
    const stClairPdf = await buildSyntheticPdf([
      'OFFICIAL RESULTS - St. Clair County, Illinois',
      '2023 Consolidated Election - April 4, 2023',
      'Summary Results Report',
      'COLLINSVILLE CUSD 10 BOARD OF EDUCATION',
      'Vote For 4',
      'Candidate TOTAL',
      'ALICE MERCER 600',
      'BOB REYES 500',
      'CAROL CHEN 550',
      'DIANA P MORALES 900',
      'EVAN BROOKS 250',
      'Write-In Totals 6',
      'Total Votes Cast 2,806',
    ]);
    const stClairKey = exportKey(
      ilCountyPdfResults,
      '2023-04-04',
      '2023-05-01',
      '17163-st-clair-2023-04-04.pdf',
    );
    const stClairWritten = await bucket.putBytes(stClairKey, stClairPdf, 'application/pdf');
    await bucket.putJson(
      `${stClairKey}.json`,
      {
        url: stClairUrl,
        fetched_at: '2023-05-01T12:00:00.000Z',
        sha256: stClairWritten.sha256,
        etag: null,
        last_modified: null,
        bytes: stClairWritten.bytes,
      },
      ExportSidecarSchema,
    );

    const units: readonly UnitIndexEntry[] = [
      {
        key: 'census:170119',
        kind: 'county',
        name: 'Madison County',
        folded: foldUnitName('Madison County', []),
        countyGeoids: ['17119'],
        active: true,
      },
      {
        key: 'census:170163',
        kind: 'county',
        name: 'St. Clair County',
        folded: foldUnitName('St. Clair County', []),
        countyGeoids: ['17163'],
        active: true,
      },
      {
        key: 'census:179010',
        kind: 'school_district',
        name: 'Collinsville Community Unit School District 10',
        folded: foldUnitName('Collinsville Community Unit School District 10', []),
        countyGeoids: ['17119', '17163'],
        active: true,
      },
    ];
    const parseContext: ParseContext = {
      state: 'IL',
      today: ctx.today,
      checkedAt: ctx.now.toISOString(),
      jurisdictions: [
        { key: 'census:170119', kind: 'county', name: 'Madison County', parentKey: null },
        { key: 'census:170163', kind: 'county', name: 'St. Clair County', parentKey: null },
        {
          key: 'census:179010',
          kind: 'school_district',
          name: 'Collinsville Community Unit School District 10',
          parentKey: 'census:170119',
        },
      ],
      districts: [],
      offices: [
        {
          slug: 'il-collinsville-cusd-10-board-of-education',
          title: 'Collinsville Community Unit School District 10 Board of Education',
          jurisdictionKey: 'census:179010',
          districtKey: 'tiger:unsd:1710740',
          officeTypeId: 'school-board',
          seats: 7,
          placeholder: false,
        },
      ],
      elections: [],
      tracks: [],
      officeholders: [],
    };
    const inventory: InventoryResolveContext = {
      rules: [],
      units,
      offices: [],
    };

    const offlineElectionStats = {
      ...ilElectionStatsResults,
      listDates: () => Promise.resolve([]),
      expectedExportUrls: undefined,
      fetchDate: () => Promise.resolve(null),
    };
    const offlineCountyPdfs = {
      ...ilCountyPdfResults,
      listDates: () => Promise.resolve([]),
      expectedExportUrls: undefined,
      fetchDate: () => Promise.resolve(null),
    };

    // Madison alone MUST withhold Collinsville CUSD 10!
    const madisonOnly = await runStateResults(ctx, 'IL', {
      parseContext,
      certificationByElectionKey: new Map(),
      inventory,
      sources: [offlineElectionStats],
    });
    expect(madisonOnly.rows).toEqual([]);

    // Madison ElectionStats CSV + St. Clair official abstract PDF combine cleanly and flip 4th seat!
    const combined = await runStateResults(ctx, 'IL', {
      parseContext,
      certificationByElectionKey: new Map(),
      inventory,
      sources: [offlineElectionStats, offlineCountyPdfs],
    });
    expect(combined.rows).toHaveLength(1);
    const [row] = combined.rows;
    expect(row?.office_key).toBe('il-collinsville-cusd-10-board-of-education');
    expect(row?.certified).toBe(true);
    expect((row?.candidates ?? []).filter((c) => c.winner).map((c) => c.name)).toEqual([
      'Alice Mercer',
      'Bob Reyes',
      'Carol Chen',
      'Diana P. Morales',
    ]);
    const evan = (row?.candidates ?? []).find((c) => c.name === 'Evan Brooks');
    expect(evan).toEqual({ name: 'Evan Brooks', party: null, votes: 1450, winner: false });
    expect(row?.total_votes).toBe(10020);
  });
});

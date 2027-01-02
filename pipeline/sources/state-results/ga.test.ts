import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../env.ts';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { createRunContext } from '../../lib/runner.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { resolveResultContest } from './contest.ts';
import {
  GA_ACCG_JUNE_2026_RUNOFF_DATE,
  GA_ACCG_JUNE_2026_RUNOFF_URL,
  GA_ACCG_MAY_2026_URL,
  GA_JURISDICTION_URL,
  GA_OPENELECTIONS_NOV_2025_DATE,
  GA_OPENELECTIONS_NOV_2025_URL,
  GA_UNOPPOSED_PRIMARY_PROVENANCE,
  SOURCE,
  extractGaMediaExportPath,
  extractGaUnopposedPrimaryWinners,
  gaElectionDataUrl,
  gaElectionExportUrl,
  mergeGaMultiCountyTallies,
  parseGaAccgCsv,
  parseGaData,
  parseGaJurisdiction,
  requiresGaNonpartisanMayRunoff,
  selectGaElection,
} from './ga.ts';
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

const JURISDICTION_FIXTURE = JSON.stringify({
  shortName: 'Georgia',
  elections: [
    {
      publicElectionId: '2024NovGen',
      electionDate: '2024-11-05',
      name: [{ languageId: 'en', text: 'November General Election' }],
    },
    {
      publicElectionId: '2024MayGenPri',
      electionDate: '2024-05-21',
      name: [{ languageId: 'en', text: 'May 21, 2024 - General Primary - Nonpartisan Election' }],
    },
    {
      publicElectionId: '2024MayRecount',
      electionDate: '2024-05-21',
      name: [{ languageId: 'en', text: 'RECOUNT - May 21, 2024 District 1' }],
    },
    {
      publicElectionId: '2016NovGen',
      electionDate: '2016-11-08',
      name: [{ languageId: 'en', text: 'November 2016 General Election' }],
    },
  ],
});

const PRIMARY_DATA_FIXTURE = JSON.stringify({
  jurisdiction: { name: [{ languageId: 'en', text: 'Georgia' }] },
  election: {
    name: [{ languageId: 'en', text: 'May 21, 2024 - General Primary - Nonpartisan Election' }],
    electionDate: '2024-05-21',
    isOfficialResults: true,
    isPrimary: false,
  },
  ballotItems: [
    {
      name: [{ languageId: 'en', text: 'US House of Representatives - District 1 - Rep' }],
      voteFor: [{ languageId: 'en', text: 'Vote for 1' }],
      contestType: 'Candidate',
      partyName: null,
      summaryResults: {
        ballotOptions: [
          {
            name: [{ languageId: 'en', text: 'Alex ""Al"" Rivera (I)' }],
            voteCount: 41250,
            party: { abbreviation: 'REP' },
            isWriteIn: false,
            isQualifiedWriteIn: false,
          },
          {
            name: [{ languageId: 'en', text: 'Jordan Vance' }],
            voteCount: 12800,
            party: { abbreviation: 'REP' },
            isWriteIn: false,
            isQualifiedWriteIn: false,
          },
          {
            name: [{ languageId: 'en', text: 'Write-In' }],
            voteCount: 95,
            party: null,
            isWriteIn: true,
            isQualifiedWriteIn: false,
          },
        ],
      },
    },
    {
      name: [{ languageId: 'en', text: 'Supreme Court Justice' }],
      voteFor: [{ languageId: 'en', text: 'Vote for 1' }],
      contestType: 'Candidate',
      partyName: null,
      summaryResults: {
        ballotOptions: [
          {
            name: [{ languageId: 'en', text: 'Morgan Lee (I)' }],
            voteCount: 98100,
            party: null,
            isWriteIn: false,
            isQualifiedWriteIn: false,
          },
        ],
      },
    },
  ],
});

const NOV_DATA_WITH_EXPORT_PATH = JSON.stringify({
  jurisdiction: {
    name: [{ languageId: 'en', text: 'Georgia' }],
    mediaExportPath: 'Georgia/export-2024NovGen.json',
  },
  election: {
    name: [{ languageId: 'en', text: 'November General Election' }],
    electionDate: '2024-11-05',
    isOfficialResults: true,
    isPrimary: false,
  },
  ballotItems: [
    {
      name: [{ languageId: 'en', text: 'US House of Representatives - District 5' }],
      voteFor: [{ languageId: 'en', text: 'Vote for 1' }],
      contestType: 'Candidate',
      partyName: null,
      summaryResults: {
        ballotOptions: [
          {
            name: [{ languageId: 'en', text: 'Nia Carter (I)' }],
            voteCount: 250000,
            party: { abbreviation: 'Dem' },
            isWriteIn: false,
            isQualifiedWriteIn: false,
          },
        ],
      },
    },
  ],
});

const NOV_FULL_CDN_EXPORT = JSON.stringify({
  electionName: 'November General Election',
  results: [
    {
      name: 'US House of Representatives - District 5',
      voteFor: 1,
      contestType: 'Candidate',
      ballotOptions: [
        {
          name: 'Nia Carter (I)',
          voteCount: 250000,
          politicalParty: 'Dem',
          isWriteIn: false,
        },
      ],
    },
  ],
  localResults: [
    {
      name: 'Fulton',
      ballotItems: [
        {
          name: 'US House of Representatives - District 5',
          voteFor: 1,
          contestType: 'Candidate',
          ballotOptions: [{ name: 'Nia Carter (I)', voteCount: 210000, politicalParty: 'Dem' }],
        },
        {
          name: 'County Commissioner - District 2',
          voteFor: 1,
          contestType: 'Candidate',
          ballotOptions: [
            { name: 'Dana Ellis (I)', voteCount: 44120, politicalParty: 'Rep' },
            { name: 'Samira Patel', voteCount: 31200, politicalParty: 'Dem' },
          ],
        },
        {
          name: 'City of Atlanta - Council District 5',
          voteFor: 1,
          contestType: 'Candidate',
          ballotOptions: [
            { name: 'Elena Brooks', voteCount: 6200, politicalParty: '' },
            { name: 'Marcus Reed', voteCount: 5100, politicalParty: '' },
          ],
        },
        {
          name: 'County SPLOST Referendum',
          voteFor: 1,
          contestType: 'Candidate',
          ballotOptions: [
            { name: 'Yes', voteCount: 80000 },
            { name: 'No', voteCount: 20000 },
          ],
        },
      ],
    },
    {
      name: 'DeKalb County',
      ballotItems: [
        {
          name: 'City of Atlanta - Council District 5',
          voteFor: 1,
          contestType: 'Candidate',
          ballotOptions: [
            { name: 'Elena Brooks', voteCount: 1900, politicalParty: '' },
            { name: 'Marcus Reed', voteCount: 3800, politicalParty: '' },
          ],
        },
        {
          name: 'Coroner',
          voteFor: 1,
          contestType: 'Candidate',
          ballotOptions: [{ name: 'Devon Grant (I)', voteCount: 185000, politicalParty: 'Dem' }],
        },
      ],
    },
  ],
});

describe('Georgia official results reader', () => {
  it('parses the jurisdiction listing and selects non-recount statewide elections on shared dates', () => {
    const elections = parseGaJurisdiction(Buffer.from(JURISDICTION_FIXTURE, 'utf8'));
    expect(elections).toHaveLength(4);
    expect(selectGaElection(elections, '2024-05-21')?.id).toBe('2024MayGenPri');
    expect(selectGaElection(elections, '2024-11-05')?.id).toBe('2024NovGen');
    expect(selectGaElection(elections, '2024-01-01')).toBeNull();
  });

  it('builds CDN export URLs and extracts mediaExportPath safely', () => {
    expect(gaElectionExportUrl('2024NovGen')).toBe(
      'https://results.sos.ga.gov/cdn/results/Georgia/export-2024NovGen.json',
    );
    expect(gaElectionExportUrl('Georgia/export-2024NovGen.json')).toBe(
      'https://results.sos.ga.gov/cdn/results/Georgia/export-2024NovGen.json',
    );
    expect(extractGaMediaExportPath(Buffer.from(NOV_DATA_WITH_EXPORT_PATH, 'utf8'))).toBe(
      'Georgia/export-2024NovGen.json',
    );
    expect(extractGaMediaExportPath(Buffer.from(PRIMARY_DATA_FIXTURE, 'utf8'))).toBeNull();
  });

  it('parses primary party suffixes, cleans incumbent tags and doubled quotes, and totals write-ins', () => {
    const tallies = parseGaData(Buffer.from(PRIMARY_DATA_FIXTURE, 'utf8'));
    expect(tallies).toEqual([
      {
        contestName: 'Supreme Court Justice',
        jurisdictionText: null,
        districtText: null,
        partyText: null,
        electionLabel: 'May 21, 2024 - General Primary - Nonpartisan Election',
        magnitude: 1,
        candidates: [{ name: 'Morgan Lee', partyText: null, votes: 98100, writeIn: false }],
        writeInTotal: 0,
      },
      {
        contestName: 'US House of Representatives - District 1',
        jurisdictionText: null,
        districtText: null,
        partyText: 'Rep',
        electionLabel: 'May 21, 2024 - General Primary - Nonpartisan Election',
        magnitude: 1,
        candidates: [
          { name: 'Alex "Al" Rivera', partyText: 'REP', votes: 41250, writeIn: false },
          { name: 'Jordan Vance', partyText: 'REP', votes: 12800, writeIn: false },
        ],
        writeInTotal: 95,
      },
    ]);
  });

  it('parses full CDN exports with localResults, preserves party, drops Yes/No questions, and sums split cities', () => {
    const tallies = parseGaData(Buffer.from(NOV_FULL_CDN_EXPORT, 'utf8'));
    expect(tallies).toEqual([
      {
        contestName: 'City of Atlanta - Council District 5',
        jurisdictionText: 'Atlanta',
        districtText: null,
        partyText: null,
        electionLabel: 'November General Election',
        magnitude: 1,
        candidates: [
          { name: 'Elena Brooks', partyText: null, votes: 8100, writeIn: false },
          { name: 'Marcus Reed', partyText: null, votes: 8900, writeIn: false },
        ],
        writeInTotal: 0,
      },
      {
        contestName: 'Coroner',
        jurisdictionText: 'DeKalb County',
        districtText: null,
        partyText: null,
        electionLabel: 'November General Election',
        magnitude: 1,
        candidates: [{ name: 'Devon Grant', partyText: 'Dem', votes: 185000, writeIn: false }],
        writeInTotal: 0,
      },
      {
        contestName: 'County Commissioner - District 2',
        jurisdictionText: 'Fulton County',
        districtText: null,
        partyText: null,
        electionLabel: 'November General Election',
        magnitude: 1,
        candidates: [
          { name: 'Dana Ellis', partyText: 'Rep', votes: 44120, writeIn: false },
          { name: 'Samira Patel', partyText: 'Dem', votes: 31200, writeIn: false },
        ],
        writeInTotal: 0,
      },
      {
        contestName: 'US House of Representatives - District 5',
        jurisdictionText: null,
        districtText: null,
        partyText: null,
        electionLabel: 'November General Election',
        magnitude: 1,
        candidates: [{ name: 'Nia Carter', partyText: 'Dem', votes: 250000, writeIn: false }],
        writeInTotal: 0,
      },
    ]);
  });

  it('rejects malformed jurisdiction or election data payloads', () => {
    expect(() => parseGaJurisdiction(Buffer.from('not-json', 'utf8'))).toThrow(ResultsFormatError);
    expect(() => parseGaData(Buffer.from('{}', 'utf8'))).toThrow(ResultsFormatError);
  });

  it('lists dates from 2018 on, downloads election JSON, and reads isOfficialResults', async () => {
    const bucket = createMemoryBucket();
    const requests: FetchRequest[] = [];
    const fetcher: Fetcher = {
      async fetch(req) {
        requests.push(req);
        if (req.url === GA_JURISDICTION_URL) {
          const key = 'cache/raw/ga-jurisdiction.json';
          const written = await bucket.putBytes(
            key,
            Buffer.from(JURISDICTION_FIXTURE, 'utf8'),
            'application/json',
          );
          return {
            kind: 'ok',
            finalUrl: req.url,
            status: 200,
            contentType: 'application/json',
            etag: null,
            lastModified: null,
            sha256: written.sha256,
            bytes: written.bytes,
            cacheKey: key,
          };
        }
        return { kind: 'error', status: 404, reason: 'http_status' };
      },
      async download(req, key) {
        requests.push(req);
        if (req.url === gaElectionDataUrl('2024MayGenPri')) {
          const written = await bucket.putBytes(
            key,
            Buffer.from(PRIMARY_DATA_FIXTURE, 'utf8'),
            'application/json',
          );
          return {
            kind: 'ok',
            finalUrl: req.url,
            status: 200,
            contentType: 'application/json',
            etag: null,
            lastModified: null,
            sha256: written.sha256,
            bytes: written.bytes,
            cacheKey: key,
          };
        }
        return { kind: 'error', status: 404, reason: 'http_status' };
      },
      stream: () => Promise.reject(new Error('not used')),
    };
    const ctx = createRunContext({
      env: ENV,
      now: new Date('2026-12-23T12:00:00.000Z'),
      bucket,
      fetcher,
      log: captureLogger().log,
    });

    expect(await SOURCE.listDates(ctx)).toEqual(['2024-05-21', '2024-11-05', '2025-11-04']);
    const stored = await SOURCE.fetchDate(ctx, '2024-05-21', null);
    expect(stored?.url).toBe(gaElectionDataUrl('2024MayGenPri'));
    // The jurisdiction listing is cached per run, so only two requests are sent.
    expect(requests.map((r) => r.url)).toEqual([
      GA_JURISDICTION_URL,
      gaElectionDataUrl('2024MayGenPri'),
    ]);
    const raw = await bucket.getBytes(stored?.objectKey ?? '');
    if (stored === null || raw === null) throw new Error('expected stored export');
    expect(await SOURCE.certifiedStored?.(stored, raw)).toBe(true);
    expect((await SOURCE.parse(raw, '2024-05-21')).length).toBe(2);
  });

  it('upgrades to the full CDN export when mediaExportPath is present while preserving isOfficialResults', async () => {
    const bucket = createMemoryBucket();
    const requests: FetchRequest[] = [];
    const exportUrl = gaElectionExportUrl('Georgia/export-2024NovGen.json');
    const fetcher: Fetcher = {
      async fetch(req) {
        requests.push(req);
        if (req.url === GA_JURISDICTION_URL) {
          const key = 'cache/raw/ga-jurisdiction.json';
          const written = await bucket.putBytes(
            key,
            Buffer.from(JURISDICTION_FIXTURE, 'utf8'),
            'application/json',
          );
          return {
            kind: 'ok',
            finalUrl: req.url,
            status: 200,
            contentType: 'application/json',
            etag: null,
            lastModified: null,
            sha256: written.sha256,
            bytes: written.bytes,
            cacheKey: key,
          };
        }
        return { kind: 'error', status: 404, reason: 'http_status' };
      },
      async download(req, key) {
        requests.push(req);
        const body =
          req.url === gaElectionDataUrl('2024NovGen')
            ? NOV_DATA_WITH_EXPORT_PATH
            : req.url === exportUrl
              ? NOV_FULL_CDN_EXPORT
              : null;
        if (body === null) return { kind: 'error', status: 404, reason: 'http_status' };
        const written = await bucket.putBytes(key, Buffer.from(body, 'utf8'), 'application/json');
        return {
          kind: 'ok',
          finalUrl: req.url,
          status: 200,
          contentType: 'application/json',
          etag: null,
          lastModified: null,
          sha256: written.sha256,
          bytes: written.bytes,
          cacheKey: key,
        };
      },
      stream: () => Promise.reject(new Error('not used')),
    };
    const ctx = createRunContext({
      env: ENV,
      now: new Date('2026-12-23T12:00:00.000Z'),
      bucket,
      fetcher,
      log: captureLogger().log,
    });

    const stored = await SOURCE.fetchDate(ctx, '2024-11-05', null);
    expect(stored?.url).toBe(exportUrl);
    expect(requests.map((r) => r.url)).toEqual([
      GA_JURISDICTION_URL,
      gaElectionDataUrl('2024NovGen'),
      exportUrl,
    ]);
    const raw = await bucket.getBytes(stored?.objectKey ?? '');
    if (stored === null || raw === null) throw new Error('expected stored full export');
    expect(await SOURCE.certifiedStored?.(stored, raw)).toBe(true);
    const tallies = await SOURCE.parse(raw, '2024-11-05');
    expect(tallies.map((t) => [t.jurisdictionText, t.contestName])).toEqual([
      ['Atlanta', 'City of Atlanta - Council District 5'],
      ['DeKalb County', 'Coroner'],
      ['Fulton County', 'County Commissioner - District 2'],
      [null, 'US House of Representatives - District 5'],
    ]);
  });

  it('parses full CDN exports when results is an object wrapping ballotItems', () => {
    const wrappedExport = JSON.stringify({
      electionName: '2026 General Election',
      results: {
        ballotItems: [
          {
            name: 'Governor',
            voteFor: 1,
            contestType: 'Candidate',
            ballotOptions: [{ name: 'Jordan Blake', voteCount: 510000, politicalParty: 'Rep' }],
          },
        ],
      },
      localResults: [
        {
          name: 'Cobb',
          results: {
            ballotItems: [
              {
                name: 'County Sheriff',
                voteFor: 1,
                contestType: 'Candidate',
                ballotOptions: [{ name: 'Taylor Moss', voteCount: 190000, politicalParty: 'Dem' }],
              },
            ],
          },
        },
      ],
    });

    const tallies = parseGaData(Buffer.from(wrappedExport, 'utf8'));
    expect(tallies.map((t) => [t.jurisdictionText, t.contestName])).toEqual([
      ['Cobb County', 'County Sheriff'],
      [null, 'Governor'],
    ]);
  });

  it('parses ACCG May 2026 CSV exports, skips non-final rows, and enforces nonpartisan >50% majority', () => {
    expect(GA_ACCG_MAY_2026_URL).toBe('https://ers.accg.org/export.php?type=results&election_id=3');
    expect(GA_ACCG_JUNE_2026_RUNOFF_URL).toBe(
      'https://ers.accg.org/export.php?type=results&election_id=4',
    );
    const csv = [
      'County,Race,Candidate,Party,Votes,Winner,Final',
      'Houston,County Commission District 2 - Rep,Jordan Blake (I),Rep,4200,Yes,Yes',
      'Houston,County Commission District 2 - Rep,Alex Reid,Rep,1800,No,Yes',
      'Dade,Board of Education District 1,Taylor Moss,NP,1500,Yes,Yes',
      'Dade,Board of Education District 1,Samira Patel,NP,1000,No,Yes',
      'Upson,Probate Judge,Morgan Lee,,420,Yes,Yes',
      'Upson,Probate Judge,Casey Quinn,,380,No,Yes',
      'Upson,Probate Judge,Robin Hale,,200,No,Yes',
      'Peach,County Commission District 3 - Dem,Dana Fox,Dem,900,Yes,No',
      'Fulton,County SPLOST Referendum,Yes,,50000,Yes,Yes',
      'Fulton,County SPLOST Referendum,No,,20000,No,Yes',
    ].join('\n');

    const tallies = parseGaAccgCsv(Buffer.from(csv, 'utf8'));
    expect(tallies.map((t) => [t.jurisdictionText, t.contestName, t.partyText])).toEqual([
      ['Dade County', 'Board of Education District 1', null],
      ['Houston County', 'County Commission District 2', 'republican'],
      ['Upson County', 'Probate Judge', null],
    ]);

    const dadeBoe = tallies.find((t) => t.jurisdictionText === 'Dade County');
    const upsonProbate = tallies.find((t) => t.jurisdictionText === 'Upson County');
    if (dadeBoe === undefined || upsonProbate === undefined) {
      throw new Error('expected Dade and Upson nonpartisan tallies');
    }
    // 1500 / 2500 = 60% (>50%): wins outright in May.
    expect(requiresGaNonpartisanMayRunoff(dadeBoe)).toBe(false);
    // 420 / 1000 = 42% (<=50%): requires a June runoff.
    expect(requiresGaNonpartisanMayRunoff(upsonProbate)).toBe(true);
  });

  it('extracts unopposed-party primary winners with explicit provenance and June runoff fallback', () => {
    const mayCsv = [
      'County,Race,Candidate,Party,Votes,Final',
      // One major party only, strict majority (>50%) in May: decided in primary.
      'Houston,County Commission District 2,Jordan Blake,Rep,4200,Yes',
      'Houston,County Commission District 2,Alex Reid,Rep,1800,Yes',
      // One major party only, plurality (<50%) in May: needs June runoff.
      'Upson,County Commission District 4 (S),Casey Quinn,Rep,440,Yes',
      'Upson,County Commission District 4 (S),Robin Hale,Rep,360,Yes',
      'Upson,County Commission District 4 (S),Pat Cole,Rep,200,Yes',
      // Both major parties fielded candidates: contested in November, must NOT be extracted.
      'Fulton,County Commission District 1,Dana Fox,Dem,9000,Yes',
      'Fulton,County Commission District 1,Lee Morgan,Rep,8500,Yes',
      // Superseded by a November general tally: must NOT be extracted.
      'Dade,Solicitor General,Morgan Lee,Rep,2100,Yes',
    ].join('\n');
    const juneRunoffCsv = [
      'County,Race,Candidate,Party,Votes,Final',
      'Upson,County Commission District 4 (S),Robin Hale,Rep,560,Yes',
      'Upson,County Commission District 4 (S),Casey Quinn,Rep,440,Yes',
    ].join('\n');
    const novGeneralCsv = [
      'County,Race,Candidate,Party,Votes,Final',
      'Dade,Solicitor General,Morgan Lee,Rep,3500,Yes',
    ].join('\n');

    const primaryTallies = parseGaAccgCsv(Buffer.from(mayCsv, 'utf8'));
    const runoffTallies = parseGaAccgCsv(Buffer.from(juneRunoffCsv, 'utf8'));
    const generalTallies = parseGaAccgCsv(Buffer.from(novGeneralCsv, 'utf8'));

    // Without June runoff, Upson's 44% plurality is held; Houston's 70% majority is extracted.
    const withoutRunoff = extractGaUnopposedPrimaryWinners({
      primaryTallies,
      generalTallies,
    });
    expect(withoutRunoff).toEqual([
      {
        jurisdictionText: 'Houston County',
        contestName: 'County Commission District 2',
        party: 'republican',
        winnerName: 'Jordan Blake',
        winnerVotes: 4200,
        totalVotes: 6000,
        decidedIn: 'primary',
        isUnexpired: false,
        provenance: GA_UNOPPOSED_PRIMARY_PROVENANCE,
        caveat:
          'An independent or write-in candidate can still qualify for the November general election.',
      },
    ]);

    // With June runoff, Upson's runoff winner is also extracted and flagged as unexpired (S).
    const withRunoff = extractGaUnopposedPrimaryWinners({
      primaryTallies,
      runoffTallies,
      generalTallies,
    });
    expect(
      withRunoff.map((w) => [w.jurisdictionText, w.winnerName, w.decidedIn, w.isUnexpired]),
    ).toEqual([
      ['Houston County', 'Jordan Blake', 'primary', false],
      ['Upson County', 'Robin Hale', 'primary_runoff', true],
    ]);
  });

  it('falls back to the ACCG June 16 runoff CSV when SOS lacks a full export and keeps Special Council contests distinct', async () => {
    const bucket = createMemoryBucket();
    const accgCsv = [
      'County,Race,Candidate,Party,Votes,Winner,Final',
      'Richmond,Mayor,Alex Example,,14600,Yes,Yes',
      'Richmond,Mayor,Jordan Fixture,,12300,No,Yes',
      'Muscogee,Council - District 9 - At Large,Sam Sample,,18600,Yes,Yes',
      'Muscogee,Special Council - District 9 - At Large,Sam Sample,,18700,Yes,Yes',
    ].join('\n');
    const fetcher: Fetcher = {
      async fetch(req) {
        if (req.url === GA_JURISDICTION_URL) {
          const key = 'cache/raw/ga-jurisdiction.json';
          const written = await bucket.putBytes(
            key,
            Buffer.from(JURISDICTION_FIXTURE, 'utf8'),
            'application/json',
          );
          return {
            kind: 'ok',
            finalUrl: req.url,
            status: 200,
            contentType: 'application/json',
            etag: null,
            lastModified: null,
            sha256: written.sha256,
            bytes: written.bytes,
            cacheKey: key,
          };
        }
        return { kind: 'error', status: 404, reason: 'http_status' };
      },
      async download(req, key) {
        if (req.url === GA_ACCG_JUNE_2026_RUNOFF_URL) {
          const written = await bucket.putBytes(key, Buffer.from(accgCsv, 'utf8'), 'text/csv');
          return {
            kind: 'ok',
            finalUrl: req.url,
            status: 200,
            contentType: 'text/csv',
            etag: null,
            lastModified: null,
            sha256: written.sha256,
            bytes: written.bytes,
            cacheKey: key,
          };
        }
        return { kind: 'error', status: 404, reason: 'http_status' };
      },
      stream: () => Promise.reject(new Error('not used')),
    };
    const ctx = createRunContext({
      env: ENV,
      now: new Date('2026-12-28T12:00:00.000Z'),
      bucket,
      fetcher,
      log: captureLogger().log,
    });

    expect(SOURCE.backfillListedDates).toBe(true);
    const stored = await SOURCE.fetchDate(ctx, GA_ACCG_JUNE_2026_RUNOFF_DATE, null);
    expect(stored?.url).toBe(GA_ACCG_JUNE_2026_RUNOFF_URL);
    const raw = await bucket.getBytes(stored?.objectKey ?? '');
    if (stored === null || raw === null) throw new Error('expected ACCG June fallback');
    expect(await SOURCE.certifiedStored?.(stored, raw)).toBe(true);
    const tallies = await SOURCE.parse(raw, GA_ACCG_JUNE_2026_RUNOFF_DATE);
    expect(tallies).toHaveLength(3);

    const parse = {
      state: 'GA' as const,
      today: '2026-12-28',
      checkedAt: '2026-12-28T12:00:00Z',
      jurisdictions: [
        { key: 'census:130502', kind: 'city' as const, name: 'Columbus city', parentKey: null },
      ],
      districts: [],
      offices: [
        {
          slug: 'ga-columbus-post-9',
          title: 'Columbus city Councilor, Post 9 At Large',
          jurisdictionKey: 'census:130502',
          districtKey: 'tiger:place:1319000',
          officeTypeId: 'city-council',
          seats: 1,
          placeholder: false,
        },
      ],
      elections: [],
      tracks: [],
      officeholders: [],
    };
    const regular = tallies.find((t) => t.contestName === 'Council - District 9 - At Large');
    const special = tallies.find(
      (t) => t.contestName === 'Special Council - District 9 - At Large',
    );
    if (regular === undefined || special === undefined) {
      throw new Error('expected both regular and special Council District 9 tallies');
    }
    expect(
      resolveResultContest('GA', regular, GA_ACCG_JUNE_2026_RUNOFF_DATE, stored.url, parse),
    ).toMatchObject({
      officeSlug: 'ga-columbus-post-9',
      kind: 'primary_runoff',
      party: null,
    });
    expect(
      resolveResultContest('GA', special, GA_ACCG_JUNE_2026_RUNOFF_DATE, stored.url, parse),
    ).toMatchObject({
      officeSlug: 'ga-columbus-post-9',
      kind: 'special',
      party: null,
    });
  });

  it('ingests MunicipalGeneralSpecialElectionPSC11042025 and merges split-county cities (Atlanta, College Park, Palmetto, Austell)', () => {
    expect(GA_OPENELECTIONS_NOV_2025_URL).toContain(
      'export-MunicipalGeneralSpecialElectionPSC11042025.json',
    );
    const elections = parseGaJurisdiction(
      Buffer.from(
        JSON.stringify({
          shortName: 'Georgia',
          elections: [
            {
              publicElectionId: 'MunicipalGeneralSpecialElectionPSC11042025',
              electionDate: '2025-11-04',
              name: [
                {
                  languageId: 'en',
                  text: 'November 4, 2025 - Municipal General / Special Election',
                },
              ],
            },
          ],
        }),
        'utf8',
      ),
    );
    expect(selectGaElection(elections, '2025-11-04')?.id).toBe(
      'MunicipalGeneralSpecialElectionPSC11042025',
    );

    const nov2025Export = JSON.stringify({
      electionName: 'November 4, 2025 - Municipal General / Special Election',
      localResults: [
        {
          name: 'Fulton',
          ballotItems: [
            {
              name: 'City of Atlanta - Mayor',
              voteFor: 1,
              contestType: 'Candidate',
              ballotOptions: [
                { name: 'Elena Vance (I)', voteCount: 68200 },
                { name: 'Marcus Reed', voteCount: 14100 },
              ],
            },
            {
              name: 'City of Atlanta - Council President',
              voteFor: 1,
              contestType: 'Candidate',
              ballotOptions: [
                { name: 'Jordan Brooks', voteCount: 51000 },
                { name: 'Taylor Cho', voteCount: 31000 },
              ],
            },
            {
              name: 'City of Atlanta - Council Post 1 At Large',
              voteFor: 1,
              contestType: 'Candidate',
              ballotOptions: [{ name: 'Avery Kim (I)', voteCount: 70200 }],
            },
            {
              name: 'City of Atlanta - Council District 3',
              voteFor: 1,
              contestType: 'Candidate',
              ballotOptions: [
                { name: 'Devon Grant', voteCount: 4100 },
                { name: 'Samira Patel', voteCount: 2900 },
              ],
            },
            {
              name: 'City of College Park - Council Ward 1',
              voteFor: 1,
              contestType: 'Candidate',
              ballotOptions: [
                { name: 'Morgan Lee', voteCount: 720 },
                { name: 'Casey Morales', voteCount: 680 },
              ],
            },
            {
              name: 'City of Palmetto - Council At Large',
              voteFor: 2,
              contestType: 'Candidate',
              ballotOptions: [
                { name: 'Riley Chen', voteCount: 410 },
                { name: 'Jamie Park', voteCount: 390 },
                { name: 'Quinn Diaz', voteCount: 250 },
              ],
            },
          ],
        },
        {
          name: 'DeKalb',
          ballotItems: [
            {
              name: 'Atlanta - Mayor',
              voteFor: 1,
              contestType: 'Candidate',
              ballotOptions: [
                { name: 'Elena Vance (I)', voteCount: 9400 },
                { name: 'Marcus Reed', voteCount: 1800 },
              ],
            },
            {
              name: 'Atlanta City Council President',
              voteFor: 1,
              contestType: 'Candidate',
              ballotOptions: [
                { name: 'Jordan Brooks', voteCount: 6800 },
                { name: 'Taylor Cho', voteCount: 4100 },
              ],
            },
            {
              name: 'Atlanta Council Post 1 At Large',
              voteFor: 1,
              contestType: 'Candidate',
              ballotOptions: [{ name: 'Avery Kim (I)', voteCount: 9100 }],
            },
            {
              name: 'City of Atlanta Council District 3',
              voteFor: 1,
              contestType: 'Candidate',
              ballotOptions: [
                { name: 'Devon Grant', voteCount: 320 },
                { name: 'Samira Patel', voteCount: 480 },
              ],
            },
          ],
        },
        {
          name: 'Clayton',
          ballotItems: [
            {
              name: 'College Park Council Ward 1',
              voteFor: 1,
              contestType: 'Candidate',
              ballotOptions: [
                { name: 'Morgan Lee', voteCount: 110 },
                { name: 'Casey Morales', voteCount: 240 },
              ],
            },
          ],
        },
        {
          name: 'Coweta',
          ballotItems: [
            {
              name: 'Palmetto Council At Large',
              voteFor: 2,
              contestType: 'Candidate',
              ballotOptions: [
                { name: 'Riley Chen', voteCount: 120 },
                { name: 'Jamie Park', voteCount: 95 },
                { name: 'Quinn Diaz', voteCount: 80 },
              ],
            },
          ],
        },
        {
          name: 'Cobb',
          ballotItems: [
            {
              name: 'City of Austell - Council Ward 2',
              voteFor: 1,
              contestType: 'Candidate',
              ballotOptions: [
                { name: 'Nia Carter', voteCount: 540 },
                { name: 'Alex Rivera', voteCount: 420 },
              ],
            },
          ],
        },
        {
          name: 'Douglas',
          ballotItems: [
            {
              name: 'Austell Council Ward 2',
              voteFor: 1,
              contestType: 'Candidate',
              ballotOptions: [
                { name: 'Nia Carter', voteCount: 160 },
                { name: 'Alex Rivera', voteCount: 110 },
              ],
            },
          ],
        },
      ],
    });

    const tallies = parseGaData(Buffer.from(nov2025Export, 'utf8'));
    expect(tallies).toHaveLength(7);

    const byCityAndContest = (city: string, substr: string) =>
      tallies.find((t) => t.jurisdictionText === city && t.contestName.includes(substr));

    expect(byCityAndContest('Atlanta', 'Mayor')?.candidates).toEqual([
      { name: 'Elena Vance', partyText: null, votes: 77600, writeIn: false },
      { name: 'Marcus Reed', partyText: null, votes: 15900, writeIn: false },
    ]);
    expect(byCityAndContest('Atlanta', 'President')?.candidates).toEqual([
      { name: 'Jordan Brooks', partyText: null, votes: 57800, writeIn: false },
      { name: 'Taylor Cho', partyText: null, votes: 35100, writeIn: false },
    ]);
    expect(byCityAndContest('Atlanta', 'District 3')?.candidates).toEqual([
      { name: 'Devon Grant', partyText: null, votes: 4420, writeIn: false },
      { name: 'Samira Patel', partyText: null, votes: 3380, writeIn: false },
    ]);
    // College Park: Casey Morales (680 + 240 = 920) beats Morgan Lee (720 + 110 = 830) after merging Fulton + Clayton!
    expect(byCityAndContest('College Park', 'Ward 1')?.candidates).toEqual([
      { name: 'Casey Morales', partyText: null, votes: 920, writeIn: false },
      { name: 'Morgan Lee', partyText: null, votes: 830, writeIn: false },
    ]);
    // Palmetto multi-seat at-large (`voteFor: 2`) preserved and summed across Fulton + Coweta!
    expect(byCityAndContest('Palmetto', 'At Large')).toMatchObject({
      magnitude: 2,
      candidates: [
        { name: 'Jamie Park', partyText: null, votes: 485, writeIn: false },
        { name: 'Quinn Diaz', partyText: null, votes: 330, writeIn: false },
        { name: 'Riley Chen', partyText: null, votes: 530, writeIn: false },
      ],
    });
    // Austell merged across Cobb + Douglas.
    expect(byCityAndContest('Austell', 'Ward 2')?.candidates).toEqual([
      { name: 'Alex Rivera', partyText: null, votes: 530, writeIn: false },
      { name: 'Nia Carter', partyText: null, votes: 700, writeIn: false },
    ]);
    expect(mergeGaMultiCountyTallies(tallies)).toHaveLength(7);
  });

  it('lists and fetches 2025-11-04 municipal elections from GA_OPENELECTIONS_NOV_2025_URL even when the state host omits or refuses it', async () => {
    const bucket = createMemoryBucket();
    const nov2025Json = JSON.stringify({
      electionName: 'November 4, 2025 Municipal General / Special Election',
      localResults: [
        {
          name: 'Fulton',
          ballotItems: [
            {
              name: 'City of Atlanta - Mayor',
              voteFor: 1,
              contestType: 'Candidate',
              ballotOptions: [
                { name: 'Elena Sample', voteCount: 41200 },
                { name: 'Marcus Example', voteCount: 18500 },
              ],
            },
            {
              name: 'City of Roswell - Council Post 2',
              voteFor: 1,
              contestType: 'Candidate',
              ballotOptions: [
                { name: 'Morgan Fiction', voteCount: 9100 },
                { name: 'Casey Fixture', voteCount: 6400 },
              ],
            },
          ],
        },
        {
          name: 'DeKalb',
          ballotItems: [
            {
              name: 'City of Atlanta - Mayor',
              voteFor: 1,
              contestType: 'Candidate',
              ballotOptions: [
                { name: 'Elena Sample', voteCount: 7300 },
                { name: 'Marcus Example', voteCount: 2100 },
              ],
            },
          ],
        },
      ],
    });
    const fetcher: Fetcher = {
      fetch: () => Promise.resolve({ kind: 'disallowed', reason: 'needs_browser' }),
      async download(req, key) {
        if (req.url === GA_OPENELECTIONS_NOV_2025_URL) {
          const written = await bucket.putBytes(
            key,
            Buffer.from(nov2025Json, 'utf8'),
            'application/json',
          );
          return {
            kind: 'ok',
            finalUrl: req.url,
            status: 200,
            contentType: 'application/json',
            etag: null,
            lastModified: null,
            sha256: written.sha256,
            bytes: written.bytes,
            cacheKey: key,
          };
        }
        return { kind: 'error', status: 404, reason: 'http_status' };
      },
      stream: () => Promise.reject(new Error('not used')),
    };
    const ctx = createRunContext({
      env: ENV,
      now: new Date('2026-12-31T12:00:00.000Z'),
      bucket,
      fetcher,
      log: captureLogger().log,
    });

    expect(await SOURCE.listDates(ctx)).toEqual([GA_OPENELECTIONS_NOV_2025_DATE]);
    const stored = await SOURCE.fetchDate(ctx, GA_OPENELECTIONS_NOV_2025_DATE, null);
    expect(stored?.url).toBe(GA_OPENELECTIONS_NOV_2025_URL);
    expect(stored?.date).toBe('2025-11-04');
    const raw = await bucket.getBytes(stored?.objectKey ?? '');
    if (stored === null || raw === null) throw new Error('expected stored Nov 2025 export');
    expect(await SOURCE.certifiedStored?.(stored, raw)).toBe(true);

    // An unofficial banner in the archive export is still refused by certifiedStored.
    const unofficialRaw = Buffer.from(
      JSON.stringify({
        electionName: 'Unofficial Results - Municipal Election',
        localResults: [
          {
            name: 'Fulton',
            ballotItems: [
              {
                name: 'City of Atlanta - Mayor',
                voteFor: 1,
                contestType: 'Candidate',
                ballotOptions: [{ name: 'Elena Sample', voteCount: 100 }],
              },
            ],
          },
        ],
      }),
      'utf8',
    );
    expect(await SOURCE.certifiedStored?.(stored, unofficialRaw)).toBe(false);

    const tallies = await SOURCE.parse(raw, GA_OPENELECTIONS_NOV_2025_DATE);
    expect(tallies).toHaveLength(2);
    const atlantaMayor = tallies.find((t) => t.jurisdictionText === 'Atlanta');
    expect(atlantaMayor?.candidates).toEqual([
      { name: 'Elena Sample', partyText: null, votes: 48500, writeIn: false },
      { name: 'Marcus Example', partyText: null, votes: 20600, writeIn: false },
    ]);

    const parse = {
      state: 'GA' as const,
      today: '2026-12-31',
      checkedAt: '2026-12-31T12:00:00Z',
      jurisdictions: [
        { key: 'census:130100', kind: 'city' as const, name: 'Atlanta city', parentKey: null },
        { key: 'census:130603', kind: 'city' as const, name: 'Roswell city', parentKey: null },
      ],
      districts: [],
      offices: [
        {
          slug: 'ga-atlanta-mayor',
          title: 'Atlanta city Mayor',
          jurisdictionKey: 'census:130100',
          districtKey: 'tiger:place:1304000',
          officeTypeId: 'mayor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ga-roswell-council-post-2',
          title: 'Roswell city City Council Member, Post 2',
          jurisdictionKey: 'census:130603',
          districtKey: 'parent_fallback:census:130603:post-2',
          officeTypeId: 'city-council',
          seats: 1,
          placeholder: false,
        },
      ],
      elections: [],
      tracks: [],
      officeholders: [],
    };
    const roswellCouncil = tallies.find((t) => t.contestName.includes('Roswell'));
    if (atlantaMayor === undefined || roswellCouncil === undefined) {
      throw new Error('expected Atlanta mayor and Roswell council tallies');
    }
    expect(
      resolveResultContest('GA', atlantaMayor, GA_OPENELECTIONS_NOV_2025_DATE, stored.url, parse),
    ).toMatchObject({
      officeSlug: 'ga-atlanta-mayor',
      kind: 'general',
      party: null,
    });
    expect(
      resolveResultContest('GA', roswellCouncil, GA_OPENELECTIONS_NOV_2025_DATE, stored.url, parse),
    ).toMatchObject({
      officeSlug: 'ga-roswell-council-post-2',
      kind: 'general',
      party: null,
    });
  });
});

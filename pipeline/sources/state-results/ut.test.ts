import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../env.ts';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { createRunContext } from '../../lib/runner.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  SOURCE,
  UT_JURISDICTION_URL,
  extractUtMediaExportPath,
  parseUtData,
  parseUtJurisdiction,
  selectUtElection,
  utElectionDataUrl,
  utElectionExportUrl,
} from './ut.ts';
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
  shortName: 'Utah',
  elections: [
    {
      publicElectionId: 'general11052024',
      electionDate: '2024-11-05',
      name: [{ languageId: 'en', text: '2024 General Election' }],
    },
    {
      publicElectionId: 'PrimaryCD2Recount2024',
      electionDate: '2024-06-25',
      name: [{ languageId: 'en', text: '2024 Primary Election - US House 2 Recount' }],
    },
    {
      publicElectionId: 'primary06252024',
      electionDate: '2024-06-25',
      name: [{ languageId: 'en', text: '2024 Primary Election' }],
    },
  ],
});

const PRIMARY_DATA_FIXTURE = JSON.stringify({
  jurisdiction: { name: [{ languageId: 'en', text: 'Utah' }] },
  election: {
    name: [{ languageId: 'en', text: '2024 Primary Election' }],
    electionDate: '2024-06-25',
    isOfficialResults: true,
    isPrimary: false,
  },
  ballotItems: [
    {
      name: [{ languageId: 'en', text: 'Republican For US Senate ' }],
      voteFor: [{ languageId: 'en', text: 'Vote for 1' }],
      contestType: 'Candidate',
      partyName: null,
      summaryResults: {
        ballotOptions: [
          {
            name: [{ languageId: 'en', text: 'Casey Morgan' }],
            voteCount: 201400,
            party: { abbreviation: 'REP' },
            isWriteIn: false,
            isQualifiedWriteIn: false,
          },
          {
            name: [{ languageId: 'en', text: 'Taylor Brooks' }],
            voteCount: 132100,
            party: { abbreviation: 'REP' },
            isWriteIn: false,
            isQualifiedWriteIn: false,
          },
        ],
      },
    },
    {
      name: [{ languageId: 'en', text: 'State School Board District 10' }],
      voteFor: [],
      contestType: 'Candidate',
      partyName: null,
      summaryResults: {
        ballotOptions: [
          {
            name: [{ languageId: 'en', text: 'Riley Chen' }],
            voteCount: 19200,
            party: null,
            isWriteIn: false,
            isQualifiedWriteIn: false,
          },
        ],
      },
    },
  ],
});

const GEN_DATA_WITH_EXPORT_PATH = JSON.stringify({
  jurisdiction: {
    name: [{ languageId: 'en', text: 'Utah' }],
    mediaExportPath: 'utah/export-general11052024.json',
  },
  election: {
    name: [{ languageId: 'en', text: '2024 General Election' }],
    electionDate: '2024-11-05',
    isOfficialResults: true,
    isPrimary: false,
  },
  ballotItems: [
    {
      name: [{ languageId: 'en', text: 'Governor' }],
      voteFor: [{ languageId: 'en', text: 'Vote for 1' }],
      contestType: 'Candidate',
      partyName: null,
      summaryResults: {
        ballotOptions: [
          {
            name: [{ languageId: 'en', text: 'Spencer Cox' }],
            voteCount: 781000,
            party: { abbreviation: 'REP' },
            isWriteIn: false,
            isQualifiedWriteIn: false,
          },
        ],
      },
    },
  ],
});

const GEN_FULL_CDN_EXPORT = JSON.stringify({
  electionName: '2024 General Election',
  results: [
    {
      id: 'StateGov',
      name: 'Governor',
      voteFor: 1,
      contestType: 'Candidate',
      ballotOptions: [{ name: 'Spencer Cox', voteCount: 781000, politicalParty: 'Republican ' }],
    },
  ],
  localResults: [
    {
      name: 'Summit',
      ballotItems: [
        {
          id: 'StateHouse23',
          name: 'State House District 23',
          type: 'State',
          voteFor: 1,
          contestType: 'Candidate',
          ballotOptions: [{ name: 'Should Skip', voteCount: 9999, politicalParty: 'Republican' }],
        },
        {
          id: 'LocalComm1',
          name: 'County Council Seat C',
          type: 'Local',
          voteFor: 1,
          contestType: 'Candidate',
          ballotOptions: [
            { name: 'Morgan Alvarez', voteCount: 12400, politicalParty: 'Democratic ' },
            { name: 'Bret Jensen', voteCount: 9800, politicalParty: 'Republican' },
          ],
        },
        {
          id: 'LocalPC1',
          name: 'Park City Council',
          type: 'Local',
          voteFor: 0,
          contestType: 'Candidate',
          ballotOptions: [
            { name: 'Avery Park', voteCount: 2100, politicalParty: 'Nonpartisan' },
            { name: 'Devon Hill', voteCount: 1950, politicalParty: 'Nonpartisan' },
          ],
        },
        {
          id: 'LocalJudge1',
          name: 'Retention of Judge Jordan Lee',
          type: 'Local',
          voteFor: 1,
          contestType: 'Candidate',
          ballotOptions: [
            { name: 'Yes', voteCount: 15000 },
            { name: 'No', voteCount: 3000 },
          ],
        },
      ],
    },
    {
      name: 'Wasatch County',
      ballotItems: [
        {
          id: 'LocalPC1',
          name: 'Park City Council',
          type: 'Local',
          voteFor: 2,
          contestType: 'Candidate',
          ballotOptions: [
            { name: 'Avery Park', voteCount: 220, politicalParty: 'Nonpartisan' },
            { name: 'Devon Hill', voteCount: 410, politicalParty: 'Nonpartisan' },
          ],
        },
        {
          id: 'LocalAssessor',
          name: 'County Assessor',
          type: 'Local',
          voteFor: 1,
          contestType: 'Candidate',
          ballotOptions: [
            { name: 'Claire Nielsen', voteCount: 14200, politicalParty: 'Republican' },
          ],
        },
      ],
    },
  ],
});

describe('Utah official results reader', () => {
  it('parses the jurisdiction listing and ignores recount duplicates when a full election exists', () => {
    const elections = parseUtJurisdiction(Buffer.from(JURISDICTION_FIXTURE, 'utf8'));
    expect(elections).toHaveLength(3);
    expect(selectUtElection(elections, '2024-06-25')?.id).toBe('primary06252024');
    expect(selectUtElection(elections, '2024-11-05')?.id).toBe('general11052024');
    expect(selectUtElection(elections, '2020-11-03')).toBeNull();
  });

  it('builds case-preserving CDN export URLs and extracts mediaExportPath', () => {
    expect(utElectionExportUrl('utah/export-general11052024.json')).toBe(
      'https://electionresults.utah.gov/cdn/results/utah/export-general11052024.json',
    );
    expect(utElectionExportUrl('General11032026')).toBe(
      'https://electionresults.utah.gov/cdn/results/Utah/export-General11032026.json',
    );
    expect(extractUtMediaExportPath(Buffer.from(GEN_DATA_WITH_EXPORT_PATH, 'utf8'))).toBe(
      'utah/export-general11052024.json',
    );
    expect(extractUtMediaExportPath(Buffer.from(PRIMARY_DATA_FIXTURE, 'utf8'))).toBeNull();
  });

  it('extracts leading primary party prefixes into partyText while leaving nonpartisan contests untouched', () => {
    const tallies = parseUtData(Buffer.from(PRIMARY_DATA_FIXTURE, 'utf8'));
    expect(tallies).toEqual([
      {
        contestName: 'State School Board District 10',
        jurisdictionText: null,
        districtText: null,
        partyText: null,
        electionLabel: '2024 Primary Election',
        magnitude: null,
        candidates: [{ name: 'Riley Chen', partyText: null, votes: 19200, writeIn: false }],
        writeInTotal: 0,
      },
      {
        contestName: 'US Senate',
        jurisdictionText: null,
        districtText: null,
        partyText: 'Republican',
        electionLabel: '2024 Primary Election',
        magnitude: 1,
        candidates: [
          { name: 'Casey Morgan', partyText: 'REP', votes: 201400, writeIn: false },
          { name: 'Taylor Brooks', partyText: 'REP', votes: 132100, writeIn: false },
        ],
        writeInTotal: 0,
      },
    ]);
  });

  it('parses full CDN exports with localResults, skips State-prefixed local duplicates and Yes/No retention, trims party, and sums Park City', () => {
    const tallies = parseUtData(Buffer.from(GEN_FULL_CDN_EXPORT, 'utf8'));
    expect(tallies).toEqual([
      {
        contestName: 'County Assessor',
        jurisdictionText: 'Wasatch County',
        districtText: null,
        partyText: null,
        electionLabel: '2024 General Election',
        magnitude: 1,
        candidates: [
          { name: 'Claire Nielsen', partyText: 'Republican', votes: 14200, writeIn: false },
        ],
        writeInTotal: 0,
      },
      {
        contestName: 'County Council Seat C',
        jurisdictionText: 'Summit County',
        districtText: null,
        partyText: null,
        electionLabel: '2024 General Election',
        magnitude: 1,
        candidates: [
          { name: 'Bret Jensen', partyText: 'Republican', votes: 9800, writeIn: false },
          { name: 'Morgan Alvarez', partyText: 'Democratic', votes: 12400, writeIn: false },
        ],
        writeInTotal: 0,
      },
      {
        contestName: 'Governor',
        jurisdictionText: null,
        districtText: null,
        partyText: null,
        electionLabel: '2024 General Election',
        magnitude: 1,
        candidates: [
          { name: 'Spencer Cox', partyText: 'Republican', votes: 781000, writeIn: false },
        ],
        writeInTotal: 0,
      },
      {
        contestName: 'Park City Council',
        jurisdictionText: 'Park City',
        districtText: null,
        partyText: null,
        electionLabel: '2024 General Election',
        magnitude: 2,
        candidates: [
          { name: 'Avery Park', partyText: 'Nonpartisan', votes: 2320, writeIn: false },
          { name: 'Devon Hill', partyText: 'Nonpartisan', votes: 2360, writeIn: false },
        ],
        writeInTotal: 0,
      },
    ]);
  });

  it('rejects invalid JSON payloads', () => {
    expect(() => parseUtJurisdiction(Buffer.from('<html>', 'utf8'))).toThrow(ResultsFormatError);
    expect(() => parseUtData(Buffer.from('{}', 'utf8'))).toThrow(ResultsFormatError);
  });

  it('lists election dates, downloads election data, and detects official certification status', async () => {
    const bucket = createMemoryBucket();
    const requests: FetchRequest[] = [];
    const fetcher: Fetcher = {
      async fetch(req) {
        requests.push(req);
        if (req.url === UT_JURISDICTION_URL) {
          const key = 'cache/raw/ut-jurisdiction.json';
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
        if (req.url === utElectionDataUrl('primary06252024')) {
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

    expect(await SOURCE.listDates(ctx)).toEqual(['2024-06-25', '2024-11-05']);
    const stored = await SOURCE.fetchDate(ctx, '2024-06-25', null);
    expect(stored?.url).toBe(utElectionDataUrl('primary06252024'));
    expect(requests.map((r) => r.url)).toEqual([
      UT_JURISDICTION_URL,
      utElectionDataUrl('primary06252024'),
    ]);
    const raw = await bucket.getBytes(stored?.objectKey ?? '');
    if (stored === null || raw === null) throw new Error('expected stored export');
    expect(await SOURCE.certifiedStored?.(stored, raw)).toBe(true);
    expect((await SOURCE.parse(raw, '2024-06-25')).length).toBe(2);
  });

  it('upgrades to the full CDN export when mediaExportPath is present while preserving official status', async () => {
    const bucket = createMemoryBucket();
    const requests: FetchRequest[] = [];
    const exportUrl = utElectionExportUrl('utah/export-general11052024.json');
    const fetcher: Fetcher = {
      async fetch(req) {
        requests.push(req);
        if (req.url === UT_JURISDICTION_URL) {
          const key = 'cache/raw/ut-jurisdiction.json';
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
          req.url === utElectionDataUrl('general11052024')
            ? GEN_DATA_WITH_EXPORT_PATH
            : req.url === exportUrl
              ? GEN_FULL_CDN_EXPORT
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
      UT_JURISDICTION_URL,
      utElectionDataUrl('general11052024'),
      exportUrl,
    ]);
    const raw = await bucket.getBytes(stored?.objectKey ?? '');
    if (stored === null || raw === null) throw new Error('expected stored full export');
    expect(await SOURCE.certifiedStored?.(stored, raw)).toBe(true);
    const tallies = await SOURCE.parse(raw, '2024-11-05');
    expect(tallies.map((t) => [t.jurisdictionText, t.contestName])).toEqual([
      ['Wasatch County', 'County Assessor'],
      ['Summit County', 'County Council Seat C'],
      [null, 'Governor'],
      ['Park City', 'Park City Council'],
    ]);
  });

  it('parses the November 2026 live CDN export shape where results is an object wrapping ballotItems', () => {
    const live2026Export = JSON.stringify({
      electionName: '2026 General Election',
      results: {
        ballotItems: [
          {
            id: 'StateHouse01',
            name: 'US House District 1',
            voteFor: 1,
            contestType: 'Candidate',
            ballotOptions: [
              { name: 'Blake Moore', voteCount: 162400, politicalParty: 'Republican' },
              { name: 'Bill Campbell', voteCount: 74100, politicalParty: 'Democratic' },
            ],
          },
        ],
      },
      localResults: [
        {
          name: 'Wayne',
          results: {
            ballotItems: [
              {
                id: 'LocalCommA',
                name: 'County Commission Seat A',
                type: 'Local',
                voteFor: 1,
                contestType: 'Candidate',
                ballotOptions: [
                  { name: 'Dennis Blackburn', voteCount: 1120, politicalParty: 'Republican' },
                ],
              },
            ],
          },
        },
        {
          name: 'Cache',
          ballotItems: [
            {
              id: 'LocalSheriff',
              name: 'County Sheriff',
              type: 'Local',
              voteFor: 1,
              contestType: 'Candidate',
              ballotOptions: [
                { name: 'Chad Jensen', voteCount: 38200, politicalParty: 'Republican' },
              ],
            },
          ],
        },
      ],
    });

    const tallies = parseUtData(Buffer.from(live2026Export, 'utf8'));
    expect(tallies).toEqual([
      {
        contestName: 'County Commission Seat A',
        jurisdictionText: 'Wayne County',
        districtText: null,
        partyText: null,
        electionLabel: '2026 General Election',
        magnitude: 1,
        candidates: [
          { name: 'Dennis Blackburn', partyText: 'Republican', votes: 1120, writeIn: false },
        ],
        writeInTotal: 0,
      },
      {
        contestName: 'County Sheriff',
        jurisdictionText: 'Cache County',
        districtText: null,
        partyText: null,
        electionLabel: '2026 General Election',
        magnitude: 1,
        candidates: [
          { name: 'Chad Jensen', partyText: 'Republican', votes: 38200, writeIn: false },
        ],
        writeInTotal: 0,
      },
      {
        contestName: 'US House District 1',
        jurisdictionText: null,
        districtText: null,
        partyText: null,
        electionLabel: '2026 General Election',
        magnitude: 1,
        candidates: [
          { name: 'Bill Campbell', partyText: 'Democratic', votes: 74100, writeIn: false },
          { name: 'Blake Moore', partyText: 'Republican', votes: 162400, writeIn: false },
        ],
        writeInTotal: 0,
      },
    ]);
  });
});

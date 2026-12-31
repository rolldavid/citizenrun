import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AllowedFilingRow } from '@citizenrun/shared';
import type { PipelineEnv } from '../../env.ts';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { repoRoot } from '../../lib/paths.ts';
import { createRunContext } from '../../lib/runner.ts';
import { parseYaml } from '../../lib/yaml.ts';
import { placeGroup } from '../../stages/contests/resolve.ts';
import type { UnitIndexEntry } from '../../stages/contests/resolve.ts';
import type { LocalContestRule } from '../../stages/contests/rules.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { resolveOffice as resolveUtContestMapOffice } from './contest-maps/ut.ts';
import {
  SOURCE,
  UT_CANVASS_PAGES,
  UT_CERTIFIED_LABEL,
  UT_JURISDICTION_URL,
  UT_MUNICIPAL_CANVASS_LABEL,
  extractUtMediaExportPath,
  extractUtRetentionCandidate,
  parseUtCanvassCounties,
  parseUtData,
  parseUtJurisdiction,
  selectUtElection,
  utCanvassPageUrl,
  utElectionDataUrl,
  utElectionExportUrl,
} from './ut.ts';
import { certifiedPageSeen } from './store.ts';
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

  it('parses full CDN exports with localResults, skips State-prefixed local duplicates, keeps judge retention with retentionCandidate, normalizes Nonpartisan to null, and sums Park City', () => {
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
          { name: 'Avery Park', partyText: null, votes: 2320, writeIn: false },
          { name: 'Devon Hill', partyText: null, votes: 2360, writeIn: false },
        ],
        writeInTotal: 0,
      },
      {
        contestName: 'Retention of Judge Jordan Lee',
        jurisdictionText: 'Summit County',
        districtText: null,
        partyText: null,
        electionLabel: '2024 General Election',
        magnitude: null,
        candidates: [
          { name: 'No', partyText: null, votes: 3000, writeIn: false },
          { name: 'Yes', partyText: null, votes: 15000, writeIn: false },
        ],
        writeInTotal: 0,
        retentionCandidate: 'Jordan Lee',
      },
    ]);
  });

  it('rejects invalid JSON payloads', () => {
    expect(() => parseUtJurisdiction(Buffer.from('<html>', 'utf8'))).toThrow(ResultsFormatError);
    expect(() => parseUtData(Buffer.from('{}', 'utf8'))).toThrow(ResultsFormatError);
  });

  it('lists election dates, downloads election data, and does not rely on the export isOfficialResults flag', async () => {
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
    expect('certifiedStored' in SOURCE).toBe(false);
    expect(SOURCE.certifiedLabel).toBe(UT_CERTIFIED_LABEL);
    expect((await SOURCE.parse(raw, '2024-06-25')).length).toBe(2);
  });

  it('upgrades to the full CDN export when mediaExportPath is present', async () => {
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
    const tallies = await SOURCE.parse(raw, '2024-11-05');
    expect(tallies.map((t) => [t.jurisdictionText, t.contestName])).toEqual([
      ['Wasatch County', 'County Assessor'],
      ['Summit County', 'County Council Seat C'],
      [null, 'Governor'],
      ['Park City', 'Park City Council'],
      ['Summit County', 'Retention of Judge Jordan Lee'],
    ]);
  });

  it('takes the official certification mark from the state canvass page and lists certified counties', async () => {
    const canvassUrl = utCanvassPageUrl('2025-11-04');
    expect(canvassUrl).toBe(UT_CANVASS_PAGES['2025-11-04']);
    expect(utCanvassPageUrl('2024-06-25')).toBeNull();

    const stored2025 = {
      date: '2025-11-04',
      objectKey: 'datasets/ut-ltgov-results-20251104/2025-12-01/export-general11042025.json',
      url: utElectionExportUrl('Utah/export-general11042025.json'),
      sha256: 'a'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2025-12-01T12:00:00.000Z',
    };
    expect(SOURCE.certifiedLabelUrl?.(stored2025)).toBe(canvassUrl);
    expect(SOURCE.certifiedLabelFor?.(stored2025)).toBe(UT_MUNICIPAL_CANVASS_LABEL);

    const officialHtml = `<!doctype html><html><head><title>County Canvass Certifications and Results - 2025 Municipal General Election</title></head><body>
      <h1>County Canvass Certifications and Results</h1>
      <ul>
        <li><a href="/wp-content/uploads/2025/11/Salt-Lake-County-Canvass.pdf">Salt Lake County</a></li>
        <li><a href="/wp-content/uploads/2025/11/Utah-County-Canvass.pdf">Utah County</a></li>
        <li><a href="/wp-content/uploads/2025/11/Cache_Canvass_2025.pdf">Cache</a></li>
      </ul>
    </body></html>`;

    const certifiedCounties = parseUtCanvassCounties(officialHtml);
    expect([...certifiedCounties].sort()).toEqual([
      'Cache County',
      'Salt Lake County',
      'Utah County',
    ]);
    expect(certifiedCounties.has('Beaver County')).toBe(false);

    const makeRun = (html: string) => {
      const bucket = createMemoryBucket();
      const fetcher: Fetcher = {
        async fetch(req) {
          if (req.url === canvassUrl) {
            const key = 'cache/raw/ut-canvass.html';
            const written = await bucket.putBytes(key, Buffer.from(html, 'utf8'), 'text/html');
            return {
              kind: 'ok',
              finalUrl: req.url,
              status: 200,
              contentType: 'text/html',
              etag: null,
              lastModified: null,
              sha256: written.sha256,
              bytes: written.bytes,
              cacheKey: key,
            };
          }
          return { kind: 'error', status: 404, reason: 'http_status' };
        },
        download: () => Promise.reject(new Error('not used')),
        stream: () => Promise.reject(new Error('not used')),
      };
      return createRunContext({
        env: ENV,
        now: new Date('2026-12-26T12:00:00.000Z'),
        bucket,
        fetcher,
        log: captureLogger().log,
      });
    };

    expect(await certifiedPageSeen(makeRun(officialHtml), SOURCE, stored2025)).toBe(true);
    expect(
      await certifiedPageSeen(
        makeRun('<html><body><h1>Unofficial Preliminary Tallies</h1></body></html>'),
        SOURCE,
        stored2025,
      ),
    ).toBe(false);
  });

  it('guards NONPARTISAN party/title prefixes and person-name retention titles without misclassifying elected offices or ballot measures', () => {
    const guardedExport = JSON.stringify({
      electionName: '2026 General Election',
      results: { ballotItems: [] },
      localResults: [
        {
          name: 'Grand',
          results: {
            ballotItems: [
              {
                id: 'GrandComm1',
                name: 'NONPARTISAN County Commission District 1',
                type: 'Local',
                voteFor: 1,
                contestType: 'Candidate',
                partyName: 'NONPARTISAN',
                ballotOptions: [
                  { name: 'Alex Morgan', voteCount: 2400, politicalParty: 'NONPARTISAN' },
                  { name: 'Chris Taylor', voteCount: 1900, politicalParty: 'Republican' },
                ],
              },
            ],
          },
        },
        {
          name: 'Weber',
          results: {
            ballotItems: [
              {
                id: 'WeberComm1',
                name: 'County Commission Seat B',
                type: 'Local',
                voteFor: 1,
                contestType: 'Candidate',
                ballotOptions: [
                  { name: 'Sam Rivera', voteCount: 18500, politicalParty: 'UNA' },
                  { name: 'Pat Nelson', voteCount: 22100, politicalParty: 'Republican' },
                ],
              },
            ],
          },
        },
        {
          name: 'Salt Lake',
          results: {
            ballotItems: [
              {
                id: 'SLJustice1',
                name: 'Paul Farr',
                type: 'Local',
                voteFor: 1,
                contestType: 'Candidate',
                ballotOptions: [
                  { name: 'Yes', voteCount: 180400 },
                  { name: 'No', voteCount: 41200 },
                ],
              },
              {
                id: 'SLJustice2',
                name: 'Shauna Graves-Robertson',
                type: 'Local',
                voteFor: 1,
                contestType: 'Candidate',
                ballotOptions: [
                  { name: 'Yes', voteCount: 175900 },
                  { name: 'No', voteCount: 44800 },
                ],
              },
              {
                id: 'SLProp1',
                name: 'Proposition 1 Local Sales Tax',
                type: 'Local',
                voteFor: 1,
                contestType: 'Candidate',
                ballotOptions: [
                  { name: 'Yes', voteCount: 90000 },
                  { name: 'No', voteCount: 110000 },
                ],
              },
            ],
          },
        },
        {
          name: 'Beaver',
          results: {
            ballotItems: [
              {
                id: 'BeaverAtty',
                name: 'County Attorney',
                type: 'Local',
                voteFor: 1,
                contestType: 'Candidate',
                ballotOptions: [
                  { name: 'Yes', voteCount: 1850 },
                  { name: 'No', voteCount: 420 },
                ],
              },
            ],
          },
        },
      ],
    });

    expect(extractUtRetentionCandidate('Paul Farr')).toBe('Paul Farr');
    expect(extractUtRetentionCandidate('Shauna Graves-Robertson')).toBe('Shauna Graves-Robertson');
    expect(extractUtRetentionCandidate('Retention of Judge Jordan Lee')).toBe('Jordan Lee');
    expect(extractUtRetentionCandidate('County Attorney')).toBeNull();
    expect(extractUtRetentionCandidate('Beaver County Attorney')).toBeNull();
    expect(extractUtRetentionCandidate('Proposition 1 Local Sales Tax')).toBeNull();

    const tallies = parseUtData(Buffer.from(guardedExport, 'utf8'));
    expect(tallies).toEqual([
      {
        contestName: 'County Commission District 1',
        jurisdictionText: 'Grand County',
        districtText: null,
        partyText: null,
        electionLabel: '2026 General Election',
        magnitude: 1,
        candidates: [
          { name: 'Alex Morgan', partyText: null, votes: 2400, writeIn: false },
          { name: 'Chris Taylor', partyText: 'Republican', votes: 1900, writeIn: false },
        ],
        writeInTotal: 0,
      },
      {
        contestName: 'County Commission Seat B',
        jurisdictionText: 'Weber County',
        districtText: null,
        partyText: null,
        electionLabel: '2026 General Election',
        magnitude: 1,
        candidates: [
          { name: 'Pat Nelson', partyText: 'Republican', votes: 22100, writeIn: false },
          { name: 'Sam Rivera', partyText: 'UNA', votes: 18500, writeIn: false },
        ],
        writeInTotal: 0,
      },
      {
        contestName: 'Paul Farr',
        jurisdictionText: 'Salt Lake County',
        districtText: null,
        partyText: null,
        electionLabel: '2026 General Election',
        magnitude: null,
        candidates: [
          { name: 'No', partyText: null, votes: 41200, writeIn: false },
          { name: 'Yes', partyText: null, votes: 180400, writeIn: false },
        ],
        writeInTotal: 0,
        retentionCandidate: 'Paul Farr',
      },
      {
        contestName: 'Shauna Graves-Robertson',
        jurisdictionText: 'Salt Lake County',
        districtText: null,
        partyText: null,
        electionLabel: '2026 General Election',
        magnitude: null,
        candidates: [
          { name: 'No', partyText: null, votes: 44800, writeIn: false },
          { name: 'Yes', partyText: null, votes: 175900, writeIn: false },
        ],
        writeInTotal: 0,
        retentionCandidate: 'Shauna Graves-Robertson',
      },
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

  it('parses and resolves all 27 seats for Aspen Peaks, Lake Mountain, Timpanogos, and Ogden Valley City without ever matching Ogden City or ending Alpine early (DN-60)', () => {
    // 1. Verify data/post-census-founding-units.yaml registers all 4 units with 27 total seats and does NOT
    // end Alpine School District early.
    const rawUnits = parseYaml(
      readFileSync(join(repoRoot(), 'data', 'post-census-founding-units.yaml'), 'utf8'),
      'post-census-founding-units.yaml',
    ) as readonly {
      readonly key: string;
      readonly state: string;
      readonly name: string;
      readonly kind: string;
      readonly offices: readonly { readonly office_type_id: string; readonly seats: number }[];
      readonly end_predecessor_early?: boolean;
      readonly never_match_units?: readonly string[];
    }[];
    const utUnits = rawUnits.filter((u) => u.state === 'UT');
    expect(utUnits.map((u) => u.key).sort()).toEqual([
      'ut_new:aspen-peaks-school-district',
      'ut_new:lake-mountain-school-district',
      'ut_new:ogden-valley-city',
      'ut_new:timpanogos-school-district',
    ]);
    const totalSeats = utUnits.reduce(
      (sum, u) => sum + u.offices.reduce((s, o) => s + o.seats, 0),
      0,
    );
    expect(totalSeats).toBe(27);
    for (const sd of utUnits.filter((u) => u.kind === 'school_district')) {
      expect(sd.end_predecessor_early).toBe(false);
    }

    // 2. Build a synthetic 2025-11-04 export payload containing all 27 contests (21 school board + 6 Ogden Valley City).
    const schoolDistricts = [
      ['Aspen Peaks', 'ut_new:aspen-peaks-school-district'],
      ['Lake Mountain', 'ut_new:lake-mountain-school-district'],
      ['Timpanogos', 'ut_new:timpanogos-school-district'],
    ] as const;

    const utahCountyItems = schoolDistricts.flatMap(([name]) =>
      Array.from({ length: 7 }, (_, i) => ({
        id: `${name.replace(/\s+/gu, '')}D${String(i + 1)}`,
        name: `${name} School District Board of Education District ${String(i + 1)}`,
        type: 'Local',
        voteFor: 1,
        contestType: 'Candidate',
        ballotOptions: [
          { name: `Alex ${name.split(' ')[0] ?? name}Winner${String(i + 1)}`, voteCount: 4200 + i },
          { name: `Jordan RunnerUp${String(i + 1)}`, voteCount: 3100 + i },
        ],
      })),
    );
    const weberCountyItems = [
      {
        id: 'OgdenValleyMayor',
        name: 'Ogden Valley City Mayor',
        type: 'Local',
        voteFor: 1,
        contestType: 'Candidate',
        ballotOptions: [
          { name: 'Casey ValleyWinner', voteCount: 2800 },
          { name: 'Morgan ValleyRunner', voteCount: 1900 },
        ],
      },
      ...Array.from({ length: 5 }, (_, i) => ({
        id: `OgdenValleyCouncil${String(i + 1)}`,
        name: `Ogden Valley City Council District ${String(i + 1)}`,
        type: 'Local',
        voteFor: 1,
        contestType: 'Candidate',
        ballotOptions: [{ name: `Riley CouncilWinner${String(i + 1)}`, voteCount: 600 + i }],
      })),
    ];

    const exportJson = JSON.stringify({
      electionName: '2025 Municipal General Election',
      localResults: [
        { name: 'Utah', ballotItems: utahCountyItems },
        { name: 'Weber', ballotItems: weberCountyItems },
      ],
    });
    const tallies = parseUtData(Buffer.from(exportJson, 'utf8'));
    expect(tallies).toHaveLength(27);

    // 3. Resolve all 27 contests via contest-maps/ut.ts and verify exact unit placement + Ogden City guard.
    const jurisdictions = [
      { key: 'census:176542', kind: 'city' as const, name: 'Ogden city', parentKey: null },
      {
        key: 'ut_new:ogden-valley-city',
        kind: 'city' as const,
        name: 'Ogden Valley city',
        parentKey: null,
      },
      {
        key: 'census:211079',
        kind: 'school_district' as const,
        name: 'Alpine School District',
        parentKey: null,
      },
      ...schoolDistricts.map(([name, key]) => ({
        key,
        kind: 'school_district' as const,
        name: `${name} School District`,
        parentKey: null,
      })),
    ];
    const offices = [
      {
        slug: 'ut-ogden-city-mayor',
        title: 'Ogden city Mayor',
        jurisdictionKey: 'census:176542',
        officeTypeId: 'mayor',
        districtKey: 'tiger:place:4955980',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ut-ogden-valley-city-mayor',
        title: 'Ogden Valley city Mayor',
        jurisdictionKey: 'ut_new:ogden-valley-city',
        officeTypeId: 'mayor',
        districtKey: 'county_approx:ut_new:ogden-valley-city',
        seats: 1,
        placeholder: false,
      },
      ...Array.from({ length: 5 }, (_, i) => ({
        slug: `ut-ogden-valley-city-council-district-${String(i + 1)}`,
        title: `Ogden Valley city Council, District ${String(i + 1)}`,
        jurisdictionKey: 'ut_new:ogden-valley-city',
        officeTypeId: 'city-council',
        districtKey: `parent_fallback:ut_new:ogden-valley-city:district-${String(i + 1)}`,
        seats: 1,
        placeholder: false,
      })),
      ...schoolDistricts.flatMap(([name, key]) =>
        Array.from({ length: 7 }, (_, i) => ({
          slug: `ut-${name.toLowerCase().replace(/\s+/gu, '-')}-board-district-${String(i + 1)}`,
          title: `${name} School District Board of Education, District ${String(i + 1)}`,
          jurisdictionKey: key,
          officeTypeId: 'school-board',
          districtKey: `parent_fallback:${key}:district-${String(i + 1)}`,
          seats: 1,
          placeholder: false,
        })),
      ),
    ];

    const parseCtx = {
      state: 'UT',
      today: '2026-12-30',
      checkedAt: '2026-12-30T00:00:00.000Z',
      jurisdictions,
      districts: [],
      offices,
      elections: [],
      tracks: [],
      officeholders: [],
    };
    const mkRow = (officeText: string, jurisdictionText: string): AllowedFilingRow => ({
      name: 'Casey Sample',
      first_name: 'Casey',
      middle_name: null,
      last_name: 'Sample',
      suffix: null,
      office_text: officeText,
      district_text: null,
      jurisdiction_text: jurisdictionText,
      party: null,
      filed_on: null,
      status: 'filed',
      election_date: '2025-11-04',
      source_url: 'https://electionresults.utah.gov/cdn/results/Utah/export-general11042025.json',
    });

    const resolvedSlugs = tallies.map((t) =>
      resolveUtContestMapOffice(mkRow(t.contestName, t.jurisdictionText ?? ''), parseCtx),
    );
    expect(resolvedSlugs.every((s) => s !== null)).toBe(true);
    expect(new Set(resolvedSlugs).size).toBe(27);
    expect(resolvedSlugs).toContain('ut-ogden-valley-city-mayor');
    expect(resolvedSlugs).not.toContain('ut-ogden-city-mayor');

    // CRITICAL TRAP: Even if Ogden Valley City is NOT in jurisdictions (only Ogden City exists),
    // Ogden Valley City Mayor and Council contests MUST NEVER resolve to Ogden City!
    const ogdenOnlyCtx = {
      ...parseCtx,
      jurisdictions: jurisdictions.filter((j) => j.key !== 'ut_new:ogden-valley-city'),
      offices: offices.filter((o) => o.jurisdictionKey !== 'ut_new:ogden-valley-city'),
    };
    for (const ovTally of tallies.filter((t) => /ogden valley/iu.test(t.contestName))) {
      expect(
        resolveUtContestMapOffice(mkRow(ovTally.contestName, 'Weber County'), ogdenOnlyCtx),
        ovTally.contestName,
      ).toBeNull();
    }

    // Same guard inside inventory resolver (`resolveContest`): Ogden Valley Mayor/Council NEVER
    // matches Ogden City even when a loose city rule extracts "Ogden" or "Ogden Valley".
    const utCityMayorRule: LocalContestRule = {
      state: 'UT',
      source: 'ut-ltgov-results',
      office_pattern: '^(?i:(?<unit>[a-z ]+?) (?:city )?mayor)$',
      office_type_id: 'mayor',
      unit_kind: 'city',
      unit_from: 'unit',
      strip_words: ['city', 'town'],
      district_from: 'none',
      title: 'Mayor',
    };
    const ogdenOnlyUnits: UnitIndexEntry[] = [
      {
        key: 'census:176542',
        kind: 'city',
        name: 'Ogden city',
        folded: 'ogden city',
        countyGeoids: ['49057'],
        active: true,
      },
    ];
    const refusedOv = placeGroup(
      {
        source: 'ut-ltgov-results',
        officeText: 'Ogden Valley City Mayor',
        districtText: null,
        jurisdictionText: 'Weber County',
        countyFips: '49057',
      },
      [utCityMayorRule],
      ogdenOnlyUnits,
      'UT',
    );
    expect('reason' in refusedOv).toBe(true);
    if ('reason' in refusedOv) {
      expect(refusedOv.reason).toBe('unit_not_found');
    }

    // When Ogden Valley City IS present in units, it resolves strictly to ut_new:ogden-valley-city.
    const withOgdenValleyUnits: UnitIndexEntry[] = [
      ...ogdenOnlyUnits,
      {
        key: 'ut_new:ogden-valley-city',
        kind: 'city',
        name: 'Ogden Valley city',
        folded: 'ogden valley city',
        countyGeoids: ['49057'],
        active: true,
      },
    ];
    const placedOv = placeGroup(
      {
        source: 'ut-ltgov-results',
        officeText: 'Ogden Valley City Mayor',
        districtText: null,
        jurisdictionText: 'Weber County',
        countyFips: '49057',
      },
      [utCityMayorRule],
      withOgdenValleyUnits,
      'UT',
    );
    expect('unitKey' in placedOv).toBe(true);
    if ('unitKey' in placedOv) {
      expect(placedOv.unitKey).toBe('ut_new:ogden-valley-city');
    }
  });

  it('enables backfillListedDates and handles ranked-choice duplicate choices and final rounds', () => {
    expect(SOURCE.backfillListedDates).toBe(true);
    const rcvMunicipalExport = JSON.stringify({
      electionName: '2025 Municipal General Election',
      localResults: [
        {
          name: 'Utah',
          ballotItems: [
            {
              id: 'RcvMayor1',
              name: 'Vineyard City Mayor - 1st Choice',
              type: 'Local',
              voteFor: 1,
              contestType: 'Candidate',
              ballotOptions: [
                { name: 'Alex Carter', voteCount: 420 },
                { name: 'Jordan Ellis', voteCount: 380 },
                { name: 'Morgan Reed', voteCount: 250 },
              ],
            },
            {
              id: 'RcvMayor2',
              name: 'Vineyard City Mayor - 2nd Choice',
              type: 'Local',
              voteFor: 1,
              contestType: 'Candidate',
              ballotOptions: [
                { name: 'Alex Carter', voteCount: 210 },
                { name: 'Jordan Ellis', voteCount: 460 },
              ],
            },
            {
              id: 'RcvCouncil1',
              name: 'Genola Town Mayor - 1st Choice',
              type: 'Local',
              voteFor: 1,
              contestType: 'Candidate',
              ballotOptions: [
                { name: 'Taylor Brooks', voteCount: 620 },
                { name: 'Casey Kim', voteCount: 300 },
              ],
            },
            {
              id: 'RcvCouncil2',
              name: 'Genola Town Mayor - 2nd Choice',
              type: 'Local',
              voteFor: 1,
              contestType: 'Candidate',
              ballotOptions: [{ name: 'Casey Kim', voteCount: 200 }],
            },
            {
              id: 'RcvPayson1',
              name: 'Payson City Council - 1st Choice',
              type: 'Local',
              voteFor: 2,
              contestType: 'Candidate',
              ballotOptions: [
                { name: 'Riley Fox', voteCount: 500 },
                { name: 'Avery Quinn', voteCount: 480 },
              ],
            },
            {
              id: 'RcvPaysonFinal',
              name: 'Payson City Council - Final Round',
              type: 'Local',
              voteFor: 2,
              contestType: 'Candidate',
              ballotOptions: [
                { name: 'Riley Fox', voteCount: 720 },
                { name: 'Avery Quinn', voteCount: 690 },
              ],
            },
          ],
        },
      ],
    });

    const tallies = parseUtData(Buffer.from(rcvMunicipalExport, 'utf8'));
    // Secondary choice items are dropped; Payson prefers Final Round over 1st Choice;
    // Vineyard non-majority 1st Choice sets holdWinner; Genola outright majority does not.
    expect(tallies.map((t) => [t.contestName, t.holdWinner ?? false])).toEqual([
      ['Genola Town Mayor', false],
      ['Payson City Council', false],
      ['Vineyard City Mayor', true],
    ]);
    expect(tallies.find((t) => t.contestName === 'Payson City Council')?.candidates).toEqual([
      { name: 'Avery Quinn', partyText: null, votes: 690, writeIn: false },
      { name: 'Riley Fox', partyText: null, votes: 720, writeIn: false },
    ]);
  });
});

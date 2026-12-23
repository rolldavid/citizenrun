import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../env.ts';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { createRunContext } from '../../lib/runner.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  GA_JURISDICTION_URL,
  SOURCE,
  gaElectionDataUrl,
  parseGaData,
  parseGaJurisdiction,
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

describe('Georgia official results reader', () => {
  it('parses the jurisdiction listing and selects non-recount statewide elections on shared dates', () => {
    const elections = parseGaJurisdiction(Buffer.from(JURISDICTION_FIXTURE, 'utf8'));
    expect(elections).toHaveLength(4);
    expect(selectGaElection(elections, '2024-05-21')?.id).toBe('2024MayGenPri');
    expect(selectGaElection(elections, '2024-11-05')?.id).toBe('2024NovGen');
    expect(selectGaElection(elections, '2024-01-01')).toBeNull();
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

    expect(await SOURCE.listDates(ctx)).toEqual(['2024-05-21', '2024-11-05']);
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
});

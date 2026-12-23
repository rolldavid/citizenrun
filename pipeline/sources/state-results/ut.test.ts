import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../env.ts';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { createRunContext } from '../../lib/runner.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  SOURCE,
  UT_JURISDICTION_URL,
  parseUtData,
  parseUtJurisdiction,
  selectUtElection,
  utElectionDataUrl,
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

describe('Utah official results reader', () => {
  it('parses the jurisdiction listing and ignores recount duplicates when a full election exists', () => {
    const elections = parseUtJurisdiction(Buffer.from(JURISDICTION_FIXTURE, 'utf8'));
    expect(elections).toHaveLength(3);
    expect(selectUtElection(elections, '2024-06-25')?.id).toBe('primary06252024');
    expect(selectUtElection(elections, '2024-11-05')?.id).toBe('general11052024');
    expect(selectUtElection(elections, '2020-11-03')).toBeNull();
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
});

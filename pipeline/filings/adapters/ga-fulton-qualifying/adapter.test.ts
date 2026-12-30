import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../../env.ts';
import type { Fetcher } from '../../../lib/fetch/types.ts';
import { createRunContext } from '../../../lib/runner.ts';
import { captureLogger } from '../../../testing/capture-log.ts';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { ParseContext } from '../../types.ts';
import {
  GA_FULTON_QUALIFYING_SOURCE_ID,
  GA_FULTON_QUALIFYING_URL,
  createGaFultonQualifying,
  gaFultonQualifying,
  parseFultonDate,
  parseGaFultonQualifying,
  resolveFultonCandidateStatus,
} from './adapter.ts';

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

const FULTON_QUALIFYING_HTML = `<!doctype html>
<html>
<head><title>Candidate Information | Fulton County Registration and Elections</title></head>
<body>
  <main>
    <h1>November 2, 2027 Municipal General Election — Qualified Candidates</h1>
    <h2>City of Atlanta</h2>
    <table>
      <tr>
        <th>Candidate Name</th>
        <th>Office Sought</th>
        <th>District</th>
        <th>Qualifying Date</th>
        <th>Status</th>
      </tr>
      <tr>
        <td>Elena Vance (I)</td>
        <td>Mayor</td>
        <td></td>
        <td>08/18/2027</td>
        <td>Qualified</td>
      </tr>
      <tr>
        <td>Jordan Brooks</td>
        <td>City Council Member</td>
        <td>District 3</td>
        <td>08/19/2027</td>
        <td>Qualified</td>
      </tr>
      <tr>
        <td>Taylor Cho (Withdrawn)</td>
        <td>City Council President</td>
        <td></td>
        <td>08/20/2027</td>
        <td>Qualified</td>
      </tr>
      <tr>
        <td>fixture@example.test</td>
        <td>City Council Member</td>
        <td>District 5</td>
        <td>08/20/2027</td>
        <td>Qualified</td>
      </tr>
    </table>

    <h2>March 16, 2027 Special Election — City of Roswell</h2>
    <table>
      <tr>
        <th>Municipality</th>
        <th>Qualified Candidate</th>
        <th>Office</th>
        <th>Date Filed</th>
        <th>Status</th>
      </tr>
      <tr>
        <td>Roswell</td>
        <td>Avery Kim</td>
        <td>City Council Post 4 (Unexpired Term)</td>
        <td>2027-01-12</td>
        <td>Qualified</td>
      </tr>
    </table>
  </main>
</body>
</html>`;

describe('Fulton County municipal qualifying adapter', () => {
  it('parses US, ISO, and written dates cleanly', () => {
    expect(parseFultonDate('08/18/2027')).toBe('2027-08-18');
    expect(parseFultonDate('8/5/27')).toBe('2027-08-05');
    expect(parseFultonDate('November 2, 2027')).toBe('2027-11-02');
    expect(parseFultonDate('2027-01-12')).toBe('2027-01-12');
    expect(parseFultonDate('---')).toBeNull();
    expect(parseFultonDate('02/30/2027')).toBeNull();
  });

  it('resolves candidate status tags cleanly', () => {
    expect(resolveFultonCandidateStatus('Elena Vance (I)', 'Qualified')).toEqual({
      name: 'Elena Vance',
      status: 'qualified',
      statusLabel: 'Qualified',
    });
    expect(resolveFultonCandidateStatus('Taylor Cho (Withdrawn)', 'Qualified')).toEqual({
      name: 'Taylor Cho',
      status: 'withdrawn',
      statusLabel: 'Withdrawn',
    });
    expect(resolveFultonCandidateStatus('Morgan Lee', 'Disqualified')).toEqual({
      name: 'Morgan Lee',
      status: 'disqualified',
      statusLabel: 'Disqualified',
    });
  });

  it('parses multi-municipality and special-election qualifying tables and drops PII rows', () => {
    const parsed = parseGaFultonQualifying(Buffer.from(FULTON_QUALIFYING_HTML, 'utf8'));
    expect(parsed.errors).toBe(1); // email row dropped
    expect(parsed.rows).toHaveLength(4);
    expectNoPersonalData(parsed.rows);
    expect(
      parsed.rows.map((r) => [
        r.row.name,
        r.row.jurisdiction_text,
        r.row.office_text,
        r.row.status,
        r.row.election_date,
        r.electionKind,
      ]),
    ).toEqual([
      ['Elena Vance', 'Atlanta', 'Mayor', 'qualified', '2027-11-02', 'general'],
      [
        'Jordan Brooks',
        'Atlanta',
        'City Council Member District 3',
        'qualified',
        '2027-11-02',
        'general',
      ],
      ['Taylor Cho', 'Atlanta', 'City Council President', 'withdrawn', '2027-11-02', 'general'],
      [
        'Avery Kim',
        'Roswell',
        'City Council Post 4 (Unexpired Term)',
        'qualified',
        '2027-03-16',
        'special',
      ],
    ]);
  });

  it('returns listedEmpty when valid candidate-information page has no active qualifying table', () => {
    const emptyPage = `<html><body><h1>Fulton County Candidate Information</h1><p>Qualifying opens August 2027.</p></body></html>`;
    const parsed = parseGaFultonQualifying(Buffer.from(emptyPage, 'utf8'));
    expect(parsed.rows).toEqual([]);
    expect(parsed.listedEmpty).toBe(true);
    expect(() =>
      parseGaFultonQualifying(
        Buffer.from('<html><body><h1>404 Not Found</h1></body></html>', 'utf8'),
      ),
    ).toThrow(FilingFormatError);
  });

  it('downloads and snapshots the qualifying HTML page and stops on challenge', async () => {
    const bucket = createMemoryBucket();
    const okFetcher: Fetcher = {
      fetch: () => Promise.reject(new Error('not used')),
      stream: () => Promise.reject(new Error('not used')),
      async download(req, key) {
        expect(req.url).toBe(GA_FULTON_QUALIFYING_URL);
        expect(req.class).toBe('adapter');
        const written = await bucket.putBytes(
          key,
          Buffer.from(FULTON_QUALIFYING_HTML, 'utf8'),
          'text/html',
        );
        return {
          kind: 'ok',
          finalUrl: req.url,
          status: 200,
          contentType: 'text/html',
          etag: '"v1"',
          lastModified: null,
          sha256: written.sha256,
          bytes: written.bytes,
          cacheKey: key,
        };
      },
    };
    const run = createRunContext({
      env: ENV,
      now: new Date('2027-08-21T12:00:00Z'),
      bucket,
      fetcher: okFetcher,
      log: captureLogger().log,
    });

    const parse: ParseContext = {
      state: 'GA',
      today: '2027-08-21',
      checkedAt: '2027-08-21T12:00:00Z',
      jurisdictions: [],
      districts: [],
      offices: [],
      elections: [],
      tracks: [],
      officeholders: [],
    };

    expect(gaFultonQualifying.id).toBe(GA_FULTON_QUALIFYING_SOURCE_ID);
    const snap = await gaFultonQualifying.fetch({ run, previous: null, parse });
    expect(snap?.url).toBe(GA_FULTON_QUALIFYING_URL);

    const challengeAdapter = createGaFultonQualifying({
      fetcher: {
        fetch: () => Promise.reject(new Error('not used')),
        stream: () => Promise.reject(new Error('not used')),
        download: () => Promise.resolve({ kind: 'challenge', status: 403 }),
      },
    });
    await expect(challengeAdapter.fetch({ run, previous: null, parse })).rejects.toMatchObject({
      constructor: FilingFetchError,
      reason: 'challenge',
    });
  });
});

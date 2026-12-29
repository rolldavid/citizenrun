import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../env.ts';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { createRunContext } from '../../lib/runner.ts';
import { storedZip } from '../../lib/zip.fixtures.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { currentVersionUrl, detailXmlUrl, electionSettingsUrl } from './clarity.ts';
import { ResultsFormatError } from './types.ts';
import {
  SOURCE,
  WV_CERTIFIED_LABEL,
  WV_ELECTIONS,
  isWvCountyChildExcludedContest,
  parseWvDetailXml,
  parseWvSummaryJson,
  wvSettingsUrl,
  wvSiteUrl,
} from './wv.ts';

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

const PRIMARY_DETAIL_XML =
  '<?xml version="1.0" encoding="utf-8"?>\r\n' +
  '<ElectionResult>\r\n' +
  '<ElectionName>2024 Primary</ElectionName>\r\n' +
  '<ElectionDate>5/14/2024</ElectionDate>\r\n' +
  '<Region>WV</Region>\r\n' +
  '<ElectionVoterTurnout totalVoters="1100000" ballotsCast="310000" />\r\n' +
  '<Contest key="100" text="U.S. SENATOR - REP" voteFor="1" isQuestion="false">\r\n' +
  '<Choice key="1" text="ALEXANDER  GRANT" party="REP" totalVotes="140500" />\r\n' +
  '<Choice key="2" text="SAMANTHA REID" party="REP" totalVotes="62100" />\r\n' +
  '</Contest>\r\n' +
  '<Contest key="250" text="GOVERNOR - LBN" voteFor="1" isQuestion="false">\r\n' +
  '<Choice key="3" text="NO CANDIDATE FILED" party="LBN" totalVotes="0" />\r\n' +
  '</Contest>\r\n' +
  '<Contest key="999" text="BALLOTS CAST" voteFor="1" isQuestion="false">\r\n' +
  '<Choice key="9" text="TOTAL" party="" totalVotes="310000" />\r\n' +
  '</Contest>\r\n' +
  '</ElectionResult>\r\n';

describe('West Virginia official results reader', () => {
  it('maps listed dates to Clarity site URLs and settings URLs', () => {
    expect(wvSiteUrl('2024-11-05')).toBe('https://results.enr.clarityelections.com/WV/122766/');
    expect(wvSiteUrl('2026-11-03')).toBe('https://results.enr.clarityelections.com/WV/127496/');
    expect(wvSiteUrl('2016-11-08')).toBeNull();
    expect(
      wvSettingsUrl(
        'https://results.enr.clarityelections.com/WV/122766/356048/reports/detailxml.zip',
      ),
    ).toBe(
      'https://results.enr.clarityelections.com/WV/122766/356048/json/en/electionsettings.json',
    );
    expect(wvSettingsUrl('https://example.test/other.zip')).toBeNull();
    expect(SOURCE.certifiedLabel).toBe(WV_CERTIFIED_LABEL);
  });

  it('parses detail.xml, collapses double spaces, handles LBN primary suffix, and drops placeholder choices', () => {
    const tallies = parseWvDetailXml(Buffer.from(PRIMARY_DETAIL_XML, 'utf8'));
    expect(tallies).toEqual([
      {
        contestName: 'GOVERNOR - LBN',
        jurisdictionText: null,
        districtText: null,
        partyText: 'LBN',
        electionLabel: '2024 Primary',
        magnitude: 1,
        candidates: [],
        writeInTotal: 0,
      },
      {
        contestName: 'U.S. SENATOR - REP',
        jurisdictionText: null,
        districtText: null,
        partyText: 'REP',
        electionLabel: '2024 Primary',
        magnitude: 1,
        candidates: [
          { name: 'ALEXANDER GRANT', partyText: 'REP', votes: 140500, writeIn: false },
          { name: 'SAMANTHA REID', partyText: 'REP', votes: 62100, writeIn: false },
        ],
        writeInTotal: 0,
      },
    ]);
  });

  it('rejects a zip archive without detail.xml', async () => {
    const zip = storedZip([{ name: 'summary.xml', data: Buffer.from('<x/>', 'utf8') }]);
    await expect(SOURCE.parse(zip, '2024-05-14')).rejects.toThrow(ResultsFormatError);
  });

  it('fetches current_ver.txt and detailxml.zip and parses the stored archive', async () => {
    const bucket = createMemoryBucket();
    const requests: FetchRequest[] = [];
    const site = wvSiteUrl('2024-05-14');
    if (site === null) throw new Error('expected WV Clarity site URL');
    const zip = storedZip([{ name: 'detail.xml', data: Buffer.from(PRIMARY_DETAIL_XML, 'utf8') }]);
    const fetcher: Fetcher = {
      async fetch(req) {
        requests.push(req);
        if (req.url === currentVersionUrl(site)) {
          const key = 'cache/raw/wv-ver.txt';
          const written = await bucket.putBytes(key, Buffer.from('345534\r\n'), 'text/plain');
          return {
            kind: 'ok',
            finalUrl: req.url,
            status: 200,
            contentType: 'text/plain',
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
        if (req.url === detailXmlUrl(site, '345534')) {
          const written = await bucket.putBytes(key, zip, 'application/zip');
          return {
            kind: 'ok',
            finalUrl: req.url,
            status: 200,
            contentType: 'application/zip',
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

    expect(await SOURCE.listDates(ctx)).toEqual(Object.keys(WV_ELECTIONS).sort());
    const stored = await SOURCE.fetchDate(ctx, '2024-05-14', null);
    if (stored === null) throw new Error('expected stored export');
    expect(stored.url).toBe(detailXmlUrl(site, '345534'));
    expect(SOURCE.certifiedLabelUrl?.(stored)).toBe(wvSettingsUrl(stored.url));
    expect(requests.map((r) => r.url)).toEqual([
      currentVersionUrl(site),
      detailXmlUrl(site, '345534'),
      electionSettingsUrl(site, '345534'),
    ]);
    const raw = await bucket.getBytes(stored.objectKey);
    if (raw === null) throw new Error('expected raw archive bytes');
    expect((await SOURCE.parse(raw, '2024-05-14')).length).toBe(2);
  });

  it('filters statewide and House of Delegates contests out of county child summary.json while keeping county and board contests', () => {
    expect(isWvCountyChildExcludedContest('House of Delegates - District 42')).toBe(true);
    expect(isWvCountyChildExcludedContest('State Senator - 17th Senatorial District')).toBe(true);
    expect(isWvCountyChildExcludedContest('Governor - REP')).toBe(true);
    expect(isWvCountyChildExcludedContest('County Commissioner - REP')).toBe(false);
    expect(isWvCountyChildExcludedContest('Board of Education')).toBe(false);
    expect(isWvCountyChildExcludedContest('Magistrate - Division 2')).toBe(false);

    const summaryRaw = Buffer.from(
      JSON.stringify([
        {
          C: 'House of Delegates - District 42 - REP',
          VF: '1',
          CH: ['Alex Sample'],
          P: ['REP'],
          V: [1200],
        },
        {
          C: 'Board of Education',
          VF: '2',
          CH: ['Blair Sample', 'Casey Sample'],
          P: ['NON', 'NON'],
          V: [2300, 1950],
        },
        {
          C: 'County Commissioner - REP',
          VF: '1',
          CH: ['NO CANDIDATE FILED'],
          P: ['REP'],
          V: [0],
        },
      ]),
    );
    const rawTallies = parseWvSummaryJson(summaryRaw, 'Kanawha');
    const aggregated = SOURCE.aggregateDateExports?.([
      {
        stored: {
          date: '2024-05-14',
          objectKey: 'datasets/wv-results-20240514/2026-12-23/county-kanawha-122786-summary.json',
          url: 'https://results.enr.clarityelections.com/WV/Kanawha/122786/355999/json/en/summary.json',
          sha256: 'a'.repeat(64),
          etag: null,
          lastModified: null,
          fetchedAt: '2026-12-23T00:00:00.000Z',
        },
        tallies: rawTallies,
        certifiedStated: true,
      },
    ]);
    const tallies = aggregated?.[0]?.tallies ?? [];
    expect(tallies).toEqual([
      {
        contestName: 'Board of Education',
        jurisdictionText: 'Kanawha',
        districtText: null,
        partyText: null,
        electionLabel: null,
        magnitude: 2,
        candidates: [
          { name: 'Blair Sample', partyText: 'NON', votes: 2300, writeIn: false },
          { name: 'Casey Sample', partyText: 'NON', votes: 1950, writeIn: false },
        ],
        writeInTotal: 0,
      },
      {
        contestName: 'County Commissioner - REP',
        jurisdictionText: 'Kanawha',
        districtText: null,
        partyText: 'REP',
        electionLabel: null,
        magnitude: 1,
        candidates: [],
        writeInTotal: 0,
      },
    ]);
    expect(
      wvSettingsUrl(
        'https://results.enr.clarityelections.com/WV/Kanawha/122786/355999/json/en/summary.json',
      ),
    ).toBe(
      'https://results.enr.clarityelections.com/WV/Kanawha/122786/355999/json/en/electionsettings.json',
    );
    expect(SOURCE.severalPerDate).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';
import type { AllowedFilingRow } from '@citizenrun/shared';
import type { PipelineEnv } from '../../env.ts';
import type { ParseContext } from '../../filings/types.ts';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { createRunContext } from '../../lib/runner.ts';
import { storedZip } from '../../lib/zip.fixtures.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { currentVersionUrl, detailXmlUrl, electionSettingsUrl } from './clarity.ts';
import { resolveOffice as resolveWvOffice } from './contest-maps/wv.ts';
import { resolveResultContest } from './contest.ts';
import { runHistory } from './history.ts';
import { downloadExport } from './store.ts';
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

  it('resolves plain town councils, May nonpartisan finals, Chester VF=ward, Westover townless wards, and two-county cities', () => {
    const parse: ParseContext = {
      state: 'WV',
      today: '2026-12-29',
      checkedAt: '2026-12-29T00:00:00.000Z',
      districts: [],
      tracks: [],
      officeholders: [],
      jurisdictions: [
        { key: 'census:136408', kind: 'city', name: 'Granville town', parentKey: null },
        { key: 'census:209761', kind: 'city', name: 'Auburn town', parentKey: null },
        { key: 'census:136401', kind: 'city', name: 'Benwood city', parentKey: null },
        { key: 'census:176975', kind: 'city', name: 'Chester city', parentKey: null },
        { key: 'census:187963', kind: 'city', name: 'Westover city', parentKey: null },
        { key: 'census:209756', kind: 'city', name: 'Weirton city', parentKey: null },
      ],
      offices: [
        {
          slug: 'wv-granville-council',
          jurisdictionKey: 'census:136408',
          officeTypeId: 'city-council',
          title: 'Granville town Council',
          districtKey: 'census:136408',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'wv-auburn-council',
          jurisdictionKey: 'census:209761',
          officeTypeId: 'city-council',
          title: 'Auburn town Council',
          districtKey: 'census:209761',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'wv-benwood-council',
          jurisdictionKey: 'census:136401',
          officeTypeId: 'city-council',
          title: 'Benwood city Council',
          districtKey: 'census:136401',
          seats: 8,
          placeholder: false,
        },
        {
          slug: 'wv-chester-council',
          jurisdictionKey: 'census:176975',
          officeTypeId: 'city-council',
          title: 'Chester city Council',
          districtKey: 'census:176975',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'wv-westover-council',
          jurisdictionKey: 'census:187963',
          officeTypeId: 'city-council',
          title: 'Westover city Council',
          districtKey: 'census:187963',
          seats: 6,
          placeholder: false,
        },
        {
          slug: 'wv-westover-mayor',
          jurisdictionKey: 'census:187963',
          officeTypeId: 'mayor',
          title: 'Westover city Mayor',
          districtKey: 'census:187963',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'wv-weirton-council',
          jurisdictionKey: 'census:209756',
          officeTypeId: 'city-council',
          title: 'Weirton city Council',
          districtKey: 'census:209756',
          seats: 7,
          placeholder: false,
        },
      ],
      elections: [],
    };

    const row = (office_text: string, jurisdiction_text = 'Monongalia'): AllowedFilingRow => ({
      name: 'Avery Aldridge',
      first_name: 'Avery',
      middle_name: null,
      last_name: 'Aldridge',
      suffix: null,
      office_text,
      district_text: null,
      jurisdiction_text,
      party: null,
      filed_on: null,
      status: 'filed',
      election_date: '2026-05-12',
      source_url: 'https://results.enr.clarityelections.com/WV/',
    });

    expect(resolveWvOffice(row('COUNCIL MEMBER TOWN OF GRANVILLE'), parse)).toBe(
      'wv-granville-council',
    );
    expect(resolveWvOffice(row('TOWN COUNCIL AUBURN', 'Ritchie'), parse)).toBe('wv-auburn-council');
    expect(resolveWvOffice(row('CITY COUNCIL WARD 1 CITY OF BENWOOD', 'Marshall'), parse)).toBe(
      'wv-benwood-council',
    );
    // Unexpired term must not collide with regular plain council mapping.
    expect(resolveWvOffice(row('TOWN COUNCIL UNEXPIRED TERM AUBURN', 'Ritchie'), parse)).toBeNull();

    // Chester prints ward number in VF: Ward 3 with VF=3 must normalize to magnitude=1!
    const chesterSummary = Buffer.from(
      JSON.stringify([
        {
          C: 'CITY OF CHESTER COUNCIL WARD 3',
          VF: '3',
          CH: ['Avery Aldridge', 'Blair Beaumont'],
          P: ['NON', 'NON'],
          V: [210, 140],
        },
      ]),
    );
    const chesterTallies = parseWvSummaryJson(chesterSummary, 'Hancock');
    expect(chesterTallies[0]?.magnitude).toBe(1);

    // Westover townless ward contests inherit Westover from the ballot's Mayor contest.
    const westoverSummary = Buffer.from(
      JSON.stringify([
        {
          C: 'MAYOR - WESTOVER',
          VF: '1',
          CH: ['Casey Caldwell'],
          P: ['NON'],
          V: [500],
        },
        {
          C: 'COUNCIL MEMBER WARD 1',
          VF: '1',
          CH: ['Devon Delaney'],
          P: ['NON'],
          V: [180],
        },
      ]),
    );
    const westoverTallies = parseWvSummaryJson(westoverSummary, 'Monongalia');
    const ward1 = westoverTallies.find((t) => /WARD 1/u.test(t.contestName));
    expect(ward1).toBeDefined();
    if (ward1 === undefined) return;
    expect(ward1.contestName).toBe('COUNCIL MEMBER WARD 1 CITY OF WESTOVER');
    expect(resolveWvOffice(row(ward1.contestName, 'Monongalia'), parse)).toBe(
      'wv-westover-council',
    );

    // Nonpartisan WV May municipal contest resolves as `kind: 'general'` (final election!).
    const resolvedMay = resolveResultContest(
      'WV',
      ward1,
      '2026-05-12',
      'https://results.enr.clarityelections.com/WV/Monongalia/126209/1/json/en/summary.json',
      parse,
      { id: 'wv-sos-results', resolver: 'filing_map' },
      null,
    );
    expect(resolvedMay).toEqual({
      officeSlug: 'wv-westover-council',
      kind: 'general',
      party: null,
      electionKey: null,
    });

    // Multi-county Weirton (Hancock + Brooke): partial slice is held; complete pair is summed!
    const weirtonHancock = parseWvSummaryJson(
      Buffer.from(
        JSON.stringify([
          {
            C: 'CITY COUNCIL WARD 1 CITY OF WEIRTON',
            VF: '1',
            CH: ['Emery Ellis', 'Finley Foster'],
            P: ['NON', 'NON'],
            V: [300, 200],
          },
        ]),
      ),
      'Hancock',
    );
    const weirtonBrooke = parseWvSummaryJson(
      Buffer.from(
        JSON.stringify([
          {
            C: 'CITY COUNCIL WARD 1 CITY OF WEIRTON',
            VF: '1',
            CH: ['Emery Ellis', 'Finley Foster'],
            P: ['NON', 'NON'],
            V: [120, 400],
          },
        ]),
      ),
      'Brooke',
    );
    const mkStored = (county: string) => ({
      date: '2024-11-05',
      objectKey: `datasets/wv-results-20241105/2026-12-23/county-${county.toLowerCase()}-summary.json`,
      url: `https://results.enr.clarityelections.com/WV/${county}/122766/1/json/en/summary.json`,
      sha256: 'b'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2026-12-23T00:00:00.000Z',
    });

    // Single county only -> held (0 tallies emitted).
    const partialWeirton = SOURCE.aggregateDateExports?.([
      { stored: mkStored('Hancock'), tallies: weirtonHancock, certifiedStated: true },
    ]);
    expect(partialWeirton?.[0]?.tallies).toEqual([]);

    // Both Hancock + Brooke -> summed (Finley wins 600 to 420!).
    const completeWeirton = SOURCE.aggregateDateExports?.([
      { stored: mkStored('Hancock'), tallies: weirtonHancock, certifiedStated: true },
      { stored: mkStored('Brooke'), tallies: weirtonBrooke, certifiedStated: true },
    ]);
    const summed = completeWeirton?.flatMap((e) => e.tallies) ?? [];
    expect(summed).toHaveLength(1);
    expect(summed[0]?.candidates).toEqual([
      { name: 'Emery Ellis', partyText: 'NON', votes: 420, writeIn: false },
      { name: 'Finley Foster', partyText: 'NON', votes: 600, writeIn: false },
    ]);
  });

  it('combines distinct ward contests of one WV council on one day in history.ts while still dropping duplicate contests', async () => {
    const bucket = createMemoryBucket();
    const marshallUrl =
      'https://results.enr.clarityelections.com/WV/Marshall/126209/1/json/en/summary.json';
    const marshallPayload = Buffer.from(
      JSON.stringify([
        {
          C: 'CITY COUNCIL WARD 1 CITY OF BENWOOD',
          VF: '1',
          CH: ['Avery Aldridge', 'Blair Beaumont'],
          P: ['NON', 'NON'],
          V: [120, 80],
        },
        {
          C: 'CITY COUNCIL WARD 2 CITY OF BENWOOD',
          VF: '1',
          CH: ['Casey Caldwell', 'Devon Delaney'],
          P: ['NON', 'NON'],
          V: [150, 90],
        },
      ]),
    );
    const fetcher: Fetcher = {
      async fetch(req) {
        if (req.url.endsWith('electionsettings.json')) {
          const key = 'cache/raw/wv-settings.json';
          const s = await bucket.putBytes(
            key,
            Buffer.from(JSON.stringify({ ElectionStatus: WV_CERTIFIED_LABEL })),
            'application/json',
          );
          return {
            kind: 'ok',
            finalUrl: req.url,
            status: 200,
            contentType: 'application/json',
            etag: null,
            lastModified: null,
            sha256: s.sha256,
            bytes: s.bytes,
            cacheKey: key,
          };
        }
        return { kind: 'error', status: 404, reason: 'http_status' };
      },
      async download(req, key) {
        if (req.url === marshallUrl) {
          const written = await bucket.putBytes(key, marshallPayload, 'application/json');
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
      now: new Date('2026-12-29T12:00:00.000Z'),
      bucket,
      fetcher,
      log: captureLogger().log,
    });
    const testSource = {
      ...SOURCE,
      resolver: 'filing_map' as const,
      async fetchDate(runCtx: typeof ctx, date: string, previous: null) {
        return downloadExport(runCtx, SOURCE, {
          date,
          url: marshallUrl,
          fileName: 'county-marshall-summary.json',
          previous,
        });
      },
    };
    const parse: ParseContext = {
      state: 'WV',
      today: '2026-12-29',
      checkedAt: '2026-12-29T00:00:00.000Z',
      districts: [],
      tracks: [],
      officeholders: [],
      jurisdictions: [
        { key: 'census:136401', kind: 'city', name: 'Benwood city', parentKey: null },
      ],
      offices: [
        {
          slug: 'wv-benwood-council',
          jurisdictionKey: 'census:136401',
          officeTypeId: 'city-council',
          title: 'Benwood city Council',
          districtKey: 'census:136401',
          seats: 8,
          placeholder: false,
        },
      ],
      elections: [],
    };
    const outcome = await runHistory(ctx, testSource, '2026-05-12', parse, new Map());
    expect(outcome.rows).toHaveLength(1);
    const combined = outcome.rows[0];
    expect(combined).toBeDefined();
    if (combined === undefined) return;
    expect(combined.office_key).toBe('wv-benwood-council');
    expect(combined.kind).toBe('general');
    expect(
      (combined.candidates ?? [])
        .filter((c) => c.winner)
        .map((c) => c.name)
        .sort(),
    ).toEqual(['Avery Aldridge', 'Casey Caldwell']);
  });
});

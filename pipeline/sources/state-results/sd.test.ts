import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../env.ts';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { createRunContext } from '../../lib/runner.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { tallyToResult } from './aggregate.ts';
import {
  SD_ELECTIONS,
  SD_SOURCES,
  SOURCE,
  parseSdHeadingDate,
  parseSdHtml,
  sdResultsUrl,
  shouldHoldSdCityWinner,
} from './sd.ts';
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

const SWR_GENERAL_HTML = `
<html><body>
<h2>General Election November 5, 2024</h2>
<div class="wrapper-inside wrapper-border">
  <div class="display-results-box-a"><h1>United States Representative</h1></div>
  <input type="button" class="export-button" value="County Level" party="" />
  <div class="section group">
    <div class="col display-results-box-d">
      <h1><img src="/Images/winner-icon2.png" class="winner-icon" />Casey  Miller </h1>
      <h2 class="Republican">Republican</h2>
    </div>
    <div class="col display-results-box-f"><h1>298,410</h1></div>
  </div>
  <div class="section group">
    <div class="col display-results-box-d">
      <h1>Jordan Taylor</h1>
      <h2 class="Democratic">Democratic</h2>
    </div>
    <div class="col display-results-box-f"><h1>119,205</h1></div>
  </div>
</div>
</body></html>`;

const LEG_PRIMARY_HTML = `
<html><body>
<h2>Primary Election June 4, 2024</h2>
<div class="wrapper-inside wrapper-border">
  <div class="display-results-box-a">
    <h1>State Senator - District 04<span class="recount-text">(Recounted Results)</span></h1>
  </div>
  <input type="button" class="export-button" value="County Level" party="REP" />
  <div class="section group">
    <div class="col display-results-box-d">
      <h1>Avery Hansen</h1>
      <h2 class="Republican">Republican</h2>
    </div>
    <div class="col display-results-box-f"><h1>2,140</h1></div>
  </div>
  <div class="section group">
    <div class="col display-results-box-d">
      <h1>Drew Olson</h1>
      <h2 class="Republican">Republican</h2>
    </div>
    <div class="col display-results-box-f"><h1>2,115</h1></div>
  </div>
</div>
</body></html>`;

describe('South Dakota official results reader', () => {
  it('builds statewide and legislative URLs and parses heading dates', () => {
    expect(sdResultsUrl('2024-11-05', 'statewide')).toBe(
      'https://electionresults.sd.gov/resultsSW.aspx?type=SWR&map=CTY&eid=684',
    );
    expect(sdResultsUrl('2024-11-05', 'legislative')).toBe(
      'https://electionresults.sd.gov/resultsSW.aspx?type=LEG&map=DIST&eid=684',
    );
    expect(sdResultsUrl('2026-11-03', 'statewide')).toBe(
      'https://electionresults.sd.gov/resultsSW.aspx?type=SWR&map=CTY',
    );
    expect(sdResultsUrl('2026-07-28', 'legislative')).toBeNull();
    expect(parseSdHeadingDate('General Election November 5, 2024')).toBe('2024-11-05');
    expect(parseSdHeadingDate('Primary Election June 4, 2024')).toBe('2024-06-04');
  });

  it('parses statewide general contest cards and normalizes candidate spacing', () => {
    const tallies = parseSdHtml(SWR_GENERAL_HTML, '2024-11-05', 'statewide');
    expect(tallies).toEqual([
      {
        contestName: 'United States Representative',
        jurisdictionText: null,
        districtText: null,
        partyText: null,
        electionLabel: 'General Election November 5, 2024',
        magnitude: null,
        candidates: [
          { name: 'Casey Miller', partyText: 'Republican', votes: 298410, writeIn: false },
          { name: 'Jordan Taylor', partyText: 'Democratic', votes: 119205, writeIn: false },
        ],
        writeInTotal: 0,
      },
    ]);
  });

  it('parses legislative primary cards, strips recount tags, extracts districtText and primary party', () => {
    const tallies = parseSdHtml(LEG_PRIMARY_HTML, '2024-06-04', 'legislative');
    expect(tallies).toEqual([
      {
        contestName: 'State Senator',
        jurisdictionText: null,
        districtText: 'District 04',
        partyText: 'REP',
        electionLabel: 'Primary Election June 4, 2024',
        magnitude: null,
        candidates: [
          { name: 'Avery Hansen', partyText: 'Republican', votes: 2140, writeIn: false },
          { name: 'Drew Olson', partyText: 'Republican', votes: 2115, writeIn: false },
        ],
        writeInTotal: 0,
      },
    ]);
  });

  it('rejects a page whose election date does not match or has no contest cards', () => {
    expect(() => parseSdHtml(SWR_GENERAL_HTML, '2026-11-03', 'statewide')).toThrow(
      ResultsFormatError,
    );
    expect(() => parseSdHtml('<html><body>empty</body></html>', '2024-11-05', 'statewide')).toThrow(
      ResultsFormatError,
    );
  });

  it('exposes statewide and legislative parts and fetches and parses exports', async () => {
    expect(SD_SOURCES.map((s) => s.id)).toEqual(['sd-sos-results', 'sd-sos-results-leg']);
    const bucket = createMemoryBucket();
    const requests: FetchRequest[] = [];
    const expectedUrl = sdResultsUrl('2024-11-05', 'statewide');
    if (expectedUrl === null) throw new Error('expected statewide URL');
    const fetcher: Fetcher = {
      fetch: () => Promise.reject(new Error('not used')),
      async download(req, key) {
        requests.push(req);
        if (req.url === expectedUrl) {
          const written = await bucket.putBytes(
            key,
            Buffer.from(SWR_GENERAL_HTML, 'utf8'),
            'text/html',
          );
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
      stream: () => Promise.reject(new Error('not used')),
    };
    const ctx = createRunContext({
      env: ENV,
      now: new Date('2026-12-23T12:00:00.000Z'),
      bucket,
      fetcher,
      log: captureLogger().log,
    });

    expect(await SOURCE.listDates(ctx)).toEqual(Object.keys(SD_ELECTIONS).sort());
    const stored = await SOURCE.fetchDate(ctx, '2024-11-05', null);
    expect(stored?.url).toBe(expectedUrl);
    expect(requests.map((r) => r.url)).toEqual([expectedUrl]);
    const raw = await bucket.getBytes(stored?.objectKey ?? '');
    if (raw === null) throw new Error('expected stored export');
    expect((await SOURCE.parse(raw, '2024-11-05')).length).toBe(1);
  });

  it('holds SD city contest winners when 3+ candidates ran and leader has under 50%, but never school boards or >50% winners', () => {
    expect(sdResultsUrl('2026-06-02', 'municipal')).toBe(
      'https://electionresults.sd.gov/resultsSW.aspx?type=mun&map=CTY&eid=773',
    );
    const municipalHtml = `
<html><body>
<h2>Municipal Election June 2, 2026</h2>
<div class="wrapper-inside wrapper-border">
  <div class="display-results-box-a"><h1>Sioux Falls Mayor</h1></div>
  <div class="section group"><div class="col display-results-box-d"><h1><img class="winner-icon" />Leader One</h1></div><div class="col display-results-box-f"><h1>3,700</h1></div></div>
  <div class="section group"><div class="col display-results-box-d"><h1>Runner Two</h1></div><div class="col display-results-box-f"><h1>3,200</h1></div></div>
  <div class="section group"><div class="col display-results-box-d"><h1>Third Three</h1></div><div class="col display-results-box-f"><h1>3,100</h1></div></div>
</div>
<div class="wrapper-inside wrapper-border">
  <div class="display-results-box-a"><h1>Sioux Falls City Council - At Large A</h1></div>
  <div class="section group"><div class="col display-results-box-d"><h1><img class="winner-icon" />Council Leader</h1></div><div class="col display-results-box-f"><h1>4,700</h1></div></div>
  <div class="section group"><div class="col display-results-box-d"><h1>Council Two</h1></div><div class="col display-results-box-f"><h1>3,000</h1></div></div>
  <div class="section group"><div class="col display-results-box-d"><h1>Council Three</h1></div><div class="col display-results-box-f"><h1>2,300</h1></div></div>
</div>
<div class="wrapper-inside wrapper-border">
  <div class="display-results-box-a"><h1>Mitchell City Council - Ward 2</h1></div>
  <div class="section group"><div class="col display-results-box-d"><h1><img class="winner-icon" />Mitchell A</h1></div><div class="col display-results-box-f"><h1>450</h1></div></div>
  <div class="section group"><div class="col display-results-box-d"><h1>Mitchell B</h1></div><div class="col display-results-box-f"><h1>320</h1></div></div>
  <div class="section group"><div class="col display-results-box-d"><h1>Mitchell C</h1></div><div class="col display-results-box-f"><h1>230</h1></div></div>
</div>
<div class="wrapper-inside wrapper-border">
  <div class="display-results-box-a"><h1>Rapid City Council - Ward 1</h1></div>
  <div class="section group"><div class="col display-results-box-d"><h1><img class="winner-icon" />Majority Winner</h1></div><div class="col display-results-box-f"><h1>540</h1></div></div>
  <div class="section group"><div class="col display-results-box-d"><h1>Second Place</h1></div><div class="col display-results-box-f"><h1>260</h1></div></div>
  <div class="section group"><div class="col display-results-box-d"><h1>Third Place</h1></div><div class="col display-results-box-f"><h1>200</h1></div></div>
</div>
<div class="wrapper-inside wrapper-border">
  <div class="display-results-box-a"><h1>Aberdeen Mayor</h1></div>
  <div class="section group"><div class="col display-results-box-d"><h1><img class="winner-icon" />Two Race Winner</h1></div><div class="col display-results-box-f"><h1>600</h1></div></div>
  <div class="section group"><div class="col display-results-box-d"><h1>Two Race Runner</h1></div><div class="col display-results-box-f"><h1>400</h1></div></div>
</div>
<div class="wrapper-inside wrapper-border">
  <div class="display-results-box-a"><h1>Sioux Falls School District School Board</h1></div>
  <div class="section group"><div class="col display-results-box-d"><h1><img class="winner-icon" />School Leader</h1></div><div class="col display-results-box-f"><h1>4,200</h1></div></div>
  <div class="section group"><div class="col display-results-box-d"><h1>School Two</h1></div><div class="col display-results-box-f"><h1>3,500</h1></div></div>
  <div class="section group"><div class="col display-results-box-d"><h1>School Three</h1></div><div class="col display-results-box-f"><h1>2,300</h1></div></div>
</div>
</body></html>`;

    const tallies = parseSdHtml(municipalHtml, '2026-06-02', 'municipal');
    const byName = new Map(tallies.map((t) => [t.contestName, t]));

    // Sioux Falls Mayor (37%) and At Large A (47%) stay separate and both are held.
    expect(byName.get('Sioux Falls Mayor')?.holdWinner).toBe(true);
    expect(byName.get('Sioux Falls City Council - At Large A')?.holdWinner).toBe(true);
    // Unverified city ordinance (Mitchell Ward 2, 45%) is held until ordinance is verified.
    expect(byName.get('Mitchell City Council - Ward 2')?.holdWinner).toBe(true);
    // Strict majority (>50%) and 2-candidate races are NOT held.
    expect(byName.get('Rapid City Council - Ward 1')?.holdWinner).toBeUndefined();
    expect(byName.get('Aberdeen Mayor')?.holdWinner).toBeUndefined();
    // School board contests need no majority and are NEVER held.
    expect(byName.get('Sioux Falls School District School Board')?.holdWinner).toBeUndefined();

    // Verify aggregate.ts emits votes with NO winner for Sioux Falls Mayor.
    const sfMayor = byName.get('Sioux Falls Mayor');
    if (sfMayor === undefined) throw new Error('expected Sioux Falls Mayor tally');
    const sfMayorResult = tallyToResult({
      tally: sfMayor,
      officeSlug: 'sd-sioux-falls-city-mayor',
      electionDate: '2026-06-02',
      kind: 'general',
      party: null,
      magnitude: 1,
      electionKey: null,
      turnoutClass: 'primary',
      certified: true,
      sourceUrl: 'https://electionresults.sd.gov/resultsSW.aspx?type=mun&map=CTY&eid=773',
      checkedAt: '2026-12-26T00:00:00.000Z',
    });
    expect('skipped' in sfMayorResult).toBe(false);
    if (!('skipped' in sfMayorResult)) {
      expect(sfMayorResult.candidates?.every((c) => !c.winner)).toBe(true);
      expect(sfMayorResult.winner_votes).toBeNull();
      expect(sfMayorResult.total_votes).toBe(10000);
    }

    // Verified plurality-only city is released, while Sioux Falls stays held even if listed.
    expect(
      shouldHoldSdCityWinner({
        contestName: 'Mitchell City Council - Ward 2',
        electionLabel: 'Municipal Election June 2, 2026',
        part: 'municipal',
        candidates: [
          { votes: 450, writeIn: false },
          { votes: 320, writeIn: false },
          { votes: 230, writeIn: false },
        ],
        writeInTotal: 0,
        verifiedPluralityCities: new Set(['Mitchell']),
      }),
    ).toBe(false);
    expect(
      shouldHoldSdCityWinner({
        contestName: 'Sioux Falls Mayor',
        electionLabel: 'Municipal Election June 2, 2026',
        part: 'municipal',
        candidates: [
          { votes: 3700, writeIn: false },
          { votes: 3200, writeIn: false },
          { votes: 3100, writeIn: false },
        ],
        writeInTotal: 0,
        verifiedPluralityCities: new Set(['Sioux Falls']),
      }),
    ).toBe(true);
    // A runoff election itself is never held.
    expect(
      shouldHoldSdCityWinner({
        contestName: 'Sioux Falls Mayor',
        electionLabel: 'Municipal Runoff Election June 23, 2026',
        part: 'municipal',
        candidates: [
          { votes: 5100, writeIn: false },
          { votes: 4900, writeIn: false },
          { votes: 100, writeIn: false },
        ],
        writeInTotal: 0,
      }),
    ).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../env.ts';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { createRunContext } from '../../lib/runner.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { SOURCE, maPrimaryDate, maSearchUrl, maStageForDate, parseMaHtml } from './ma.ts';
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

const GENERAL_HTML_FIXTURE = `
<html><body>
<table id="search_results_table">
  <tbody>
    <tr id="election-id-9001" class="election_item general_party">
      <td class="year first">2024</td>
      <td>U.S. Senate</td>
      <td>Statewide</td>
      <td class="party_border_top">General Election</td>
      <td class="candidates_container_cell">
        <table class="candidates">
          <tbody>
            <tr class="is_winner">
              <td class="candidate">
                <div class="name"><a href="/candidates/view/1">Dana Parker</a></div>
                <div class="party">Democratic</div>
              </td>
              <td class="number">2,010,450</td>
              <td class="number">60.1%</td>
            </tr>
            <tr class="odd">
              <td class="candidate">
                <div class="name"><a href="/candidates/view/2">Chris Holloway</a></div>
                <div class="party">Republican</div>
              </td>
              <td class="number">1,320,110</td>
              <td class="number">39.5%</td>
            </tr>
            <tr class="other-candidates">
              <td class="candidate"><div class="name">... and 1 other candidate</div></td>
              <td class="number">&nbsp;</td>
              <td class="number">&nbsp;</td>
            </tr>
            <tr class="candidate-after-cutoff">
              <td class="candidate">
                <div class="name"><a href="/candidates/view/3">Jamie Reyes</a></div>
                <div class="party"> (Write-In)</div>
              </td>
              <td class="number">315</td>
              <td class="number">0.0%</td>
            </tr>
            <tr class="non_candidate n_all_other_votes">
              <td class="candidate">All Others</td>
              <td class="number">4,120</td>
              <td class="number">0.1%</td>
            </tr>
            <tr class="non_candidate n_blank_votes">
              <td class="candidate">Blanks</td>
              <td class="number">52,000</td>
              <td class="number">&nbsp;</td>
            </tr>
            <tr class="non_candidate n_total_votes">
              <td class="candidate">Total Votes Cast</td>
              <td class="number">3,386,995</td>
              <td class="number">&nbsp;</td>
            </tr>
            <tr class="more_info"><td colspan="5"><a href="/elections/view/9001/">See Details</a></td></tr>
          </tbody>
        </table>
      </td>
    </tr>
    <tr id="election-id-9002" class="election_item general_party">
      <td class="year first">2024</td>
      <td>State Representative</td>
      <td>1st Bristol</td>
      <td class="party_border_top">Special General Election</td>
      <td class="candidates_container_cell">
        <table class="candidates"><tbody>
          <tr><td class="candidate"><div class="name">Special Candidate</div><div class="party">Democratic</div></td><td class="number">5,000</td></tr>
        </tbody></table>
      </td>
    </tr>
  </tbody>
</table>
</body></html>`;

const PRIMARY_HTML_FIXTURE = `
<html><body>
<table id="search_results_table">
  <tbody>
    <tr id="election-id-9101" class="election_item">
      <td class="year first">2024</td>
      <td>President</td>
      <td>Statewide</td>
      <td class="party_border_top">Democratic Primary</td>
      <td class="candidates_container_cell">
        <table class="candidates"><tbody>
          <tr><td class="candidate"><div class="name">March Candidate</div><div class="party">Democratic</div></td><td class="number">500,000</td></tr>
        </tbody></table>
      </td>
    </tr>
    <tr id="election-id-9102" class="election_item">
      <td class="year first">2024</td>
      <td>State Senate</td>
      <td>2nd Middlesex</td>
      <td class="party_border_top">Democratic Primary</td>
      <td class="candidates_container_cell">
        <table class="candidates"><tbody>
          <tr><td class="candidate"><div class="name">Robin Patel</div><div class="party">Democratic</div></td><td class="number">14,220</td></tr>
          <tr><td class="candidate"><div class="name">Samira Cruz</div><div class="party">Democratic</div></td><td class="number">11,050</td></tr>
          <tr class="non_candidate n_all_other_votes"><td class="candidate">All Others</td><td class="number">88</td></tr>
        </tbody></table>
      </td>
    </tr>
  </tbody>
</table>
</body></html>`;

describe('Massachusetts official results reader', () => {
  it('resolves biennial general and state primary dates and URLs', () => {
    const primary2024 = maPrimaryDate(2024);
    expect(primary2024).toBe('2024-09-03');
    expect(maStageForDate('2024-11-05')).toBe('General');
    expect(maStageForDate('2024-09-03')).toBe('Primaries');
    expect(maStageForDate('2025-11-04')).toBeNull();
    expect(maSearchUrl(2024, 'General')).toBe(
      'https://electionstats.state.ma.us/elections/search/year_from:2024/year_to:2024/stage:General',
    );
  });

  it('parses general election contests, named write-ins, and All Others totals while skipping specials', () => {
    const tallies = parseMaHtml(GENERAL_HTML_FIXTURE, '2024-11-05');
    expect(tallies).toEqual([
      {
        contestName: 'U.S. Senate',
        jurisdictionText: null,
        districtText: null,
        partyText: null,
        electionLabel: '2024 General Election',
        magnitude: null,
        candidates: [
          { name: 'Chris Holloway', partyText: 'Republican', votes: 1320110, writeIn: false },
          { name: 'Dana Parker', partyText: 'Democratic', votes: 2010450, writeIn: false },
          { name: 'Jamie Reyes', partyText: null, votes: 315, writeIn: true },
        ],
        writeInTotal: 4120,
      },
    ]);
  });

  it('parses state primary contests with partyText and excludes March presidential primary offices', () => {
    const tallies = parseMaHtml(PRIMARY_HTML_FIXTURE, '2024-09-03');
    expect(tallies).toEqual([
      {
        contestName: 'State Senate',
        jurisdictionText: null,
        districtText: '2nd Middlesex',
        partyText: 'Democratic',
        electionLabel: '2024 Democratic Primary',
        magnitude: null,
        candidates: [
          { name: 'Robin Patel', partyText: 'Democratic', votes: 14220, writeIn: false },
          { name: 'Samira Cruz', partyText: 'Democratic', votes: 11050, writeIn: false },
        ],
        writeInTotal: 88,
      },
    ]);
  });

  it('rejects HTML without the search results table', () => {
    expect(() => parseMaHtml('<html><body>No table</body></html>', '2024-11-05')).toThrow(
      ResultsFormatError,
    );
  });

  it('lists biennial election dates and downloads and parses a search page', async () => {
    const bucket = createMemoryBucket();
    const requests: FetchRequest[] = [];
    const fetcher: Fetcher = {
      fetch: () => Promise.reject(new Error('not used')),
      async download(req, key) {
        requests.push(req);
        if (req.url === maSearchUrl(2024, 'General')) {
          const written = await bucket.putBytes(
            key,
            Buffer.from(GENERAL_HTML_FIXTURE, 'utf8'),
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

    const dates = await SOURCE.listDates(ctx);
    expect(dates).toContain('2024-09-03');
    expect(dates).toContain('2024-11-05');
    expect(dates).toContain('2026-11-03');

    const stored = await SOURCE.fetchDate(ctx, '2024-11-05', null);
    expect(stored?.url).toBe(maSearchUrl(2024, 'General'));
    expect(requests.map((r) => r.url)).toEqual([maSearchUrl(2024, 'General')]);
    const raw = await bucket.getBytes(stored?.objectKey ?? '');
    if (raw === null) throw new Error('expected stored export');
    expect((await SOURCE.parse(raw, '2024-11-05')).length).toBe(1);
  });

  it('keeps 2026 county/council rows including Franklin County Sheriff vacancy vote while excluding Special stages', () => {
    const html2026 = `
<html><body>
<table id="search_results_table">
  <tbody>
    <tr class="election_item">
      <td>2026</td>
      <td>Governor's Council</td>
      <td>4th</td>
      <td>General Election</td>
      <td><table class="candidates"><tbody>
        <tr><td class="candidate"><div class="name">Council Winner</div><div class="party">Democratic</div></td><td class="number">145,200</td></tr>
      </tbody></table></td>
    </tr>
    <tr class="election_item">
      <td>2026</td>
      <td>Sheriff</td>
      <td>Franklin</td>
      <td>General Election</td>
      <td><table class="candidates"><tbody>
        <tr><td class="candidate"><div class="name">Franklin Vacancy Winner</div><div class="party">Democratic</div></td><td class="number">24,100</td></tr>
      </tbody></table></td>
    </tr>
    <tr class="election_item">
      <td>2026</td>
      <td>State Senate</td>
      <td>1st Middlesex</td>
      <td>Special General Election</td>
      <td><table class="candidates"><tbody>
        <tr><td class="candidate"><div class="name">Special Senate Winner</div><div class="party">Democratic</div></td><td class="number">12,300</td></tr>
      </tbody></table></td>
    </tr>
    <tr class="election_item">
      <td>2026</td>
      <td>State Representative</td>
      <td>5th Essex</td>
      <td>Special State Election</td>
      <td><table class="candidates"><tbody>
        <tr><td class="candidate"><div class="name">Special House Winner</div><div class="party">Democratic</div></td><td class="number">7,800</td></tr>
      </tbody></table></td>
    </tr>
  </tbody>
</table>
</body></html>`;
    const tallies = parseMaHtml(html2026, '2026-11-03');
    expect(tallies.map((t) => [t.contestName, t.districtText])).toEqual([
      ["Governor's Council", '4th'],
      ['Sheriff', 'Franklin'],
    ]);
  });
});

import { describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import { scriptedRun } from '../dataset.fixtures.ts';
import {
  MT_DEFAULT_URL,
  MT_RESULT_CATEGORIES,
  SOURCE,
  SOURCE_IDS,
  mtCategoryUrl,
  parseMtElectionDate,
  parseMtHtml,
} from './mt.ts';
import { ResultsFormatError } from './types.ts';

const SYNTHETIC_DEFAULT_HTML = `<!DOCTYPE html>
<html lang="en">
<body>
  <input type="hidden" id="hidElectionType" value="General" />
  <input type="hidden" id="hidElectionDate" value="11/3/2026" />
</body>
</html>`;

const SYNTHETIC_FED_HTML = `<!DOCTYPE html>
<html lang="en">
<body>
  <input type="hidden" id="hidElectionType" value="General" />
  <input type="hidden" id="hidElectionDate" value="11/3/2026" />
  <div class="header-title">
    <h1>2026</h1>
    <h2>General Election - November 3, 2026</h2>
  </div>
  <div class="wrapper-inside wrapper-border">
    <div>
      <div class="display-results-box-wrapper">
        <div class="display-results-box-a">
          <h1>UNITED STATES SENATOR</h1>
        </div>
      </div>
      <div class="section group">
        <div class="col display-results-box-d wide-28">
          <h1>CANDIDATE ALPHA</h1>
          <h2 class="Republican">Republican</h2>
        </div>
        <div class="col display-results-box-f">
          <h1>240,100</h1>
        </div>
      </div>
      <div class="section group">
        <div class="col display-results-box-d wide-28">
          <h1>CANDIDATE BETA</h1>
          <h2 class="Democrat">Democrat</h2>
        </div>
        <div class="col display-results-box-f">
          <h1>198,450</h1>
        </div>
      </div>
      <div class="display-results-box-wrapper">
        <div class="display-results-box-a">
          <h1>SUPREME COURT JUSTICE #4</h1>
        </div>
      </div>
      <div class="section group">
        <div class="col display-results-box-d">
          <h1>JUDGE GAMMA</h1>
          <h2 class="Non-Partisan">Non-Partisan</h2>
        </div>
        <div class="col display-results-box-f">
          <h1>275,000</h1>
        </div>
      </div>
      <div class="section group">
        <div class="col display-results-box-d">
          <h1>JUDGE DELTA</h1>
          <h2 class="Non-Partisan">Non-Partisan</h2>
        </div>
        <div class="col display-results-box-f">
          <h1>188,000</h1>
        </div>
      </div>
    </div>
  </div>
</body>
</html>`;

describe('mt-results', () => {
  it('registers as an active multi-page export matching sources.yaml', async () => {
    expect(SOURCE_IDS).toEqual(['mt-results']);
    const entry = (await loadSources()).find((s) => s.id === SOURCE.id);
    expect(entry).toMatchObject({ state: 'MT', results_host: true });
    expect(entry?.hosts).toContain('electionresults.mt.gov');
    expect(SOURCE).toMatchObject({
      id: 'mt-results',
      state: 'MT',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: null,
      severalPerDate: true,
      parserVersion: 2,
    });
  });

  it('extracts the active election ISO date from hidElectionDate', () => {
    expect(parseMtElectionDate(SYNTHETIC_DEFAULT_HTML)).toBe('2026-11-03');
    expect(parseMtElectionDate('<html><body>No date</body></html>')).toBeNull();
  });

  it('parses statewide contest blocks, parties, nonpartisan seats, and formatted vote counts', () => {
    const tallies = parseMtHtml(SYNTHETIC_FED_HTML);
    expect(tallies).toEqual([
      {
        contestName: 'SUPREME COURT JUSTICE #4',
        jurisdictionText: null,
        districtText: null,
        partyText: null,
        electionLabel: '2026 General Election - November 3, 2026',
        magnitude: null,
        candidates: [
          { name: 'JUDGE DELTA', partyText: null, votes: 188000, writeIn: false },
          { name: 'JUDGE GAMMA', partyText: null, votes: 275000, writeIn: false },
        ],
        writeInTotal: 0,
      },
      {
        contestName: 'UNITED STATES SENATOR',
        jurisdictionText: null,
        districtText: null,
        partyText: null,
        electionLabel: '2026 General Election - November 3, 2026',
        magnitude: null,
        candidates: [
          { name: 'CANDIDATE ALPHA', partyText: 'Republican', votes: 240100, writeIn: false },
          { name: 'CANDIDATE BETA', partyText: 'Democrat', votes: 198450, writeIn: false },
        ],
        writeInTotal: 0,
      },
    ]);
  });

  it('lists the active date and downloads all category pages for that date', async () => {
    const { ctx, fetcher } = scriptedRun((url) => {
      if (url === MT_DEFAULT_URL) {
        return { kind: 'body', contentType: 'text/html', body: SYNTHETIC_DEFAULT_HTML };
      }
      if (url.includes('/resultsSW.aspx?type=')) {
        return { kind: 'body', contentType: 'text/html', body: SYNTHETIC_FED_HTML };
      }
      return undefined;
    });
    await expect(SOURCE.listDates(ctx)).resolves.toEqual(['2026-11-03']);
    const stored = await SOURCE.fetchDate(ctx, '2026-11-03', null);
    expect(stored?.url).toBe(mtCategoryUrl('FED', 'CTY'));
    expect(fetcher.requests.filter((r) => r.url.includes('/resultsSW.aspx'))).toHaveLength(
      MT_RESULT_CATEGORIES.length,
    );
    await expect(SOURCE.fetchDate(ctx, '2024-11-05', null)).resolves.toBeNull();
  });

  it('rejects unrelated HTML with ResultsFormatError', async () => {
    await expect(
      SOURCE.parse(new TextEncoder().encode('<html><body>Unrelated</body></html>'), '2026-11-03'),
    ).rejects.toThrow(ResultsFormatError);
  });
});

import { describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import { scriptedRun } from '../dataset.fixtures.ts';
import {
  CLARK_NV_RESULTS_URL,
  SOURCE_IDS,
  nvClarkCountyResults,
  parseClarkNvElectionDate,
  parseClarkNvHtml,
} from './clark-county-nv.ts';
import { ResultsFormatError } from './types.ts';

const SYNTHETIC_CLARK_HTML = (status: string) => `<!DOCTYPE html>
<html lang="en">
<head><title>Clark County Election Results - November 3, 2026</title></head>
<body>
  <h1 class="election-title">2026 General Election - November 3, 2026</h1>
  <div class="results-status">${status}</div>
  <div class="turnout-summary">
    <span>Registered Voters: 1,420,500</span>
    <span>Total Ballots Cast: 912,340</span>
  </div>
  <section class="contest">
    <h3 class="contest-title">Clark County Commission, District A</h3>
    <div class="vote-for">Vote For 1</div>
    <table>
      <tbody>
        <tr><td class="candidate-name">Candidate One (DEM)</td><td class="candidate-votes">64,120</td></tr>
        <tr><td class="candidate-name">Candidate Two (REP)</td><td class="candidate-votes">58,410</td></tr>
        <tr><td class="candidate-name">Total Votes</td><td class="candidate-votes">122,530</td></tr>
      </tbody>
    </table>
  </section>
  <section class="contest">
    <h3 class="contest-title">Clark County School District Trustee, District B</h3>
    <div class="vote-for">Vote For 1</div>
    <table>
      <tbody>
        <tr><td class="candidate-name">Trustee Alpha (NP)</td><td class="candidate-votes">49,800</td></tr>
        <tr><td class="candidate-name">Trustee Beta (NP)</td><td class="candidate-votes">41,200</td></tr>
      </tbody>
    </table>
  </section>
  <section class="contest">
    <h3 class="contest-title">State Question No. 1</h3>
    <div class="vote-for">Vote For 1</div>
    <table>
      <tbody>
        <tr><td class="candidate-name">YES</td><td class="candidate-votes">450,000</td></tr>
        <tr><td class="candidate-name">NO</td><td class="candidate-votes">410,000</td></tr>
      </tbody>
    </table>
  </section>
</body>
</html>`;

describe('nv-clark-results', () => {
  it('registers in data/sources.yaml as a county-scoped Nevada results adapter', async () => {
    expect(SOURCE_IDS).toEqual(['nv-clark-results']);
    const entry = (await loadSources()).find((s) => s.id === nvClarkCountyResults.id);
    expect(entry).toMatchObject({ state: 'NV', results_host: true });
    expect(entry?.hosts).toContain('elections.clarkcountynv.gov');
    expect(nvClarkCountyResults.countyScoped).toBe(true);
  });

  it('extracts election date, turnout, local contests with Vote For, skips ballot questions, and gates official status', () => {
    expect(parseClarkNvElectionDate(SYNTHETIC_CLARK_HTML('Final Official Results'))).toBe(
      '2026-11-03',
    );
    const official = parseClarkNvHtml(SYNTHETIC_CLARK_HTML('Final Official Results'));
    expect(official.official).toBe(true);
    expect(official.registeredVoters).toBe(1420500);
    expect(official.ballotsCast).toBe(912340);
    expect(official.tallies).toHaveLength(2);
    expect(official.tallies[0]).toMatchObject({
      contestName: 'Clark County Commission, District A',
      jurisdictionText: 'Clark County',
      magnitude: 1,
      candidates: [
        { name: 'Candidate One', partyText: 'DEM', votes: 64120, writeIn: false },
        { name: 'Candidate Two', partyText: 'REP', votes: 58410, writeIn: false },
      ],
    });
    expect(official.tallies[1]).toMatchObject({
      contestName: 'Clark County School District Trustee, District B',
      jurisdictionText: 'Clark County',
      magnitude: 1,
      candidates: [
        { name: 'Trustee Alpha', partyText: null, votes: 49800, writeIn: false },
        { name: 'Trustee Beta', partyText: null, votes: 41200, writeIn: false },
      ],
    });

    const unofficial = parseClarkNvHtml(SYNTHETIC_CLARK_HTML('Unofficial Election Night Results'));
    expect(unofficial.official).toBe(false);
  });

  it('lists active election date, downloads snapshot, and checks certification banner', async () => {
    const { ctx } = scriptedRun((url) => {
      if (url === CLARK_NV_RESULTS_URL) {
        return {
          kind: 'body',
          contentType: 'text/html',
          body: SYNTHETIC_CLARK_HTML('Final Official Results'),
        };
      }
      return undefined;
    });
    await expect(nvClarkCountyResults.listDates(ctx)).resolves.toEqual(['2026-11-03']);
    const stored = await nvClarkCountyResults.fetchDate(ctx, '2026-11-03', null);
    expect(stored?.url).toBe(CLARK_NV_RESULTS_URL);
    await expect(nvClarkCountyResults.fetchDate(ctx, '2024-11-05', null)).resolves.toBeNull();
    const raw = await ctx.bucket.getBytes(stored?.objectKey ?? '');
    if (stored === null || raw === null) throw new Error('expected stored export');
    expect(await nvClarkCountyResults.certifiedStored?.(stored, raw)).toBe(true);
    expect(
      await nvClarkCountyResults.certifiedStored?.(
        stored,
        new TextEncoder().encode(SYNTHETIC_CLARK_HTML('Unofficial Results')),
      ),
    ).toBe(false);
  });

  it('rejects unrelated HTML with ResultsFormatError', () => {
    expect(() => parseClarkNvHtml('<html><body>Not results</body></html>')).toThrow(
      ResultsFormatError,
    );
  });
});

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

  it('parses live ASP.NET WebForms GridView3/GridView4 markup with anonymized candidates, turnout, Vote For, and ballot-question exclusion', async () => {
    const webFormsHtml = (
      statusLabel: string,
      titleLabel = '2026 General Election',
    ) => `<!DOCTYPE html>
<html lang="en">
<head><title>Election Results</title></head>
<body>
  <span id="frmParams_ELECTION_TITLELabel"><b><font size="4">${titleLabel}</font></b></span>
  <span id="frmParams_RESULTS_MODELabel"><font size="3"><strong><i>${statusLabel}</i></strong><br>Updated 11/13/26 01:39 PM</font></span>
  <table id="GridView1">
    <tr><td>
      <span id="GridView1_ctl02_lblOffice"><b>REGISTRATION &amp; TURNOUT</b></span><br />
      <span>1,528,706 Registered Voters</span>
      <table>
        <tr><th>Voting Method</th><th>Total</th><th>%/Reg</th></tr>
        <tr><td>EARLY VOTE TURNOUT</td><td>220,021</td><td>14.39%</td></tr>
        <tr><td>MAIL TURNOUT</td><td>378,743</td><td>24.78%</td></tr>
        <tr><td>Total</td><td>749,358</td><td>49.02%</td></tr>
      </table>
    </td></tr>
  </table>
  <table id="GridView3">
    <tr><td>
      <span id="GridView3_ctl02_lblOffice"><b>COUNTY COMMISSION DISTRICT E</b></span>
      <span id="GridView3_ctl02_lblContestMsg">VOTE FOR 1</span>
      <table id="GridView3_ctl02_GridView4">
        <tr><th>Candidate</th><th>Graph</th><th>Votes</th><th>%/Total</th></tr>
        <tr><td>DEM - ALPHA, JORDAN</td><td></td><td>48,210</td><td>54.12%</td></tr>
        <tr><td>REP - BETA, MORGAN</td><td></td><td>40,870</td><td>45.88%</td></tr>
        <tr><td>NONE OF THESE CANDIDATES</td><td></td><td>1,200</td><td>1.33%</td></tr>
        <tr><td>Total</td><td></td><td>90,280</td><td>100.00%</td></tr>
      </table>
    </td></tr>
    <tr><td>
      <span id="GridView3_ctl03_lblOffice"><b>TRUSTEE CLARK COUNTY SCHOOL DISTRICT D</b></span>
      <span id="GridView3_ctl03_lblContestMsg">VOTE FOR 1</span>
      <table id="GridView3_ctl03_GridView4">
        <tr><th>Candidate</th><th>Graph</th><th>Votes</th><th>%/Total</th></tr>
        <tr><td>NP - GAMMA, CASEY</td><td></td><td>39,105</td><td>61.40%</td></tr>
        <tr><td>NP - DELTA, RILEY</td><td></td><td>24,580</td><td>38.60%</td></tr>
        <tr><td>Total</td><td></td><td>63,685</td><td>100.00%</td></tr>
      </table>
    </td></tr>
    <tr><td>
      <span id="GridView3_ctl04_lblOffice"><b>CITY OF BOULDER CITY COUNCIL MEMBER AT LARGE</b></span>
      <span id="GridView3_ctl04_lblContestMsg">VOTE FOR 2</span>
      <table id="GridView3_ctl04_GridView4">
        <tr><th>Candidate</th><th>Graph</th><th>Votes</th><th>%/Total</th></tr>
        <tr><td>NP - EPSILON, AVERY</td><td></td><td>4,210</td><td>34.50%</td></tr>
        <tr><td>NP - ZETA, QUINN</td><td></td><td>3,890</td><td>31.88%</td></tr>
        <tr><td>NPP - ETA, TAYLOR</td><td></td><td>2,450</td><td>20.08%</td></tr>
        <tr><td>Total</td><td></td><td>10,550</td><td>100.00%</td></tr>
      </table>
    </td></tr>
    <tr><td>
      <span id="GridView3_ctl05_lblOffice"><b>STATE QUESTION NUM 6</b></span>
      <span id="GridView3_ctl05_lblContestMsg">VOTE FOR 1</span>
      <table id="GridView3_ctl05_GridView4">
        <tr><th>Response</th><th>Graph</th><th>Votes</th><th>%/Total</th></tr>
        <tr><td>YES</td><td></td><td>402,110</td><td>58.10%</td></tr>
        <tr><td>NO</td><td></td><td>289,980</td><td>41.90%</td></tr>
        <tr><td>Total</td><td></td><td>692,090</td><td>100.00%</td></tr>
      </table>
    </td></tr>
    <tr><td>
      <span id="GridView3_ctl06_lblOffice"><b>CITY OF BOULDER CITY QUESTION NUM 1</b></span>
      <span id="GridView3_ctl06_lblContestMsg">VOTE FOR 1</span>
      <table id="GridView3_ctl06_GridView4">
        <tr><th>Response</th><th>Graph</th><th>Votes</th><th>%/Total</th></tr>
        <tr><td>YES</td><td></td><td>3,884</td><td>53.05%</td></tr>
        <tr><td>NO</td><td></td><td>3,438</td><td>46.95%</td></tr>
        <tr><td>Total</td><td></td><td>7,322</td><td>100.00%</td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

    expect(parseClarkNvElectionDate(webFormsHtml('Official Results'))).toBe('2026-11-03');
    expect(
      parseClarkNvElectionDate(webFormsHtml('Official Results', '2026 Primary Election')),
    ).toBe('2026-06-09');

    const parsed = parseClarkNvHtml(webFormsHtml('Official Results'));
    expect(parsed.electionDate).toBe('2026-11-03');
    expect(parsed.electionLabel).toBe('2026 General Election');
    expect(parsed.official).toBe(true);
    expect(parsed.registeredVoters).toBe(1528706);
    expect(parsed.ballotsCast).toBe(749358);
    expect(parsed.tallies).toHaveLength(3);

    expect(parsed.tallies.find((t) => t.contestName === 'COUNTY COMMISSION DISTRICT E')).toEqual({
      contestName: 'COUNTY COMMISSION DISTRICT E',
      jurisdictionText: 'Clark County',
      districtText: null,
      partyText: null,
      electionLabel: '2026 General Election',
      magnitude: 1,
      candidates: [
        { name: 'ALPHA, JORDAN', partyText: 'DEM', votes: 48210, writeIn: false },
        { name: 'BETA, MORGAN', partyText: 'REP', votes: 40870, writeIn: false },
      ],
      writeInTotal: 0,
    });
    expect(
      parsed.tallies.find((t) => t.contestName === 'TRUSTEE CLARK COUNTY SCHOOL DISTRICT D'),
    ).toMatchObject({
      magnitude: 1,
      candidates: [
        { name: 'DELTA, RILEY', partyText: null, votes: 24580, writeIn: false },
        { name: 'GAMMA, CASEY', partyText: null, votes: 39105, writeIn: false },
      ],
    });
    expect(
      parsed.tallies.find((t) => t.contestName === 'CITY OF BOULDER CITY COUNCIL MEMBER AT LARGE'),
    ).toMatchObject({
      magnitude: 2,
      candidates: [
        { name: 'EPSILON, AVERY', partyText: null, votes: 4210, writeIn: false },
        { name: 'ETA, TAYLOR', partyText: 'NPP', votes: 2450, writeIn: false },
        { name: 'ZETA, QUINN', partyText: null, votes: 3890, writeIn: false },
      ],
    });

    const unofficial = parseClarkNvHtml(webFormsHtml('Unofficial Results'));
    expect(unofficial.official).toBe(false);

    const { ctx } = scriptedRun((url) =>
      url === CLARK_NV_RESULTS_URL
        ? { kind: 'body', contentType: 'text/html', body: webFormsHtml('Official Results') }
        : undefined,
    );
    await expect(nvClarkCountyResults.listDates(ctx)).resolves.toEqual(['2026-11-03']);
    const stored = await nvClarkCountyResults.fetchDate(ctx, '2026-11-03', null);
    expect(stored?.date).toBe('2026-11-03');
    const raw = await ctx.bucket.getBytes(stored?.objectKey ?? '');
    if (stored === null || raw === null) throw new Error('expected stored WebForms export');
    expect(await nvClarkCountyResults.certifiedStored?.(stored, raw)).toBe(true);
    expect((await nvClarkCountyResults.parse(raw, '2026-11-03')).length).toBe(3);
  });
});

import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  FL_ENR_PRIMARY_2024_PAGES,
  flEnrPartyPeriod,
  parseFlEnrCountyPage,
  readFlEnrPartyRosters,
  selectFlEnrWinners,
  type FlEnrCountyPage,
} from './fl-enr-party-rosters.ts';
import { cleanRows, rowCarriesContact } from './types.ts';

const SARASOTA: FlEnrCountyPage = {
  code: 'SAR',
  county: 'Sarasota County',
  url: 'https://enr.electionsfl.org/SAR/3659/Summary/',
  expectedLayout: 'first',
};

const FRANKLIN: FlEnrCountyPage = {
  code: 'FRA',
  county: 'Franklin County',
  url: 'https://enr.electionsfl.org/FRA/3661/Summary/',
  expectedLayout: 'second',
};

const ALACHUA: FlEnrCountyPage = {
  code: 'ALA',
  county: 'Alachua County',
  url: 'https://enr.electionsfl.org/ALA/3617/Summary/',
  expectedLayout: 'second',
};

const LAYOUT_1_HTML = `<!doctype html><html><body>
<div class="Race row">
  <label><label>State Committeeman - Republican</label></label>
  <div>Vote For 1</div>
  <table>
    <tr><td class="ChoiceColumn">Jack Brill (REP)<div class="pct">62%</div></td><td class="TotalVotes">18,450</td></tr>
    <tr><td class="ChoiceColumn">Victor Runner (REP)<div class="pct">38%</div></td><td class="TotalVotes">11,200</td></tr>
    <tr><td class="ChoiceColumn">Write-In<div class="pct">0%</div></td><td class="TotalVotes">12</td></tr>
  </table>
</div>
<div class="Race row">
  <label><label>Republican Precinct Committeeman Precinct 101</label></label>
  <div>Vote For 2</div>
  <table>
    <tr><td class="ChoiceColumn">Alice Morgan (REP)<div class="pct">40%</div></td><td class="TotalVotes">410</td></tr>
    <tr><td class="ChoiceColumn">Brian Foster (REP)<div class="pct">30%</div></td><td class="TotalVotes">300</td></tr>
    <tr><td class="ChoiceColumn">Carl Tie (REP)<div class="pct">30%</div></td><td class="TotalVotes">300</td></tr>
  </table>
</div>
<div class="Race row">
  <label><label>Democratic Precinct Committeewoman Precinct 202</label></label>
  <div>Vote For 1</div>
  <table>
    <tr><td class="ChoiceColumn">Zero Votes Person (DEM)<div class="pct">0%</div></td><td class="TotalVotes">0</td></tr>
  </table>
</div>
</body></html>`;

const LAYOUT_2_FRANKLIN_HTML = `<!doctype html><html><body>
<div class="Race row">
  <label>Republican State Committeewoman</label>
  <table class="RaceStatsTable"></table>
  <div class="row ResultsRow">
    <div class="ChoiceColumn col-xs-6">Martha Vance (REP)</div>
    <div class="ResultsColumn col-xs-3"> 1,204 </div>
    <div class="ResultsColumn col-xs-3"> 64.2% </div>
  </div>
  <div class="row ResultsRow">
    <div class="ChoiceColumn col-xs-6">Susan Hale (REP)</div>
    <div class="ResultsColumn col-xs-3"> 671 </div>
    <div class="ResultsColumn col-xs-3"> 35.8% </div>
  </div>
  <div class="TotalColumn">1,875</div>
</div>
<div class="Race row">
  <label>County Commission District 1</label>
</div>
</body></html>`;

const LAYOUT_2_ALACHUA_PRECINCT_HTML = `<!doctype html><html><body>
<div class="Race row">
  <label>Republican Precinct Committeeman Precinct 12</label>
  <table class="RaceStatsTable"></table>
  <div class="row ResultsRow">
    <div class="ChoiceColumn col-xs-6">Daniel Price (REP)</div>
    <div class="ResultsColumn col-xs-3"> 412 </div>
  </div>
  <div class="row ResultsRow">
    <div class="ChoiceColumn col-xs-6">Edward Cole (REP)</div>
    <div class="ResultsColumn col-xs-3"> 380 </div>
  </div>
  <div class="TotalColumn">792</div>
</div>
</body></html>`;

describe('Florida County ENR party committee roster reader', () => {
  it('lists all 25 verified counties including Volusia, Palm Beach, Alachua, and Franklin and enforces four-year terms', () => {
    expect(FL_ENR_PRIMARY_2024_PAGES).toHaveLength(25);
    const codes = new Set(FL_ENR_PRIMARY_2024_PAGES.map((p) => p.code));
    expect(codes.size).toBe(25);
    expect(codes.has('VOL')).toBe(true);
    expect(codes.has('SAR')).toBe(true);
    expect(codes.has('ALA')).toBe(true);
    expect(codes.has('FRA')).toBe(true);
    expect(codes.has('PAL')).toBe(true);

    // Terms run four years under F.S. 103.091 through August 2028 (not two years).
    expect(flEnrPartyPeriod('2026-12-24')).toBe(true);
    expect(flEnrPartyPeriod('2028-08-31')).toBe(true);
    expect(flEnrPartyPeriod('2028-09-01')).toBe(false);
  });

  it('parses layout 1 contests, leaves ties at cutoff empty, and skips zero-vote and write-in rows', () => {
    const parsed = parseFlEnrCountyPage(LAYOUT_1_HTML, SARASOTA, '2026-12-24');
    expect(parsed.kind).toBe('ok');
    if (parsed.kind !== 'ok') return;

    // State Committeeman: Jack Brill wins.
    // Precinct 101 (Vote For 2): Alice Morgan (410) wins; Brian Foster (300) and Carl Tie (300) tie at cutoff -> both excluded.
    // Precinct 202: 0 votes -> held, not seated.
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.heldContests).toBe(1);
    expect(
      parsed.rows.map((r) => [
        r.officeTitle,
        r.seat,
        r.holder?.full,
        r.party,
        r.termEnd,
        r.termYears,
      ]),
    ).toEqual([
      ['Precinct Committeeman', 'Precinct 101', 'Alice Morgan', 'Republican', '2028-08-31', 4],
      ['State Committeeman', 'State Committeeman', 'Jack Brill', 'Republican', '2028-08-31', 4],
    ]);

    expect(
      selectFlEnrWinners(2, [
        { name: 'A', party: 'REP', votes: 10 },
        { name: 'B', party: 'REP', votes: 10 },
        { name: 'C', party: 'REP', votes: 10 },
      ]),
    ).toEqual([]);
  });

  it('parses layout 2 (ResultsRow) for state seats while holding layout 2 precinct contests without Vote For N', () => {
    const fra = parseFlEnrCountyPage(LAYOUT_2_FRANKLIN_HTML, FRANKLIN, '2026-12-24');
    expect(fra.kind).toBe('ok');
    if (fra.kind === 'ok') {
      expect(fra.contests[0]?.layout).toBe('second');
      expect(fra.rows).toHaveLength(1);
      expect(fra.rows[0]?.holder?.full).toBe('Martha Vance');
      expect(fra.rows[0]?.party).toBe('Republican');
    }

    const ala = parseFlEnrCountyPage(LAYOUT_2_ALACHUA_PRECINCT_HTML, ALACHUA, '2026-12-24');
    expect(ala.kind).toBe('ok');
    if (ala.kind === 'ok') {
      expect(ala.contests[0]?.layout).toBe('second');
      expect(ala.contests[0]?.seats).toBeNull();
      expect(ala.rows).toHaveLength(0);
      expect(ala.heldContests).toBe(1);
    }
  });

  it('fails the county explicitly when a committee title yields zero candidates', () => {
    const brokenHtml = `<html><body><div class="Race row"><label>Republican Precinct Committee 5</label><div>Empty shell</div></div></body></html>`;
    const res = parseFlEnrCountyPage(brokenHtml, SARASOTA, '2026-12-24');
    expect(res.kind).toBe('format');
    if (res.kind === 'format') {
      expect(res.reason).toContain('committee_title_without_candidates');
    }
  });

  it('refuses candidate entries carrying personal contact data (email, phone, or street address)', () => {
    const piiHtml = `<html><body>
<div class="Race row">
  <label><label>State Committeeman - Democratic</label></label>
  <div>Vote For 2</div>
  <table>
    <tr><td class="ChoiceColumn">leak@example.com (DEM)<div class="pct">50%</div></td><td class="TotalVotes">500</td></tr>
    <tr><td class="ChoiceColumn">Karen Safe (DEM)<div class="pct">50%</div></td><td class="TotalVotes">450</td></tr>
  </table>
</div>
<div class="Race row">
  <label><label>Precinct Committeewoman Precinct 9 (941) 555-0122</label></label>
  <div>Vote For 1</div>
  <table>
    <tr><td class="ChoiceColumn">Paula Blocked (DEM)<div class="pct">100%</div></td><td class="TotalVotes">200</td></tr>
  </table>
</div>
</body></html>`;
    const parsed = parseFlEnrCountyPage(piiHtml, SARASOTA, '2026-12-24');
    expect(parsed.kind).toBe('ok');
    if (parsed.kind !== 'ok') return;

    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]?.holder?.full).toBe('Karen Safe');
    expect(JSON.stringify(parsed.rows)).not.toMatch(/example\.com|555-0122/iu);
    expect(cleanRows(parsed.rows).droppedContact).toBe(0);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('preserves last-good county rows when a county fails and returns per-county SHA-256 hashes', async () => {
    const bucket = createMemoryBucket();
    const ctx1 = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {
        [SARASOTA.url]: { body: LAYOUT_1_HTML, contentType: 'text/html' },
        [FRANKLIN.url]: { body: LAYOUT_2_FRANKLIN_HTML, contentType: 'text/html' },
      }),
      now: new Date('2026-12-24T12:00:00Z'),
    });

    const first = await readFlEnrPartyRosters(ctx1, { pages: [SARASOTA, FRANKLIN] });
    expect(first.kind).toBe('ok');
    if (first.kind !== 'ok') return;
    expect(first.rows).toHaveLength(3);
    expect(first.hashesByCounty?.['SAR']).toMatch(/^[0-9a-f]{64}$/u);
    expect(first.hashesByCounty?.['FRA']).toMatch(/^[0-9a-f]{64}$/u);

    // Second run: Franklin returns 503 -> last-good Franklin row is preserved!
    const prevFraRows = first.rows.filter((r) => r.unit.county === 'Franklin County');
    const ctx2 = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {
        [SARASOTA.url]: { body: LAYOUT_1_HTML, contentType: 'text/html' },
        [FRANKLIN.url]: { kind: 'error', status: 503, reason: 'http_status' },
      }),
      now: new Date('2026-12-24T12:00:00Z'),
    });
    const second = await readFlEnrPartyRosters(ctx2, {
      pages: [SARASOTA, FRANKLIN],
      previousRowsByCounty: { FRA: prevFraRows },
    });
    expect(second.kind).toBe('ok');
    if (second.kind !== 'ok') return;
    expect(second.rows).toHaveLength(3);
    expect(second.preservedCounties).toEqual(['FRA']);
    expect(second.failed).toEqual([FRANKLIN.url]);
  });
});

import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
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

    // Terms run four years under F.S. 103.091(4) from December 1, 2024 through November 30, 2028.
    expect(flEnrPartyPeriod('2024-11-30')).toBe(false);
    expect(flEnrPartyPeriod('2024-12-01')).toBe(true);
    expect(flEnrPartyPeriod('2026-12-27')).toBe(true);
    expect(flEnrPartyPeriod('2028-11-30')).toBe(true);
    expect(flEnrPartyPeriod('2028-12-01')).toBe(false);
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
        r.termStart,
        r.termEnd,
        r.termYears,
      ]),
    ).toEqual([
      [
        'Precinct Committeeman',
        'Precinct 101',
        'Alice Morgan',
        'republican',
        '2024-12-01',
        '2028-11-30',
        4,
      ],
      [
        'State Committeeman',
        'State Committeeman',
        'Jack Brill',
        'republican',
        '2024-12-01',
        '2028-11-30',
        4,
      ],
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
      expect(fra.rows[0]?.party).toBe('republican');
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

  it('parses real official August 2024 Florida ENR summary fixtures across both layouts with zero null seats and zero contact data', async () => {
    const fixtureDir = join(import.meta.dirname, '__fixtures__', 'fl-enr-party-rosters');
    const pageFor = (code: string): FlEnrCountyPage => {
      const found = FL_ENR_PRIMARY_2024_PAGES.find((p) => p.code === code);
      if (!found) throw new Error(`Missing county ${code}`);
      return found;
    };

    const bro = await readSavedSample(join(fixtureDir, 'bro-3669-summary.html'));
    const broOut = parseFlEnrCountyPage(
      Buffer.from(bro.bytes).toString('utf8'),
      pageFor('BRO'),
      '2026-12-27',
    );
    expect(broOut.kind).toBe('ok');
    if (broOut.kind === 'ok') {
      expect(broOut.rows).toHaveLength(3);
      expect(broOut.rows.map((r) => [r.officeTitle, r.seat, r.party])).toEqual([
        ['Precinct Committeeman', 'Precinct X018', 'republican'],
        ['Precinct Committeeman', 'Precinct X018', 'republican'],
        ['State Committeewoman', 'State Committeewoman', 'republican'],
      ]);
      expect(
        broOut.rows.every((r) => r.termStart === '2024-12-01' && r.termEnd === '2028-11-30'),
      ).toBe(true);
      expect(broOut.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    }

    const vol = await readSavedSample(join(fixtureDir, 'vol-3609-summary.html'));
    const volOut = parseFlEnrCountyPage(
      Buffer.from(vol.bytes).toString('utf8'),
      pageFor('VOL'),
      '2026-12-27',
    );
    expect(volOut.kind).toBe('ok');
    if (volOut.kind === 'ok') {
      expect(volOut.rows.length).toBeGreaterThanOrEqual(8);
      expect(volOut.rows.every((r) => r.seat !== null)).toBe(true);
      expect(volOut.rows.some((r) => r.seat === 'Precinct 212' && r.party === 'democratic')).toBe(
        true,
      );
      expect(volOut.rows.some((r) => r.seat === 'Precinct 305' && r.party === 'republican')).toBe(
        true,
      );
      expect(volOut.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    }

    const stl = await readSavedSample(join(fixtureDir, 'stl-3653-summary.html'));
    const stlOut = parseFlEnrCountyPage(
      Buffer.from(stl.bytes).toString('utf8'),
      pageFor('STL'),
      '2026-12-27',
    );
    expect(stlOut.kind).toBe('ok');
    if (stlOut.kind === 'ok') {
      expect(stlOut.rows.length).toBeGreaterThanOrEqual(4);
      expect(stlOut.rows.every((r) => r.seat !== null)).toBe(true);
      expect(stlOut.rows.some((r) => r.seat === 'Precinct 36')).toBe(true);
      expect(stlOut.rows.some((r) => r.seat === 'Precinct 38')).toBe(true);
      expect(stlOut.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    }

    const fra = await readSavedSample(join(fixtureDir, 'fra-3661-summary.html'));
    const fraOut = parseFlEnrCountyPage(
      Buffer.from(fra.bytes).toString('utf8'),
      pageFor('FRA'),
      '2026-12-27',
    );
    expect(fraOut.kind).toBe('ok');
    if (fraOut.kind === 'ok') {
      expect(fraOut.contests[0]?.layout).toBe('second');
      expect(fraOut.rows).toHaveLength(1);
      expect(fraOut.rows[0]?.officeTitle).toBe('State Committeeman');
      expect(fraOut.rows[0]?.party).toBe('republican');
    }

    const ala = await readSavedSample(join(fixtureDir, 'ala-3617-summary.html'));
    const alaOut = parseFlEnrCountyPage(
      Buffer.from(ala.bytes).toString('utf8'),
      pageFor('ALA'),
      '2026-12-27',
    );
    expect(alaOut.kind).toBe('ok');
    if (alaOut.kind === 'ok') {
      expect(alaOut.contests).toHaveLength(2);
      expect(alaOut.contests.every((c) => c.layout === 'second' && c.seats === null)).toBe(true);
      expect(alaOut.rows).toHaveLength(0);
      expect(alaOut.heldContests).toBe(2);
    }
  });
});

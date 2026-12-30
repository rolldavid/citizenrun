import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  WA_COUNTY_OFFICES_PAGE,
  WA_MRSC_PROFILES,
  parseCountyOffices,
  parseWaBoundedCityRosterHtml,
  readWashingtonCountyOffices,
  readWashingtonMrsc,
  reconcileWaCityRosterWithSchedule,
} from './wa.ts';

const DIR = join(import.meta.dirname, '..', '__fixtures__', 'state-local-rosters', 'wa');
const NOW = new Date('2026-12-14T16:00:00.000Z');
const SOURCE = { sourceUrl: WA_COUNTY_OFFICES_PAGE, readOn: '2026-12-14' };

async function savedPage(): Promise<Uint8Array> {
  return (await readSavedSample(join(DIR, 'county-elections-offices.html'))).bytes;
}

describe('parseCountyOffices', () => {
  it('reads each county office with the link to its own page, once per office', async () => {
    const { rows, unread } = parseCountyOffices(
      Buffer.from(await savedPage()).toString('utf8'),
      SOURCE,
    );
    expect(rows.map((row) => [row.unit.name, row.officeTitle, row.officePage])).toEqual([
      [
        'Adams',
        'Elections Office',
        'https://wa-adamscounty.civicplus.com/162/Elections-Elecciones',
      ],
      [
        'Adams',
        "Auditor's Office",
        'https://wa-adamscounty.civicplus.com/162/Elections-Elecciones',
      ],
      ['Asotin', null, 'https://www.co.asotin.wa.us/183/Elections'],
      // An http link is kept as https.
      ['King', null, 'https://www.kingcounty.gov/elections'],
      ['Kitsap', null, 'https://www.kitsap.gov/elections'],
    ]);
    expect(unread).toEqual([]);
    expect(rows[0]).toMatchObject({
      directory: 'wa-sos-county-elections-offices',
      unit: { state: 'WA', name: 'Adams', kind: 'county', county: null },
      holder: null,
      quote: 'Adams Elections Office Location Website',
      sourceUrl: WA_COUNTY_OFFICES_PAGE,
    });
  });

  it('never lets a street address, post office box, phone or email into a row', async () => {
    const html = Buffer.from(await savedPage()).toString('utf8');
    expect(html).toMatch(/106 W Main Ave/u);
    expect(html).toMatch(/office@example\.test/u);
    const { rows } = parseCountyOffices(html, SOURCE);
    const text = JSON.stringify(rows);
    expect(text).not.toMatch(/Main Ave|PO Box|555|example\.test|Grady Way|M-F/u);
  });

  it('reads nothing from a page with no offices table', () => {
    expect(parseCountyOffices('<p>Page not found</p>', SOURCE)).toEqual({ rows: [], unread: [] });
  });
});

describe('readWashingtonCountyOffices', () => {
  it('reads the page through the fetcher', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [WA_COUNTY_OFFICES_PAGE]: {
        body: await savedPage(),
        contentType: 'text/html; charset=UTF-8',
      },
    });
    const read = await readWashingtonCountyOffices(fixtureContext({ bucket, fetcher, now: NOW }));
    expect(fetcher.requests.map((req) => [req.url, req.class, req.state])).toEqual([
      [WA_COUNTY_OFFICES_PAGE, 'adapter', 'WA'],
    ]);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts).toEqual({
      documents: 1,
      rows: 5,
      holders: 0,
      droppedContact: 0,
      unread: 0,
    });
  });

  it('reports a challenge as refused and an empty page as not found', async () => {
    const bucket = createMemoryBucket();
    const ctx = (answer: Parameters<typeof fakeFetcher>[1]) =>
      fixtureContext({ bucket, fetcher: fakeFetcher(bucket, answer), now: NOW });
    expect(
      await readWashingtonCountyOffices(
        ctx({ [WA_COUNTY_OFFICES_PAGE]: { kind: 'challenge', status: 503 } }),
      ),
    ).toMatchObject({ kind: 'refused', status: 503 });
    expect(
      await readWashingtonCountyOffices(
        ctx({ [WA_COUNTY_OFFICES_PAGE]: { body: '<p>Moved.</p>', contentType: 'text/html' } }),
      ),
    ).toMatchObject({ kind: 'not_found' });
  });
});

describe('readWashingtonMrsc', () => {
  it('requests nothing, because the terms forbid use without permission', () => {
    expect(WA_MRSC_PROFILES.terms.decision).toBe('refuse');
    expect(readWashingtonMrsc()).toEqual({
      kind: 'terms_refused',
      directory: 'wa-mrsc-city-profiles',
      sentence: WA_MRSC_PROFILES.terms.sentence,
    });
  });
});

describe('Washington bounded city rosters and schedule conflict reconciliation', () => {
  it('parses bounded city tables enforcing Okanogan 7+1 capacity, deduplicating Mayor Pro Tem, holding within-page conflicts, and flagging empty 200 pages', () => {
    const okanoganHtml = `
      <table><tbody>
        <tr><td>Mayor</td><td>Alex Mayor</td><td>2027</td></tr>
        <tr><td>Position 1 - Mayor Pro Tem</td><td>Jordan One</td><td>2027-11-25</td></tr>
        <tr><td>Position 2</td><td>Casey Two</td><td>2029</td></tr>
        <tr><td>Position 3</td><td>Morgan Three</td><td>2029</td></tr>
        <tr><td>Position 4</td><td>Taylor Four</td><td>2027</td></tr>
        <tr><td>Position 5</td><td>Riley Five</td><td>2027</td></tr>
        <tr><td>Position 6</td><td>Avery Six</td><td>2029</td></tr>
        <tr><td>Position 7</td><td>Quinn Seven</td><td>2027-11-25</td></tr>
        <tr><td>City Clerk-Treasurer</td><td>Pat Staff</td><td>Staff</td></tr>
        <tr><td>Student Council Representative</td><td>Sam Youth</td><td>2027</td></tr>
      </tbody></table>
    `;
    const parsed = parseWaBoundedCityRosterHtml(okanoganHtml, {
      unitName: 'Okanogan',
      unitKind: 'city',
      county: 'Okanogan',
      sourceUrl: 'https://www.okanogancity.com/departments/city_council/index.php',
      readOn: '2026-12-30',
      expectedCouncilSeats: 7,
      asOf: null,
    });
    expect(parsed.structureFailure).toBe(false);
    expect(parsed.conflicts).toEqual([]);
    expect(parsed.rows).toHaveLength(8);
    expect(parsed.rows.filter((r) => r.officeTitle === 'Councilmember')).toHaveLength(7);
    expect(parsed.rows.find((r) => r.seat === 'Position 1')?.role).toBe('Mayor Pro Tem');
    expect(parsed.rows.find((r) => r.seat === 'Position 7')?.termEnd).toBe('2027-11-25');

    // Winthrop within-page conflict: two distinct names claiming Position 1 -> BOTH held!
    const winthropHtml = `
      <table><tbody>
        <tr><td>Position 1</td><td>Alex First</td></tr>
        <tr><td>Position 1</td><td>Jordan Second</td></tr>
        <tr><td>Position 2</td><td>Casey Valid</td></tr>
      </tbody></table>
    `;
    const winthrop = parseWaBoundedCityRosterHtml(winthropHtml, {
      unitName: 'Winthrop',
      unitKind: 'town',
      county: 'Okanogan',
      sourceUrl: 'https://townofwinthrop.com/towncouncil.html',
      readOn: '2026-12-30',
    });
    expect(winthrop.conflicts).toEqual([
      {
        seat: 'Position 1',
        names: ['Alex First', 'Jordan Second'],
        reason: 'within_page_conflict',
      },
    ]);
    expect(winthrop.rows.map((r) => r.seat)).toEqual(['Position 2']);

    // 200 HTML page with navigation only is a structure failure, never an empty board.
    const navOnly = parseWaBoundedCityRosterHtml('<html><body><nav>Home</nav></body></html>', {
      unitName: 'Coulee City',
      unitKind: 'town',
      county: 'Grant',
      sourceUrl: 'https://example.gov/council',
      readOn: '2026-12-30',
    });
    expect(navOnly.structureFailure).toBe(true);
    expect(navOnly.rows).toEqual([]);
  });

  it('reconciles Palouse blanks/vacancy, Winthrop page conflicts, and Bingen agenda oaths against VoteWA schedule', () => {
    const outcomes = reconcileWaCityRosterWithSchedule([
      { seat: 'Palouse Seat 3', scheduleIncumbent: null, cityRosterName: 'Alex Three' },
      {
        seat: 'Palouse Seat 2',
        scheduleIncumbent: 'Jordan Old',
        cityRosterName: null,
        cityRosterVacant: true,
      },
      {
        seat: 'Winthrop Position 1',
        scheduleIncumbent: null,
        cityRosterName: null,
        pageConflict: true,
      },
      {
        seat: 'Bingen Position 3',
        scheduleIncumbent: null,
        cityRosterName: null,
        cityRosterVacant: true,
        agendaScheduledOathOnly: true,
      },
      {
        seat: 'Chewelah Position 1',
        scheduleIncumbent: 'Casey Old',
        cityRosterName: 'Morgan New',
      },
    ]);

    expect(outcomes.map((o) => [o.seat, o.decision, o.triggerImmediateMinutesCheck])).toEqual([
      ['Palouse Seat 3', 'city_fills_schedule_blank', true],
      ['Palouse Seat 2', 'city_vacancy_conflicts_with_schedule', true],
      ['Winthrop Position 1', 'page_conflict_held', true],
      ['Bingen Position 3', 'agenda_oath_held_until_minutes', true],
      ['Chewelah Position 1', 'name_conflict_needs_auditor_check', true],
    ]);
  });
});

import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { ChangeEvent } from '../crawl/change-events.ts';
import { loadSeasonFilings } from '../lib/data-files.ts';
import type { SeasonFilingEntry } from '../lib/data-files.ts';
import { filingsRunContext } from '../testing/filings.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { upsertOfficeWatch } from '../stages/derive/office-watch.ts';
import { buildOfficeCoverage } from './office-coverage.ts';
import type { OfficeCoverageRecord } from './office-coverage.ts';
import {
  evaluateSeasonWatchSchedule,
  fanOutOrderedWatchedChanges,
  findAuthorityScopedCalendarGaps,
  runSeasonWatchChecks,
  seasonWatchReceiptKey,
  SeasonWatchRunReceiptSchema,
} from './season-watch.ts';
import type { AuthorityCalendarContest, AuthoritySeasonExpectation } from './season-watch.ts';

function sha(label: string): string {
  return createHash('sha256').update(label, 'utf8').digest('hex');
}

function makeCountyCoverageRecords(sharedUrl: string): readonly OfficeCoverageRecord[] {
  const watches = upsertOfficeWatch({
    now: '2027-01-05T23:00:00.000Z',
    today: '2027-01-05',
    offices: [
      {
        slug: 'ca-fixture-supervisor-1',
        state: 'CA',
        jurisdiction_key: 'county:06001',
        office_type_id: 'county-commissioner',
        district_key: 'tiger:sldl:06001',
        seats: 1,
      },
      {
        slug: 'ca-fixture-assessor',
        state: 'CA',
        jurisdiction_key: 'county:06001',
        office_type_id: 'county-assessor',
        district_key: 'tiger:county:06001',
        seats: 1,
      },
    ],
  }).records;

  return buildOfficeCoverage({
    now: '2027-01-05T23:00:00.000Z',
    localDay: '2027-01-05',
    watchRecords: watches,
    contests: [
      {
        source_key: 'el:ca-fixture-supervisor-1-2027-06-08',
        office_lookup: 'ca-fixture-supervisor-1',
        election_date: '2027-06-08',
        kind: 'special',
        seats_up: 1,
        vote_limit: 1,
      },
      {
        source_key: 'el:ca-fixture-assessor-2027-06-08',
        office_lookup: 'ca-fixture-assessor',
        election_date: '2027-06-08',
        kind: 'special',
        seats_up: 1,
        vote_limit: 1,
      },
    ],
    tracks: [
      {
        source_key: 'tr:ca-fixture-supervisor-1-special',
        election_key: 'el:ca-fixture-supervisor-1-2027-06-08',
        track: 'nonpartisan',
        opens_on: '2027-01-05',
        closes_on: '2027-02-15',
        source_url: sharedUrl,
      },
      {
        source_key: 'tr:ca-fixture-assessor-special',
        election_key: 'el:ca-fixture-assessor-2027-06-08',
        track: 'nonpartisan',
        opens_on: '2027-01-05',
        closes_on: '2027-02-15',
        source_url: sharedUrl,
      },
    ],
  }).records;
}

describe('executable season watch exceptions', () => {
  it('triggers scheduled isSeasonWatchDue follow-ups both inside grace (KY Jan 11) and 12 days after close outside ordinary 7-day grace', async () => {
    const entries = await loadSeasonFilings();
    const ky = entries.find((entry) => entry.id === 'ky-2027-05-18-statewide-party');
    expect(ky).toBeDefined();
    if (ky === undefined) return;

    // Committed KY Jan 11 follow-up fires through the scheduled caller.
    const bucket = createMemoryBucket();
    const jan11Ctx = filingsRunContext({
      bucket,
      now: new Date('2027-01-11T15:00:00.000Z'),
    });
    const jan11Receipt = await runSeasonWatchChecks(jan11Ctx);
    const kyJan11 = jan11Receipt.dispatches.find(
      (d) => d.entry_id === 'ky-2027-05-18-statewide-party',
    );
    expect(kyJan11?.due_kind).toBe('follow_up_exception');
    expect(kyJan11?.outside_ordinary_grace).toBe(false);
    expect(kyJan11?.readers).toEqual(['ky-sos', 'ky-sos-statewide']);

    // Durable receipt persisted.
    const stored = await bucket.getJson(
      seasonWatchReceiptKey('2027-01-11'),
      SeasonWatchRunReceiptSchema,
    );
    expect(stored?.dispatches).toHaveLength(jan11Receipt.dispatches.length);

    // Follow-up 12 days after close (Jan 8 + 12 days = Jan 20, strictly outside the 7-day grace
    // ending Jan 15) MUST still fire via `isSeasonWatchDue`!
    const kyWithLateFollowUp: SeasonFilingEntry = {
      ...ky,
      follow_up_dates: ['2027-01-11', '2027-01-20'],
    };
    const jan20Dispatches = evaluateSeasonWatchSchedule({
      entries: [kyWithLateFollowUp],
      now: new Date('2027-01-20T15:00:00.000Z'),
      zoneOf: () => 'America/New_York',
    });
    expect(jan20Dispatches).toHaveLength(1);
    expect(jan20Dispatches[0]?.due_kind).toBe('follow_up_exception');
    expect(jan20Dispatches[0]?.outside_ordinary_grace).toBe(true);
    expect(jan20Dispatches[0]?.local_date).toBe('2027-01-20');

    // On Jan 19 (neither inside grace nor a follow-up date), nothing fires.
    const jan19Dispatches = evaluateSeasonWatchSchedule({
      entries: [kyWithLateFollowUp],
      now: new Date('2027-01-19T15:00:00.000Z'),
      zoneOf: () => 'America/New_York',
    });
    expect(jan19Dispatches).toEqual([]);
  });

  it('schedules early-January Penobscot ME (Saturday Jan 2 kept verbatim), Limington ME (Jan 4), and Natick MA (Jan 5 5:00 p.m. townwide) watches', async () => {
    const entries = await loadSeasonFilings();
    const byId = new Map(entries.map((entry) => [entry.id, entry]));

    const penobscot = byId.get('me-2027-penobscot-town');
    const limington = byId.get('me-2027-limington-town');
    const natick = byId.get('ma-2027-03-30-natick-townwide');
    expect(penobscot).toBeDefined();
    expect(limington).toBeDefined();
    expect(natick).toBeDefined();
    if (!penobscot || !limington || !natick) return;

    // Penobscot printed deadline is Saturday, Jan 2, 2027 (UTC day 6) with no closing time —
    // never automatically shifted to Monday Jan 4.
    expect(penobscot.closes_on).toBe('2027-01-02');
    expect(new Date(`${penobscot.closes_on}T12:00:00Z`).getUTCDay()).toBe(6);
    expect(penobscot.closes_time).toBeNull();
    expect(penobscot.election_date).toBeNull();

    expect(limington.closes_on).toBe('2027-01-04');
    expect(limington.closes_time).toBeNull();

    expect(natick.closes_on).toBe('2027-01-05');
    expect(natick.closes_time).toBe('17:00');
    expect(natick.election_date).toBe('2027-03-30');
    expect(natick.follow_up_dates).toEqual(['2027-01-19', '2027-01-21']);

    // Jan 2, 2027: Penobscot and Limington are on hourly_watch; Natick is in ordinary_window.
    const jan2 = evaluateSeasonWatchSchedule({
      entries: [penobscot, limington, natick],
      now: new Date('2027-01-02T15:00:00.000Z'),
      zoneOf: () => 'America/New_York',
    });
    expect(jan2.find((d) => d.entry_id === 'me-2027-penobscot-town')?.due_kind).toBe(
      'hourly_watch',
    );
    expect(jan2.find((d) => d.entry_id === 'me-2027-limington-town')?.due_kind).toBe(
      'hourly_watch',
    );
    expect(jan2.find((d) => d.entry_id === 'ma-2027-03-30-natick-townwide')?.due_kind).toBe(
      'ordinary_window',
    );

    // Jan 5, 2027 at 4:30 p.m. EST (21:30Z): Natick is on hourly_watch; Penobscot is on follow_up_exception.
    const jan5 = evaluateSeasonWatchSchedule({
      entries: [penobscot, limington, natick],
      now: new Date('2027-01-05T21:30:00.000Z'),
      zoneOf: () => 'America/New_York',
    });
    expect(jan5.find((d) => d.entry_id === 'ma-2027-03-30-natick-townwide')?.due_kind).toBe(
      'hourly_watch',
    );
    expect(jan5.find((d) => d.entry_id === 'me-2027-penobscot-town')?.due_kind).toBe(
      'follow_up_exception',
    );

    // Jan 21, 2027 (withdraw/object deadline, outside Natick's 7-day post-close grace): fires follow_up_exception!
    const jan21 = evaluateSeasonWatchSchedule({
      entries: [natick],
      now: new Date('2027-01-21T15:00:00.000Z'),
      zoneOf: () => 'America/New_York',
    });
    expect(jan21).toHaveLength(1);
    expect(jan21[0]?.due_kind).toBe('follow_up_exception');
    expect(jan21[0]?.outside_ordinary_grace).toBe(true);
  });

  it('schedules Honolulu neighborhood boards daily through Feb 19 close and fires the March 8 official-list follow-up outside ordinary grace', async () => {
    const entries = await loadSeasonFilings();
    const hi = entries.find((entry) => entry.id === 'hi-2027-honolulu-neighborhood-boards');
    expect(hi).toBeDefined();
    if (hi === undefined) return;

    expect(hi.opens_on).toBe('2026-12-18');
    expect(hi.closes_on).toBe('2027-02-19');
    expect(hi.follow_up_dates).toEqual(['2027-03-08']);
    expect(hi.office_count).toBe(33);
    expect(hi.notes).toContain('web5.hnl.info/nbe');

    // Inside open window (Jan 15, 2027): ordinary_window daily watch.
    const jan15 = evaluateSeasonWatchSchedule({
      entries: [hi],
      now: new Date('2027-01-15T20:00:00.000Z'),
      zoneOf: () => 'Pacific/Honolulu',
    });
    expect(jan15).toHaveLength(1);
    expect(jan15[0]?.due_kind).toBe('ordinary_window');

    // On March 8, 2027 (official candidate list release, outside 7-day post-close grace ending Feb 26):
    // fires follow_up_exception!
    const mar8 = evaluateSeasonWatchSchedule({
      entries: [hi],
      now: new Date('2027-03-08T20:00:00.000Z'),
      zoneOf: () => 'Pacific/Honolulu',
    });
    expect(mar8).toHaveLength(1);
    expect(mar8[0]?.due_kind).toBe('follow_up_exception');
    expect(mar8[0]?.outside_ordinary_grace).toBe(true);
    expect(mar8[0]?.local_date).toBe('2027-03-08');
  });
});

describe('authority-scoped season calendar gap detection', () => {
  it('never lets another CA jurisdiction on the same day erase a missing-place warning, and checks general, runoff, and remainder-term links separately', () => {
    const expectations: AuthoritySeasonExpectation[] = [
      {
        id: 'ca-2027-06-08-alameda-city',
        state: 'CA',
        authority: 'county:06001',
        place: 'Fixture Alameda City',
        office: 'city-council',
        electionKind: 'special',
        electionDate: '2027-06-08',
        generalDate: '2027-11-02',
        runoffDate: '2027-08-10',
        remainderTermDate: '2027-06-08',
      },
    ];

    // Another CA jurisdiction (county:06037) holding a special election on the exact same date
    // 2027-06-08 MUST NOT satisfy county:06001's expectation!
    const otherCaJurisdictionOnly: AuthorityCalendarContest[] = [
      {
        state: 'CA',
        authority: 'county:06037',
        office: 'city-council',
        electionKind: 'special',
        electionDate: '2027-06-08',
        termKind: 'remainder',
      },
    ];

    const gapsWithOtherJurisdiction = findAuthorityScopedCalendarGaps(
      expectations,
      otherCaJurisdictionOnly,
    );
    expect(gapsWithOtherJurisdiction.map((g) => g.role)).toEqual([
      'election_date',
      'remainder_term_date',
      'runoff_date',
      'general_date',
    ]);
    expect(gapsWithOtherJurisdiction.every((g) => g.authority === 'county:06001')).toBe(true);

    // Matching the exact authority, office, election kind, date, and remainder-term link closes
    // every gap cleanly.
    const fullCalendar: AuthorityCalendarContest[] = [
      ...otherCaJurisdictionOnly,
      {
        state: 'CA',
        authority: 'county:06001',
        office: 'city-council',
        electionKind: 'special',
        electionDate: '2027-06-08',
        termKind: 'remainder',
      },
      {
        state: 'CA',
        authority: 'county:06001',
        office: 'city-council',
        electionKind: 'runoff',
        electionDate: '2027-08-10',
        termKind: 'regular',
      },
      {
        state: 'CA',
        authority: 'county:06001',
        office: 'city-council',
        electionKind: 'general',
        electionDate: '2027-11-02',
        termKind: 'regular',
      },
    ];
    expect(findAuthorityScopedCalendarGaps(expectations, fullCalendar)).toEqual([]);

    // If the matching contest is regular term rather than remainder term, remainder_term_date stays open.
    const withoutRemainderLink: AuthorityCalendarContest[] = fullCalendar.map((item) =>
      item.authority === 'county:06001' && item.electionKind === 'special'
        ? { ...item, termKind: 'regular' }
        : item,
    );
    const remainderGap = findAuthorityScopedCalendarGaps(expectations, withoutRemainderLink);
    expect(remainderGap).toHaveLength(1);
    expect(remainderGap[0]?.role).toBe('remainder_term_date');
  });
});

describe('midnight-spanning ordered change feeder into fanOutWatchedPageChanges', () => {
  it('preserves addition at 23:40, correction at 23:52, and withdrawal at 00:05 on a shared county URL across all covered contests with a durable cursor', () => {
    const sharedUrl = 'https://elections.example.invalid/county/candidates.pdf';
    const baseEvent = {
      url: sharedUrl,
      host: 'elections.example.invalid',
      state: 'CA' as const,
      site_key: 'election_authority:ca-fixture-county',
      category: 'election_authority' as const,
      page_kind: 'candidate_list_page' as const,
    };

    const addition2340: ChangeEvent = {
      ...baseEvent,
      kind: 'changed',
      previous_change_sha256: sha('v0'),
      change_sha256: sha('v1-addition-2340'),
      previous_text_sha256: sha('text-v0'),
      text_sha256: sha('text-v1-addition-2340'),
      observed_at: '2027-01-05T23:40:00.000Z',
      previous_checked_at: '2027-01-05T22:40:00.000Z',
    };

    const correction2352: ChangeEvent = {
      ...baseEvent,
      kind: 'changed',
      previous_change_sha256: sha('v1-addition-2340'),
      change_sha256: sha('v2-correction-2352'),
      previous_text_sha256: sha('text-v1-addition-2340'),
      text_sha256: sha('text-v2-correction-2352'),
      observed_at: '2027-01-05T23:52:00.000Z',
      previous_checked_at: '2027-01-05T23:40:00.000Z',
    };

    const withdrawal0005: ChangeEvent = {
      ...baseEvent,
      kind: 'changed',
      previous_change_sha256: sha('v2-correction-2352'),
      change_sha256: sha('v3-withdrawal-0005'),
      previous_text_sha256: sha('text-v2-correction-2352'),
      text_sha256: sha('text-v3-withdrawal-0005'),
      observed_at: '2027-01-06T00:05:00.000Z',
      previous_checked_at: '2027-01-05T23:52:00.000Z',
    };

    const coverageRecords = makeCountyCoverageRecords(sharedUrl);

    // Step 1: Run at 23:45 UTC (sees addition at 23:40).
    const first = fanOutOrderedWatchedChanges({
      events: [addition2340],
      cursor: null,
      now: new Date('2027-01-05T23:45:00.000Z'),
      coverageRecords,
      overlapMinutes: 15,
    });
    expect(first.orderedPointers.map((p) => p.observed_at)).toEqual(['2027-01-05T23:40:00.000Z']);
    expect(first.fanOut.workItems).toHaveLength(2);

    // Step 2: Run across midnight at 00:10 UTC with all three raw events present.
    // Overlap + durable cursor MUST deduplicate 23:40 while preserving BOTH the 23:52 same-day
    // correction AND the 00:05 next-day withdrawal on the exact same shared county URL!
    const second = fanOutOrderedWatchedChanges({
      events: [withdrawal0005, addition2340, correction2352],
      cursor: first.nextCursor,
      now: new Date('2027-01-06T00:10:00.000Z'),
      coverageRecords,
      existingWork: first.fanOut.workItems,
      overlapMinutes: 15,
    });

    expect(second.skippedAlreadyProcessed).toBe(1);
    expect(second.orderedPointers.map((p) => p.observed_at)).toEqual([
      '2027-01-05T23:52:00.000Z',
      '2027-01-06T00:05:00.000Z',
    ]);
    // All 3 effective events x 2 covered contests = 6 total per-race work items!
    expect(second.fanOut.workItems).toHaveLength(6);
    expect(
      second.fanOut.workItems.filter((w) => w.slug === 'ca-fixture-supervisor-1'),
    ).toHaveLength(3);
    expect(second.fanOut.workItems.filter((w) => w.slug === 'ca-fixture-assessor')).toHaveLength(3);

    // Step 3: Replaying the same events after advancing the cursor emits ZERO new pointers or work.
    const replay = fanOutOrderedWatchedChanges({
      events: [addition2340, correction2352, withdrawal0005],
      cursor: second.nextCursor,
      now: new Date('2027-01-06T00:15:00.000Z'),
      coverageRecords,
      existingWork: second.fanOut.workItems,
      overlapMinutes: 15,
    });
    expect(replay.orderedPointers).toEqual([]);
    expect(replay.fanOut.workItems).toHaveLength(6);
  });
});

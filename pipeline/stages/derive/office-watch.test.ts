import { describe, expect, it } from 'vitest';
import type { BElection, BOffice, BOfficeholder } from '@citizenrun/shared';
import type { VacancyRow } from '../local/holders.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import {
  OFFICE_WATCH_FIELDS,
  OFFICE_WATCH_FIELD_POLICIES,
  buildOfficeWatchInputFromStageRows,
  effectiveFieldReviewDays,
  mergeWatchProof,
  normalizePublisher,
  normalizeSourceRoute,
  normalizeWatchProof,
  officeWatchKey,
  selectOrderedRoutes,
  sharesPublisherFailureRisk,
  upsertOfficeWatch,
  verifyOfficeWatchInvariants,
} from './office-watch.ts';
import type { OfficeWatchOfficeInput, SourceRouteInput } from './office-watch.ts';
import type { ElectRow } from './output.ts';

const NOW = '2026-12-27T12:00:00.000Z';
const LATER = '2026-12-28T12:00:00.000Z';
const TODAY = '2026-12-27';
const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);

function makeBaseOffice(overrides: Partial<BOffice> = {}): BOffice {
  return {
    source_key: 'ak-adak-city-city-council',
    slug: 'ak-adak-city-city-council',
    jurisdiction_key: 'census:213313',
    district_key: 'tiger:place:0200065',
    office_type_id: 'city-council',
    title: 'Adak City Council',
    placeholder: false,
    seats: 7,
    body_size: 7,
    seats_up_next: 2,
    vacant_seats_up_next: null,
    term_years: 3,
    term_limit_terms: null,
    partisan: false,
    party_selection: null,
    electorate: 300,
    pay_annual_cents: null,
    pay_kind: null,
    pay_amount_cents: null,
    pay_period: null,
    pay_change_note: null,
    pay_max_cents: null,
    pay_max_period: null,
    pay_max_annual_cents: null,
    benefits: null,
    hours_per_week: null,
    full_time: null,
    meeting_times: null,
    fits_day_job: null,
    filing_fee_cents: null,
    signatures_required: null,
    where_to_file: null,
    eligibility: null,
    field_meta: {},
    ...overrides,
  };
}

function makeBaseRef(overrides: Partial<OfficeRefRow> = {}): OfficeRefRow {
  return {
    slug: 'ak-adak-city-city-council',
    identity: 'census:213313|second-class-city-council-small-a-k|tiger:place:0200065',
    origin: 's04-expand',
    template_key: 'second-class-city-council-small-a-k',
    office_type_id: 'city-council',
    jurisdiction_key: 'census:213313',
    jurisdiction_kind: 'city',
    district_key: 'tiger:place:0200065',
    county_geoid: '02016',
    party: null,
    party_selection: null,
    partisan: false,
    schedule: 'ak_muni',
    track_set: 'ak_muni',
    stagger: [],
    stagger_group: null,
    seats: 7,
    body_size: 7,
    term_years: 3,
    pay_annual_cents: null,
    pay_range: null,
    template_seats: 7,
    population: 300,
    ...overrides,
  };
}

describe('office watch refresh records', () => {
  it('keeps refresh watches active for fully filled seats and offices without a scheduled election', () => {
    const offices: OfficeWatchOfficeInput[] = [
      {
        state: 'AK',
        jurisdiction_key: 'census:213313',
        jurisdiction_kind: 'city',
        template_key: 'second-class-city-council-small-a-k',
        office_type_id: 'city-council',
        district_key: 'tiger:place:0200065',
        slug: 'ak-adak-city-city-council',
        seats: 2,
        body_size: 2,
      },
      {
        state: 'WA',
        jurisdiction_key: 'census:5367000',
        jurisdiction_kind: 'city',
        template_key: 'city-mayor',
        office_type_id: 'mayor',
        district_key: 'tiger:place:5367000',
        slug: 'wa-spokane-city-mayor',
        seats: 1,
        body_size: 1,
      },
    ];

    const result = upsertOfficeWatch({
      now: NOW,
      today: TODAY,
      editionVersion: '2026-12-27-full',
      offices,
      holders: [
        {
          office_lookup: 'ak-adak-city-city-council',
          person_key: 'ak-dcra:member-1',
          term_end: '2028',
          proof: {
            source_url: 'https://maps.commerce.alaska.gov/roster',
            timestamps: { seen_at: NOW, printed_on: '2026-12-09' },
          },
        },
        {
          office_lookup: 'ak-adak-city-city-council',
          person_key: 'ak-dcra:member-2',
          term_end: '2027-05',
          proof: {
            source_url: 'https://maps.commerce.alaska.gov/roster',
            timestamps: { seen_at: NOW, printed_on: '2026-12-09' },
          },
        },
      ],
      elections: [
        {
          office_lookup: 'ak-adak-city-city-council',
          election_date: '2027-10-05',
          kind: 'general',
        },
      ],
      routesByOffice: new Map<string, readonly SourceRouteInput[]>([
        [
          'ak-adak-city-city-council',
          [
            {
              url: 'https://maps.commerce.alaska.gov/roster',
              scope: 'AK:city-council',
              kind: 'roster',
              recurrence: 'recheck',
              reader: 'ak-dcra-city-councils',
            },
            {
              url: 'http://www.adakak.us',
              scope: 'census:213313',
              kind: 'unit_lead',
              recurrence: 'unproven',
            },
          ],
        ],
      ]),
    });

    const audit = verifyOfficeWatchInvariants(result);
    expect(audit.passed).toBe(true);
    expect(audit.failures).toEqual([]);

    const adak = result.records.find((r) => r.slug === 'ak-adak-city-city-council');
    expect(adak).toBeDefined();
    expect(adak?.watch_active).toBe(true);
    expect(adak?.discovery_active).toBe(true);
    expect(adak?.seat_states).toEqual(['H', 'H']);
    expect(adak?.unresolved_pool).toBeNull();
    expect(adak?.named_slots.map((s) => s.term_end)).toEqual(['2028', '2027-05']);
    expect(adak?.named_slots.every((s) => s.membership_scope === 'body_pool')).toBe(true);
    expect(adak?.signal).toBe('event');
    expect(adak?.silence_days).toBe(7);
    expect(adak?.field_watches).toHaveLength(OFFICE_WATCH_FIELDS.length);
    expect(adak?.routes.route_count).toBe(2);
    expect(adak?.routes.shared_failure_risk).toBe(false);
    expect(adak?.routes.primary?.automatic_renewal).toBe(false);

    const spokane = result.records.find((r) => r.slug === 'wa-spokane-city-mayor');
    expect(spokane).toBeDefined();
    expect(spokane?.watch_active).toBe(true);
    expect(spokane?.discovery_active).toBe(true);
    expect(spokane?.election_schedule.has_scheduled_date).toBe(false);
    expect(spokane?.election_schedule.next_election_date).toBeNull();
    expect(spokane?.seat_states).toEqual(['U*1']);
    expect(spokane?.signal).toBe('discover');
    expect(spokane?.silence_days).toBe(30);
    expect(spokane?.fallback_strategy).toBe('individual');
    expect(result.summary.filled_active_offices).toBe(1);
    expect(result.summary.unscheduled_active_offices).toBe(1);
  });

  it('never creates an elected numeric seat from a size placeholder or unknown-capacity office', () => {
    const result = upsertOfficeWatch({
      now: NOW,
      today: TODAY,
      offices: [
        {
          state: 'AK',
          jurisdiction_key: 'census:160771',
          jurisdiction_kind: 'city',
          template_key: 'second-class-city-council-small-a-k',
          office_type_id: 'city-council',
          district_key: 'tiger:place:0200650',
          slug: 'ak-akhiok-city-city-council',
          seat_count_known: false,
          seats: 1,
        },
        {
          state: 'CO',
          jurisdiction_key: 'census:999001',
          jurisdiction_kind: 'special_district',
          office_type_id: 'special-district-other',
          district_key: 'county_approx:census:999001',
          slug: 'co-sample-district-board',
          placeholder: true,
          seats: 1,
        },
        {
          state: 'ME',
          jurisdiction_key: 'census:230001',
          jurisdiction_kind: 'township',
          template_key: 'select-board',
          office_type_id: 'township-board',
          district_key: 'tiger:cousub:230001',
          slug: 'me-sample-town-select-board',
          seats_known: false,
          seats: 1,
        },
      ],
      holders: [
        {
          office_lookup: 'ak-akhiok-city-city-council',
          person_key: 'ak:should-not-place',
        },
        {
          office_lookup: 'co-sample-district-board',
          person_key: 'co:placeholder-should-block',
        },
      ],
      vacancies: [
        {
          office_lookup: 'co-sample-district-board',
          vacant_since: '2026-11-15',
        },
      ],
    });

    const audit = verifyOfficeWatchInvariants(result);
    expect(audit.passed).toBe(true);
    expect(result.summary.assigned_placeholders).toBe(0);
    expect(result.summary.total_sized_slots).toBe(0);
    expect(result.summary.unknown_size_offices).toBe(2);
    expect(result.summary.placeholder_offices).toBe(1);

    for (const record of result.records) {
      expect(record.sized_slots).toBeNull();
      expect(record.named_slots).toEqual([]);
      expect(record.vacant_slots).toEqual([]);
      expect(record.seat_states).toEqual(['U*?']);
      expect(record.unresolved_pool?.kind).toBe('unresolved_capacity');
      expect(record.unresolved_pool?.count).toBeNull();
    }

    const coPlaceholder = result.records.find((r) => r.slug === 'co-sample-district-board');
    expect(coPlaceholder?.capacity_mode).toBe('placeholder');
    expect(coPlaceholder?.held_observations).toHaveLength(2);
    expect(
      coPlaceholder?.held_observations.every(
        (obs) => obs.reason === 'placeholder_assignment_blocked',
      ),
    ).toBe(true);

    const akUnknown = result.records.find((r) => r.slug === 'ak-akhiok-city-city-council');
    expect(akUnknown?.capacity_mode).toBe('unknown_size');
    expect(akUnknown?.held_observations[0]?.reason).toBe('unknown_capacity_hold');
  });

  it('partitions sized seats into H, V@day, and U*n while holding undated vacancies, overflows, and conflicts', () => {
    const result = upsertOfficeWatch({
      now: NOW,
      today: TODAY,
      offices: [
        {
          state: 'CA',
          jurisdiction_key: 'state:US',
          jurisdiction_kind: 'state',
          office_type_id: 'us-house',
          district_key: 'tiger:cd:0634',
          slug: 'ca-us-house-district-34',
          seats: 1,
          body_size: 1,
        },
        {
          state: 'IL',
          jurisdiction_key: 'census:170001',
          jurisdiction_kind: 'school_district',
          template_key: 'school-board',
          office_type_id: 'school-board',
          district_key: 'tiger:unsd:170001',
          slug: 'il-carlinville-school-board',
          seats: 7,
          body_size: 7,
          elected_in_part: true,
        },
        {
          state: 'ND',
          jurisdiction_key: 'census:380001',
          jurisdiction_kind: 'township',
          template_key: 'township-supervisors',
          office_type_id: 'township-board',
          district_key: 'tiger:cousub:380001',
          slug: 'nd-mchenry-township-board',
          seats: 3,
          body_size: 3,
        },
        {
          state: 'WI',
          jurisdiction_key: 'census:550001',
          jurisdiction_kind: 'city',
          template_key: 'city-council',
          office_type_id: 'city-council',
          district_key: 'tiger:place:550001',
          slug: 'wi-numbered-city-council',
          seats: 3,
          body_size: 3,
        },
      ],
      holders: [
        {
          office_lookup: 'il-carlinville-school-board',
          person_key: 'il:holder-1',
        },
        // Duplicate person observation for the same office must not double-count.
        {
          office_lookup: 'il-carlinville-school-board',
          person_key: 'il:holder-1',
        },
        {
          office_lookup: 'il-carlinville-school-board',
          person_key: 'il:holder-2',
        },
        // Overflow: 4 holders for a 3-seat township board must hold the entire lot.
        { office_lookup: 'nd-mchenry-township-board', person_key: 'nd:p1' },
        { office_lookup: 'nd-mchenry-township-board', person_key: 'nd:p2' },
        { office_lookup: 'nd-mchenry-township-board', person_key: 'nd:p3' },
        { office_lookup: 'nd-mchenry-township-board', person_key: 'nd:p4' },
        // Numbered division conflict on seat-1 alongside clean seat-2.
        { office_lookup: 'wi-numbered-city-council', person_key: 'wi:a', seat_id: 'seat-1' },
        { office_lookup: 'wi-numbered-city-council', person_key: 'wi:b', seat_id: 'seat-1' },
        { office_lookup: 'wi-numbered-city-council', person_key: 'wi:c', seat_id: 'seat-2' },
      ],
      vacancies: [
        {
          office_lookup: 'ca-us-house-district-34',
          vacant_since: '2026-12-03',
          authority: 'Clerk of the U.S. House of Representatives',
          proof: {
            source_url: 'https://clerk.house.gov/Members/ViewVacancies',
            timestamps: { seen_at: NOW, printed_on: '2026-12-26', effective_on: '2026-12-03' },
          },
        },
        // Undated vacancy claim on IL board must NOT emit V@day.
        {
          office_lookup: 'il-carlinville-school-board',
          vacant_since: null,
        },
      ],
      pendingWinners: [
        // Pending winner coexists with current holder without overwriting occupant slots.
        {
          office_lookup: 'il-carlinville-school-board',
          person_key: 'il:elect-new',
          result_key: 'res:il-2026-11',
          election_date: '2026-11-03',
          takes_office_on: '2027-01-04',
          basis: 'cited_term_start',
        },
      ],
      noFilingCertificates: [
        // No-filing certificate stored explicitly without inferring vacancy.
        {
          office_lookup: 'il-carlinville-school-board',
          contest_key: 'contest:il-2027',
          election_date: '2027-04-06',
          certified_on: '2027-02-01',
          tracks_closed_on: '2027-01-25',
        },
      ],
    });

    const audit = verifyOfficeWatchInvariants(result);
    expect(audit.passed).toBe(true);
    expect(result.summary.slots_balanced).toBe(true);
    expect(result.summary.total_sized_slots).toBe(14);
    expect(result.summary.total_named_slots).toBe(3);
    expect(result.summary.total_vacant_slots).toBe(1);
    expect(result.summary.total_unresolved_slots).toBe(10);

    const ca34 = result.records.find((r) => r.slug === 'ca-us-house-district-34');
    expect(ca34?.seat_states).toEqual(['V@2026-12-03']);
    expect(ca34?.unresolved_pool).toBeNull();

    const ilBoard = result.records.find((r) => r.slug === 'il-carlinville-school-board');
    expect(ilBoard?.selection_scope).toBe('partial_election');
    expect(ilBoard?.seat_states).toEqual(['H', 'H', 'U*5']);
    expect(ilBoard?.election_schedule.pending_winners).toHaveLength(1);
    expect(ilBoard?.election_schedule.no_filing_certificates).toHaveLength(1);
    expect(ilBoard?.held_observations.map((h) => h.reason).sort()).toEqual([
      'duplicate_person',
      'undated_vacancy_claim',
    ]);

    const ndOverflow = result.records.find((r) => r.slug === 'nd-mchenry-township-board');
    expect(ndOverflow?.seat_states).toEqual(['U*3']);
    expect(ndOverflow?.named_slots).toHaveLength(0);
    expect(ndOverflow?.held_observations).toHaveLength(4);
    expect(ndOverflow?.held_observations.every((h) => h.reason === 'capacity_overflow')).toBe(true);

    const wiCouncil = result.records.find((r) => r.slug === 'wi-numbered-city-council');
    expect(wiCouncil?.seat_states).toEqual(['H', 'U*2']);
    expect(wiCouncil?.named_slots[0]?.seat_id).toBe('seat-2');
    expect(wiCouncil?.named_slots[0]?.membership_scope).toBe('division');
    expect(wiCouncil?.held_observations.map((h) => h.reason)).toEqual([
      'seat_conflict',
      'seat_conflict',
    ]);
  });

  it('strictly separates all seven proof timestamps and never resets printed_on on unchanged downloads', () => {
    const initial = normalizeWatchProof({
      source_url: 'https://clerk.house.gov/xml/lists/MemberData.xml',
      quote: '119th Congress Member Data',
      content_hash: HASH_A,
      timestamps: {
        seen_at: '2026-12-26T08:00:00.000Z',
        printed_on: '2026-12-20',
        effective_on: '2025-01-03',
        certified_on: '2024-12-05',
        placed_at: '2026-12-26T09:00:00.000Z',
        published_at: '2026-12-26T10:00:00.000Z',
        page_observed_at: '2026-12-26T11:00:00.000Z',
      },
    });
    expect(initial.undated_review_required).toBe(false);

    // Unchanged download (same URL + same content_hash) with a newer fetch day attempting to supply printed_on.
    const unchangedRefetch = normalizeWatchProof({
      source_url: 'https://clerk.house.gov/xml/lists/MemberData.xml',
      content_hash: HASH_A,
      timestamps: {
        seen_at: '2026-12-28T08:00:00.000Z',
        printed_on: '2026-12-28',
        page_observed_at: '2026-12-28T09:00:00.000Z',
      },
    });

    const mergedSame = mergeWatchProof(initial, unchangedRefetch);
    expect(mergedSame.timestamps.seen_at).toBe('2026-12-28T08:00:00.000Z');
    expect(mergedSame.timestamps.page_observed_at).toBe('2026-12-28T09:00:00.000Z');
    // printed_on MUST remain 2026-12-20 because content_hash did not change!
    expect(mergedSame.timestamps.printed_on).toBe('2026-12-20');
    expect(mergedSame.timestamps.effective_on).toBe('2025-01-03');
    expect(mergedSame.timestamps.certified_on).toBe('2024-12-05');
    expect(mergedSame.timestamps.placed_at).toBe('2026-12-26T09:00:00.000Z');
    expect(mergedSame.timestamps.published_at).toBe('2026-12-26T10:00:00.000Z');

    // A genuinely new document hash MAY update printed_on.
    const changedDownload = normalizeWatchProof({
      source_url: 'https://clerk.house.gov/xml/lists/MemberData.xml',
      content_hash: HASH_B,
      timestamps: {
        seen_at: '2026-12-29T08:00:00.000Z',
        printed_on: '2026-12-29',
      },
    });
    const mergedChanged = mergeWatchProof(mergedSame, changedDownload);
    expect(mergedChanged.timestamps.printed_on).toBe('2026-12-29');

    // Undated proof (like NH Members.txt) flags undated_review_required.
    const undated = normalizeWatchProof({
      source_url: 'https://gc.nh.gov/downloads/Members.txt',
      timestamps: { seen_at: NOW, printed_on: null },
    });
    expect(undated.undated_review_required).toBe(true);
  });

  it('normalizes source routes, flags shared-publisher risk, and prefers independent second routes', () => {
    expect(normalizePublisher('https://www.Clerk.House.gov/xml/lists/MemberData.xml')).toBe(
      'clerk.house.gov',
    );
    expect(
      sharesPublisherFailureRisk(
        'https://clerk.house.gov/xml/lists/MemberData.xml',
        'https://clerk.house.gov/Members/ViewVacancies',
      ),
    ).toBe(true);
    expect(
      sharesPublisherFailureRisk(
        'https://gc.nh.gov/downloads/Members.txt',
        'https://gc.nh.gov/house/calendars_journals/viewer.aspx',
      ),
    ).toBe(true);
    expect(
      sharesPublisherFailureRisk(
        'https://seattle.legistar.com/People.aspx',
        'https://spokane.legistar.com/People.aspx',
      ),
    ).toBe(false);
    expect(
      sharesPublisherFailureRisk(
        'https://www.commerce.state.ak.us/dca/',
        'https://www.elections.state.ak.us/',
      ),
    ).toBe(false);

    // Same-publisher second route is preserved and explicitly marked shared_failure_risk: true.
    const nhRoutes = selectOrderedRoutes([
      {
        url: 'https://gc.nh.gov/downloads/Members.txt?b=2&a=1#frag',
        scope: 'NH:state-house',
        version: '2027',
        reader: 'nh-roll',
        kind: 'roster',
        recurrence: 'recheck',
      },
      // Exact duplicate after query normalization + fragment stripping must deduplicate.
      {
        url: 'https://www.gc.nh.gov/downloads/Members.txt?a=1&b=2',
        scope: 'NH:state-house',
        version: '2027',
        reader: 'nh-roll',
        kind: 'roster',
        recurrence: 'recheck',
      },
      {
        url: 'https://gc.nh.gov/house/calendars_journals/viewer.aspx?fileName=HJ1.pdf',
        scope: 'NH:state-house',
        version: '2027',
        reader: 'nh-journal',
        kind: 'oath',
        recurrence: 'once',
      },
    ]);
    expect(nhRoutes.route_count).toBe(2);
    expect(nhRoutes.shared_failure_risk).toBe(true);
    expect(nhRoutes.primary?.automatic_renewal).toBe(false);
    expect(nhRoutes.secondary?.automatic_renewal).toBe(false);

    // When an independent publisher is also available, prefer it over a same-publisher backup.
    const preferredRoutes = selectOrderedRoutes([
      {
        url: 'https://clerk.house.gov/xml/lists/MemberData.xml',
        scope: 'US:house',
        kind: 'roster',
        recurrence: 'recheck',
      },
      {
        url: 'https://clerk.house.gov/Members/ViewVacancies',
        scope: 'US:house',
        kind: 'departures',
        recurrence: 'recheck',
      },
      {
        url: 'https://www.congress.gov/members',
        scope: 'US:house',
        kind: 'directory',
        recurrence: 'reader',
      },
    ]);
    expect(preferredRoutes.route_count).toBe(2);
    expect(preferredRoutes.secondary?.publisher).toBe('congress.gov');
    expect(preferredRoutes.shared_failure_risk).toBe(false);

    const normalized = normalizeSourceRoute({
      url: 'https://Example.Gov/path/?z=9&a=1#section',
      scope: 'US:test',
      version: 'v1',
      kind: 'roster',
      recurrence: 'reader',
    });
    expect(normalized.route_key).toBe('example.gov|https://example.gov/path?a=1&z=9|US:test|v1');
    expect(normalized.automatic_renewal).toBe(false);
  });

  it('detects splits, mergers, changed divisions, map vintage changes, and unexplained disappearances without dropping history', () => {
    // Edition 1 baseline:
    // - 1 at-large city council (will split into 2 wards)
    // - 2 school subdistricts (will merge into 1 at-large district)
    // - 1 state house seat on map 2020 (will change map vintage to 2024)
    // - 1 county district ward 1 (will change division to ward 2)
    // - 1 special district (will vanish without dissolution order)
    // - 1 water district (will dissolve with dated order)
    // - 1 placeholder board (will graduate 1-to-1 via slug_from on same land slot)
    const edition1 = upsertOfficeWatch({
      now: NOW,
      today: TODAY,
      editionVersion: '2026-12-27-e1',
      offices: [
        {
          state: 'OR',
          jurisdiction_key: 'census:410100',
          jurisdiction_kind: 'city',
          template_key: 'city-council',
          office_type_id: 'city-council',
          district_key: 'tiger:place:410100',
          slug: 'or-split-city-council',
          seats: 4,
          body_size: 4,
        },
        {
          state: 'IA',
          jurisdiction_key: 'census:190200',
          jurisdiction_kind: 'school_district',
          template_key: 'school-board-district',
          office_type_id: 'school-board',
          district_key: 'ward:census:190200:1',
          slug: 'ia-merge-school-district-1',
          seats: 1,
          body_size: 2,
        },
        {
          state: 'IA',
          jurisdiction_key: 'census:190200',
          jurisdiction_kind: 'school_district',
          template_key: 'school-board-district',
          office_type_id: 'school-board',
          district_key: 'ward:census:190200:2',
          slug: 'ia-merge-school-district-2',
          seats: 1,
          body_size: 2,
        },
        {
          state: 'NC',
          jurisdiction_key: 'state:NC',
          jurisdiction_kind: 'state',
          template_key: 'state-house',
          office_type_id: 'state-house',
          district_key: 'tiger:sldl:37001',
          map_vintage: '2020',
          slug: 'nc-state-house-district-1',
          seats: 1,
          body_size: 1,
        },
        {
          state: 'MI',
          jurisdiction_key: 'census:260300',
          jurisdiction_kind: 'county',
          template_key: 'county-commission-district',
          office_type_id: 'county-commission',
          district_key: 'ward:census:260300:1',
          slug: 'mi-changed-county-commission-1',
          seats: 1,
          body_size: 5,
        },
        {
          state: 'CO',
          jurisdiction_key: 'census:080400',
          jurisdiction_kind: 'special_district',
          template_key: 'fire-board',
          office_type_id: 'fire-district-board',
          district_key: 'county_approx:census:080400',
          slug: 'co-vanished-fire-board',
          seats: 5,
          body_size: 5,
        },
        {
          state: 'CO',
          jurisdiction_key: 'census:080500',
          jurisdiction_kind: 'special_district',
          template_key: 'water-board',
          office_type_id: 'water-district-board',
          district_key: 'county_approx:census:080500',
          slug: 'co-dissolved-water-board',
          seats: 5,
          body_size: 5,
        },
        {
          state: 'TX',
          jurisdiction_key: 'census:480600',
          jurisdiction_kind: 'special_district',
          office_type_id: 'special-district-other',
          district_key: 'county_approx:census:480600',
          slug: 'tx-upgraded-district-board',
          placeholder: true,
          seats: 1,
        },
      ],
      holders: [
        {
          office_lookup: 'or-split-city-council',
          person_key: 'or:incumbent-at-large',
          proof: {
            source_url: 'https://or-split-city.gov/council',
            timestamps: { seen_at: NOW, printed_on: '2026-12-01' },
          },
        },
        {
          office_lookup: 'co-vanished-fire-board',
          person_key: 'co:fire-chair',
        },
      ],
    });

    expect(verifyOfficeWatchInvariants(edition1).passed).toBe(true);

    // Edition 2 transitions all of the above + includes one input missing required identifiers.
    const edition2 = upsertOfficeWatch({
      now: LATER,
      today: '2026-12-28',
      editionVersion: '2026-12-28-e2',
      previousRecords: edition1.records,
      previousMigrations: edition1.unresolvedMigrations,
      offices: [
        // Split children (1 -> 2)
        {
          state: 'OR',
          jurisdiction_key: 'census:410100',
          jurisdiction_kind: 'city',
          template_key: 'city-council',
          office_type_id: 'city-council',
          district_key: 'ward:census:410100:ward-1',
          slug: 'or-split-city-council-ward-1',
          seats: 2,
          body_size: 4,
        },
        {
          state: 'OR',
          jurisdiction_key: 'census:410100',
          jurisdiction_kind: 'city',
          template_key: 'city-council',
          office_type_id: 'city-council',
          district_key: 'ward:census:410100:ward-2',
          slug: 'or-split-city-council-ward-2',
          seats: 2,
          body_size: 4,
        },
        // Merger target (2 -> 1)
        {
          state: 'IA',
          jurisdiction_key: 'census:190200',
          jurisdiction_kind: 'school_district',
          template_key: 'school-board-at-large',
          office_type_id: 'school-board',
          district_key: 'tiger:unsd:190200',
          slug: 'ia-merge-school-board-at-large',
          seats: 2,
          body_size: 2,
        },
        // Map vintage change (2020 -> 2024)
        {
          state: 'NC',
          jurisdiction_key: 'state:NC',
          jurisdiction_kind: 'state',
          template_key: 'state-house',
          office_type_id: 'state-house',
          district_key: 'tiger:sldl:37001',
          map_vintage: '2024',
          slug: 'nc-state-house-district-1',
          seats: 1,
          body_size: 1,
        },
        // Changed division (ward 1 -> ward 2)
        {
          state: 'MI',
          jurisdiction_key: 'census:260300',
          jurisdiction_kind: 'county',
          template_key: 'county-commission-district',
          office_type_id: 'county-commission',
          district_key: 'ward:census:260300:2',
          slug: 'mi-changed-county-commission-2',
          seats: 1,
          body_size: 5,
        },
        // Clean 1-to-1 placeholder graduation via slug_from on same land slot
        {
          state: 'TX',
          jurisdiction_key: 'census:480600',
          jurisdiction_kind: 'special_district',
          template_key: 'water-board',
          office_type_id: 'water-district-board',
          district_key: 'county_approx:census:480600',
          slug: 'tx-upgraded-district-board',
          slug_from: 'census:480600|placeholder|county_approx:census:480600',
          placeholder: false,
          seats: 5,
          body_size: 5,
        },
        // Missing identifier input (missing district_key)
        {
          state: 'WA',
          jurisdiction_key: 'census:530001',
          office_type_id: 'city-council',
          district_key: null,
          slug: 'wa-broken-missing-district',
          seats: 5,
        },
      ],
      dissolutionOrders: [
        {
          office_lookup: 'co-dissolved-water-board',
          status: 'dissolved',
          order_date: '2026-12-15',
          effective_on: '2026-12-28',
          authority: 'District Court Order 2026-CV-11',
          source_url: 'https://courts.state.co.us/orders/2026-cv-11',
        },
      ],
    });

    const audit2 = verifyOfficeWatchInvariants(edition2);
    expect(audit2.passed).toBe(true);

    const kinds = edition2.unresolvedMigrations.map((m) => m.kind).sort();
    expect(kinds).toEqual([
      'changed_division',
      'disappeared_without_order',
      'map_vintage_changed',
      'merger',
      'missing_identifier',
      'split',
    ]);
    expect(new Set(edition2.unresolvedMigrations.map((m) => m.rebind_required))).toEqual(
      new Set([true]),
    );
    expect(edition2.unresolvedMigrations.every((m) => m.historical_observations_retained)).toBe(
      true,
    );

    // Split: historical holder stays on archived old boundary, NOT silently assigned to children.
    const oldSplit = edition2.records.find((r) => r.slug === 'or-split-city-council');
    expect(oldSplit?.lifecycle).toBe('retired_rebind_required');
    expect(oldSplit?.rebind_required).toBe(true);
    expect(oldSplit?.named_slots[0]?.person_key).toBe('or:incumbent-at-large');

    const ward1 = edition2.records.find((r) => r.slug === 'or-split-city-council-ward-1');
    const ward2 = edition2.records.find((r) => r.slug === 'or-split-city-council-ward-2');
    expect(ward1?.rebind_required).toBe(true);
    expect(ward2?.rebind_required).toBe(true);
    expect(ward1?.named_slots).toEqual([]);
    expect(ward2?.named_slots).toEqual([]);

    // Merger: both old school districts preserved archived, merged target flagged rebind_required.
    const mergedSchool = edition2.records.find((r) => r.slug === 'ia-merge-school-board-at-large');
    expect(mergedSchool?.rebind_required).toBe(true);
    expect(
      edition2.records.filter(
        (r) =>
          r.identity.jurisdiction_key === 'census:190200' &&
          r.lifecycle === 'retired_rebind_required',
      ),
    ).toHaveLength(2);

    // NC campaign_money exclusion verified on active NC record.
    const nc2024 = edition2.records.find(
      (r) => r.identity.state === 'NC' && r.identity.map_vintage === '2024',
    );
    expect(nc2024?.rebind_required).toBe(true);
    const ncMoneyField = nc2024?.field_watches.find((f) => f.field === 'campaign_money');
    expect(ncMoneyField?.status).toBe('excluded');
    expect(ncMoneyField?.exclusion_reason).not.toBeNull();

    // Dated dissolution order marks record dissolved cleanly (not rebind_required).
    const dissolved = edition2.records.find((r) => r.slug === 'co-dissolved-water-board');
    expect(dissolved?.lifecycle).toBe('dissolved');
    expect(dissolved?.rebind_required).toBe(false);
    expect(dissolved?.dissolution_order?.authority).toBe('District Court Order 2026-CV-11');

    // Unexplained disappearance preserves record archived with rebind_required.
    const vanished = edition2.records.find((r) => r.slug === 'co-vanished-fire-board');
    expect(vanished?.lifecycle).toBe('retired_rebind_required');
    expect(vanished?.rebind_required).toBe(true);
    expect(vanished?.named_slots[0]?.person_key).toBe('co:fire-chair');

    // Clean 1-to-1 placeholder graduation via slug_from carries redirect and needs no rebind.
    const upgraded = edition2.records.find((r) => r.slug === 'tx-upgraded-district-board');
    expect(upgraded?.lifecycle).toBe('active');
    expect(upgraded?.rebind_required).toBe(false);
    expect(upgraded?.capacity_mode).toBe('sized');
    expect(upgraded?.sized_slots).toBe(5);
    expect(upgraded?.redirects).toHaveLength(1);
    expect(upgraded?.redirects[0]?.reason).toBe('slug_transfer');
    expect(upgraded?.redirects[0]?.from_identity).toBe(
      'census:480600|placeholder|county_approx:census:480600',
    );

    // Resolving a migration clears it from unresolvedMigrations and clears rebind_required.
    const splitMigration = edition2.unresolvedMigrations.find((m) => m.kind === 'split');
    expect(splitMigration).toBeDefined();
    const afterResolve = upsertOfficeWatch({
      now: LATER,
      today: '2026-12-28',
      editionVersion: '2026-12-28-e2',
      previousRecords: edition2.records,
      previousMigrations: edition2.unresolvedMigrations,
      resolvedMigrationIds: new Set(splitMigration ? [splitMigration.migration_id] : []),
      offices: [
        {
          state: 'OR',
          jurisdiction_key: 'census:410100',
          jurisdiction_kind: 'city',
          template_key: 'city-council',
          office_type_id: 'city-council',
          district_key: 'ward:census:410100:ward-1',
          slug: 'or-split-city-council-ward-1',
          seats: 2,
          body_size: 4,
        },
        {
          state: 'OR',
          jurisdiction_key: 'census:410100',
          jurisdiction_kind: 'city',
          template_key: 'city-council',
          office_type_id: 'city-council',
          district_key: 'ward:census:410100:ward-2',
          slug: 'or-split-city-council-ward-2',
          seats: 2,
          body_size: 4,
        },
      ],
    });
    expect(
      afterResolve.records.find((r) => r.slug === 'or-split-city-council-ward-1')?.rebind_required,
    ).toBe(false);
    expect(
      afterResolve.unresolvedMigrations.some(
        (m) => m.migration_id === splitMigration?.migration_id,
      ),
    ).toBe(false);
  });

  it('replays all states including missing slugs, term groups, redirects, and duplicate inputs idempotently with zero duplicate keys', () => {
    const offices: OfficeWatchOfficeInput[] = [
      // Missing slug office still gets a durable watch record keyed by identity.
      {
        state: 'VT',
        jurisdiction_key: 'census:500100',
        jurisdiction_kind: 'township',
        template_key: 'selectboard',
        office_type_id: 'township-board',
        district_key: 'tiger:cousub:500100',
        slug: null,
        seats: 3,
        body_size: 3,
      },
      // Two same-title offices separated by term_group must stay distinct.
      {
        state: 'IL',
        jurisdiction_key: 'census:170500',
        jurisdiction_kind: 'city',
        template_key: 'city-alderperson',
        office_type_id: 'city-council',
        district_key: 'ward:census:170500:1',
        term_group: 'A',
        slug: 'il-lanark-alderperson-ward-1-a',
        seats: 1,
        body_size: 6,
      },
      {
        state: 'IL',
        jurisdiction_key: 'census:170500',
        jurisdiction_kind: 'city',
        template_key: 'city-alderperson',
        office_type_id: 'city-council',
        district_key: 'ward:census:170500:1',
        term_group: 'B',
        slug: 'il-lanark-alderperson-ward-1-b',
        seats: 1,
        body_size: 6,
      },
      // Party office keeps party gate separate.
      {
        state: 'PA',
        jurisdiction_key: 'party:PA:dem:42003',
        jurisdiction_kind: 'party',
        template_key: 'party-committee',
        office_type_id: 'party-committee',
        district_key: 'tiger:vtd:42003001',
        slug: 'pa-allegheny-dem-committee-1',
        seats: 2,
        body_size: 2,
      },
      // Duplicate current input with exact same durable identity collapses with explicit migration.
      {
        state: 'VT',
        jurisdiction_key: 'census:500100',
        jurisdiction_kind: 'township',
        template_key: 'selectboard',
        office_type_id: 'township-board',
        district_key: 'tiger:cousub:500100',
        slug: null,
        seats: 3,
        body_size: 3,
      },
    ];

    const previousRegistry = new Map<string, string>([
      ['census:170500|old-alderperson|ward:census:170500:1', 'il-lanark-old-ward-1'],
    ]);
    const officesWithCarryover: OfficeWatchOfficeInput[] = offices.map((o) =>
      o.slug === 'il-lanark-alderperson-ward-1-a'
        ? { ...o, slug_from: 'census:170500|old-alderperson|ward:census:170500:1' }
        : o,
    );

    const run1 = upsertOfficeWatch({
      now: NOW,
      today: TODAY,
      editionVersion: '2026-12-27-replay',
      offices: officesWithCarryover,
      previousSlugRegistry: previousRegistry,
      transitionKeys: new Set(['il-lanark-alderperson-ward-1-a']),
      overdueKeys: new Set(['il-lanark-alderperson-ward-1-b']),
    });

    const audit1 = verifyOfficeWatchInvariants(run1);
    expect(audit1.passed).toBe(true);
    expect(run1.summary.duplicate_watch_keys).toBe(0);
    expect(run1.summary.assigned_placeholders).toBe(0);
    expect(run1.summary.missing_slug_offices).toBe(1);
    expect(run1.summary.active_offices).toBe(4);
    expect(run1.summary.total_sized_slots).toBe(7);
    expect(run1.summary.total_unresolved_slots).toBe(7);
    expect(run1.summary.slots_balanced).toBe(true);

    // Redirect from previous slug registry resolves to the active durable key.
    const lanarkA = run1.records.find((r) => r.slug === 'il-lanark-alderperson-ward-1-a');
    expect(lanarkA).toBeDefined();
    expect(run1.slugLookup.get('il-lanark-old-ward-1')).toBe(lanarkA?.watch_key);
    expect(lanarkA?.signal).toBe('transition');
    expect(lanarkA?.silence_days).toBe(1);

    // Overdue override forces every field's effective_review_days to 1.
    const lanarkB = run1.records.find((r) => r.slug === 'il-lanark-alderperson-ward-1-b');
    expect(lanarkB?.election_schedule.expected_event_overdue).toBe(true);
    expect(lanarkB?.field_watches.every((fw) => fw.effective_review_days === 1)).toBe(true);
    expect(effectiveFieldReviewDays(30, 7, false)).toBe(7);
    expect(effectiveFieldReviewDays(30, 30, true)).toBe(1);

    // Party gate verified.
    const paParty = run1.records.find((r) => r.slug === 'pa-allegheny-dem-committee-1');
    expect(paParty?.party_gate).toBe(true);
    expect(paParty?.selection_scope).toBe('party');
    expect(paParty?.fallback_strategy).toBe('party');

    // Idempotent second replay of the exact same edition yields identical records and zero duplicate keys.
    const run2 = upsertOfficeWatch({
      now: NOW,
      today: TODAY,
      editionVersion: '2026-12-27-replay',
      offices: officesWithCarryover,
      previousRecords: run1.records,
      previousMigrations: run1.unresolvedMigrations,
      previousSlugRegistry: previousRegistry,
      transitionKeys: new Set(['il-lanark-alderperson-ward-1-a']),
      overdueKeys: new Set(['il-lanark-alderperson-ward-1-b']),
    });

    expect(verifyOfficeWatchInvariants(run2).passed).toBe(true);
    expect(run2.summary.duplicate_watch_keys).toBe(0);
    expect(run2.records).toEqual(run1.records);
    expect(run2.unresolvedMigrations).toEqual(run1.unresolvedMigrations);
  });

  it('projects stage rows (BOffice, OfficeRefRow, BOfficeholder, BElection, ElectRow, VacancyRow) into valid watch records', () => {
    const sizedOffice = makeBaseOffice();
    const sizedRef = makeBaseRef();
    const unknownSizeOffice = makeBaseOffice({
      source_key: 'ak-akhiok-city-city-council',
      slug: 'ak-akhiok-city-city-council',
      jurisdiction_key: 'census:160771',
      district_key: 'tiger:place:0200650',
      title: 'Akhiok City Council',
      seats: 1,
      body_size: null,
      seats_up_next: null,
      seats_known: false,
    });
    const unknownSizeRef = makeBaseRef({
      slug: 'ak-akhiok-city-city-council',
      identity: 'census:160771|second-class-city-council-small-a-k|tiger:place:0200650',
      jurisdiction_key: 'census:160771',
      district_key: 'tiger:place:0200650',
      seats: 1,
      body_size: null,
      seat_count_known: false,
    });

    const holder: BOfficeholder = {
      source_key: 'ak-adak-city-city-council|ak-dcra:alice',
      office_key: 'ak-adak-city-city-council',
      person_key: 'ak-dcra:alice',
      seat_label: null,
      since: '2025-10-15',
      until: null,
      term_end: '2028-10-15',
      seat_up_next: false,
      term_limited: null,
      not_running: null,
      cash_on_hand_cents: null,
      cash_as_of: null,
      cash_source_url: null,
      field_meta: {
        person: {
          source_url: 'https://maps.commerce.alaska.gov/roster',
          quote: 'Alice Example - City Council',
          confidence: 'high',
          checked_at: NOW,
        },
      },
    };

    const election: BElection = {
      source_key: 'ak-adak-city-city-council|2027-10-05|general',
      office_key: 'ak-adak-city-city-council',
      election_date: '2027-10-05',
      kind: 'general',
      party: null,
      turnout_class: 'odd_year_general',
      deadline_conflict: null,
      elects_outright: true,
      field_meta: {},
    };

    const elect: ElectRow = {
      office_key: 'ak-adak-city-city-council',
      person_key: 'ak-dcra:bob-elect',
      name: 'Bob Elect',
      result_key: 'res:ak-2026-10',
      election_date: '2026-10-06',
      takes_office_on: '2027-01-01',
      basis: 'cited_term_start',
      source_url: 'https://www.adakak.us/elections/2026',
      checked_at: NOW,
    };

    const vacancy: VacancyRow = {
      office_key: 'ak-adak-city-city-council',
      seat_label: 'Seat C',
      start: '2026-11-20',
      end: null,
      source_url: 'https://www.adakak.us/minutes/2026-11-20',
      checked_at: NOW,
    };

    const input = buildOfficeWatchInputFromStageRows({
      state: 'AK',
      now: NOW,
      today: TODAY,
      editionVersion: '2026-12-27-stage',
      mapVintage: '2024',
      offices: [sizedOffice, unknownSizeOffice],
      officeRefs: [sizedRef, unknownSizeRef],
      officeholders: [holder],
      elections: [election],
      elects: [elect],
      vacancies: [vacancy],
    });

    const result = upsertOfficeWatch(input);
    const audit = verifyOfficeWatchInvariants(result);
    expect(audit.passed).toBe(true);
    expect(result.records).toHaveLength(2);

    const adak = result.records.find((r) => r.slug === 'ak-adak-city-city-council');
    expect(adak?.watch_key).toBe(
      officeWatchKey({
        state: 'AK',
        jurisdiction_key: 'census:213313',
        role_key: 'second-class-city-council-small-a-k',
        office_type_id: 'city-council',
        district_key: 'tiger:place:0200065',
        map_vintage: '2024',
        term_group: null,
      }),
    );
    expect(adak?.seat_states).toEqual(['H', 'V@2026-11-20', 'U*5']);
    expect(adak?.election_schedule.next_election_date).toBe('2027-10-05');
    expect(adak?.election_schedule.pending_winners).toHaveLength(1);
    expect(adak?.named_slots[0]?.proof.timestamps.seen_at).toBe(NOW);
    expect(adak?.named_slots[0]?.proof.timestamps.printed_on).toBeNull();
    expect(adak?.named_slots[0]?.proof.undated_review_required).toBe(true);

    const akhiok = result.records.find((r) => r.slug === 'ak-akhiok-city-city-council');
    expect(akhiok?.capacity_mode).toBe('unknown_size');
    expect(akhiok?.seat_states).toEqual(['U*?']);
    expect(OFFICE_WATCH_FIELD_POLICIES).toHaveLength(18);
  });

  it('tracks appointments, departed holders, review selection scope, slug renames, and slug_from split/division changes', () => {
    const edition1 = upsertOfficeWatch({
      now: NOW,
      today: TODAY,
      offices: [
        {
          state: 'KY',
          jurisdiction_key: 'census:210001',
          jurisdiction_kind: 'county',
          template_key: 'county-clerk',
          office_type_id: 'county-clerk',
          district_key: 'tiger:county:21001',
          slug: 'ky-adair-county-clerk',
          seats: 1,
          body_size: 1,
        },
        {
          state: 'CO',
          jurisdiction_key: 'census:080900',
          jurisdiction_kind: 'special_district',
          template_key: 'district-board',
          office_type_id: 'water-district-board',
          district_key: 'county_approx:census:080900',
          slug: 'co-review-water-board',
          seats: 5,
          body_size: 5,
          selection_scope: 'review',
        },
        {
          state: 'VA',
          jurisdiction_key: 'census:510100',
          jurisdiction_kind: 'city',
          template_key: 'city-council',
          office_type_id: 'city-council',
          district_key: 'tiger:place:510100',
          slug: 'va-split-via-slug-from',
          seats: 2,
          body_size: 2,
        },
        {
          state: 'OH',
          jurisdiction_key: 'census:390100',
          jurisdiction_kind: 'city',
          template_key: 'city-council',
          office_type_id: 'city-council',
          district_key: 'ward:census:390100:1',
          slug: 'oh-moved-ward-1',
          seats: 1,
          body_size: 5,
        },
        {
          state: 'NH',
          jurisdiction_key: 'census:330100',
          jurisdiction_kind: 'township',
          template_key: 'selectboard',
          office_type_id: 'township-board',
          district_key: 'tiger:cousub:330100',
          slug: null,
          seats: 3,
          body_size: 3,
        },
      ],
      holders: [
        // Departed holder (until < today) must not occupy an active H slot.
        {
          office_lookup: 'ky-adair-county-clerk',
          person_key: 'ky:former-clerk',
          since: '2023-01-02',
          until: '2026-10-01',
        },
        // Current appointed holder occupies the single H slot.
        {
          office_lookup: 'ky-adair-county-clerk',
          person_key: 'ky:appointed-clerk',
          since: '2026-10-15',
          term_end: '2027-01-04',
        },
        // Holder on a review-scope office stays held until selection scope is verified.
        {
          office_lookup: 'co-review-water-board',
          person_key: 'co:review-member',
        },
      ],
      appointments: [
        {
          office_lookup: 'ky-adair-county-clerk',
          person_key: 'ky:appointed-clerk',
          naming_authority: 'Adair County Judge-Executive',
          appointed_on: '2026-10-10',
          effective_on: '2026-10-15',
          remainder_ends_on: '2027-01-04',
          proof: {
            source_url: 'https://adaircounty.ky.gov/orders/2026-10-10',
            timestamps: { seen_at: NOW, printed_on: '2026-10-10', effective_on: '2026-10-15' },
          },
        },
      ],
    });

    expect(verifyOfficeWatchInvariants(edition1).passed).toBe(true);
    const ky1 = edition1.records.find((r) => r.slug === 'ky-adair-county-clerk');
    expect(ky1?.seat_states).toEqual(['H']);
    expect(ky1?.named_slots[0]?.person_key).toBe('ky:appointed-clerk');
    expect(ky1?.appointments).toHaveLength(1);
    expect(ky1?.appointments[0]?.naming_authority).toBe('Adair County Judge-Executive');

    const coReview = edition1.records.find((r) => r.slug === 'co-review-water-board');
    expect(coReview?.seat_states).toEqual(['U*5']);
    expect(coReview?.held_observations[0]?.reason).toBe('review_selection_scope');

    // Edition 2:
    // - KY office renames slug on the exact same durable watch_key
    // - NH missing-slug office later receives a slug on the exact same watch_key
    // - VA splits via explicit slug_from (2 new offices claim 1 prior legacy identity)
    // - OH changes division via explicit slug_from (ward 1 -> ward 2)
    const edition2 = upsertOfficeWatch({
      now: LATER,
      today: '2026-12-28',
      previousRecords: edition1.records,
      previousMigrations: edition1.unresolvedMigrations,
      offices: [
        {
          state: 'KY',
          jurisdiction_key: 'census:210001',
          jurisdiction_kind: 'county',
          template_key: 'county-clerk',
          office_type_id: 'county-clerk',
          district_key: 'tiger:county:21001',
          slug: 'ky-adair-county-county-clerk',
          seats: 1,
          body_size: 1,
        },
        {
          state: 'CO',
          jurisdiction_key: 'census:080900',
          jurisdiction_kind: 'special_district',
          template_key: 'district-board',
          office_type_id: 'water-district-board',
          district_key: 'county_approx:census:080900',
          slug: 'co-review-water-board',
          seats: 5,
          body_size: 5,
          selection_scope: 'review',
        },
        {
          state: 'VA',
          jurisdiction_key: 'census:510100',
          jurisdiction_kind: 'city',
          template_key: 'city-council',
          office_type_id: 'city-council',
          district_key: 'ward:census:510100:a',
          slug: 'va-split-ward-a',
          slug_from: 'census:510100|city-council|tiger:place:510100',
          seats: 1,
          body_size: 2,
        },
        {
          state: 'VA',
          jurisdiction_key: 'census:510100',
          jurisdiction_kind: 'city',
          template_key: 'city-council',
          office_type_id: 'city-council',
          district_key: 'ward:census:510100:b',
          slug: 'va-split-ward-b',
          slug_from: 'census:510100|city-council|tiger:place:510100',
          seats: 1,
          body_size: 2,
        },
        {
          state: 'OH',
          jurisdiction_key: 'census:390100',
          jurisdiction_kind: 'city',
          template_key: 'city-council',
          office_type_id: 'city-council',
          district_key: 'ward:census:390100:2',
          slug: 'oh-moved-ward-2',
          slug_from: 'census:390100|city-council|ward:census:390100:1',
          seats: 1,
          body_size: 5,
        },
        {
          state: 'NH',
          jurisdiction_key: 'census:330100',
          jurisdiction_kind: 'township',
          template_key: 'selectboard',
          office_type_id: 'township-board',
          district_key: 'tiger:cousub:330100',
          slug: 'nh-sample-town-selectboard',
          seats: 3,
          body_size: 3,
        },
      ],
    });

    expect(verifyOfficeWatchInvariants(edition2).passed).toBe(true);
    const ky2 = edition2.records.find((r) => r.slug === 'ky-adair-county-county-clerk');
    expect(ky2?.redirects).toHaveLength(1);
    expect(ky2?.redirects[0]?.reason).toBe('slug_rename');
    expect(ky2?.redirects[0]?.from_slug).toBe('ky-adair-county-clerk');
    expect(edition2.slugLookup.get('ky-adair-county-clerk')).toBe(ky2?.watch_key);
    expect(edition2.slugLookup.get('ky-adair-county-county-clerk')).toBe(ky2?.watch_key);

    const nh2 = edition2.records.find((r) => r.slug === 'nh-sample-town-selectboard');
    expect(nh2?.missing_slug).toBe(false);
    expect(nh2?.rebind_required).toBe(false);
    expect(edition2.records.filter((r) => r.identity.state === 'NH')).toHaveLength(1);

    expect(edition2.unresolvedMigrations.map((m) => m.kind).sort()).toEqual([
      'changed_division',
      'split',
    ]);
  });

  it('fails invariant verification when given duplicate watch keys, assigned placeholders, or unbalanced slots', () => {
    const clean = upsertOfficeWatch({
      now: NOW,
      today: TODAY,
      offices: [
        {
          state: 'AK',
          jurisdiction_key: 'census:213313',
          jurisdiction_kind: 'city',
          template_key: 'city-council',
          office_type_id: 'city-council',
          district_key: 'tiger:place:0200065',
          slug: 'ak-adak-city-city-council',
          seats: 3,
          body_size: 3,
        },
      ],
    });
    const base = clean.records[0];
    expect(base).toBeDefined();
    if (base === undefined) return;

    // Duplicate watch keys caught.
    const dupAudit = verifyOfficeWatchInvariants({
      records: [base, base],
      unresolvedMigrations: [],
    });
    expect(dupAudit.passed).toBe(false);
    expect(dupAudit.summary.duplicate_watch_keys).toBe(1);

    // Unbalanced slot count caught.
    const unbalancedAudit = verifyOfficeWatchInvariants({
      records: [{ ...base, sized_slots: 5 }],
      unresolvedMigrations: [],
    });
    expect(unbalancedAudit.passed).toBe(false);
    expect(unbalancedAudit.summary.slots_balanced).toBe(false);

    // Assigned placeholder caught.
    const placeholderAudit = verifyOfficeWatchInvariants({
      records: [
        {
          ...base,
          capacity_mode: 'placeholder',
          sized_slots: null,
          named_slots: [
            {
              kind: 'named',
              marker: 'H',
              person_key: 'ak:bad',
              seat_id: null,
              membership_scope: 'body_pool',
              since: null,
              term_end: null,
              term_ended_on: null,
              proof: base.proof,
              field_policy_ids: [...OFFICE_WATCH_FIELDS],
              routes: base.routes,
            },
          ],
        },
      ],
      unresolvedMigrations: [],
    });
    expect(placeholderAudit.passed).toBe(false);
    expect(placeholderAudit.summary.assigned_placeholders).toBe(1);
  });

  it('populates fieldProofsByOffice independently per field, excludes future winners from current slots, and derives transition/overdue keys', () => {
    const mayor = makeBaseOffice({
      source_key: 'vt-sample-mayor',
      slug: 'vt-sample-mayor',
      jurisdiction_key: 'census:500555',
      district_key: 'census:500555',
      office_type_id: 'mayor',
      title: 'Sample Mayor',
      seats: 1,
      body_size: 1,
      field_meta: {
        seats: {
          source_url: 'https://sample-town.example.invalid/charter',
          quote: 'One mayor',
          confidence: 'high',
          checked_at: '2026-12-29T12:00:00.000Z',
        },
      },
    });
    const ref = makeBaseRef({
      slug: mayor.slug,
      identity: `${mayor.jurisdiction_key}|mayor|${mayor.district_key}`,
      jurisdiction_key: mayor.jurisdiction_key,
      district_key: mayor.district_key,
      template_key: 'mayor',
      office_type_id: 'mayor',
      seats: 1,
      body_size: 1,
    });
    const incumbent: BOfficeholder = {
      source_key: 'holder:inc',
      office_key: mayor.slug,
      person_key: 'person:robin-shaw',
      seat_label: null,
      since: '2025-01-01',
      term_end: '2026-12-31',
      until: null,
      seat_up_next: null,
      term_limited: null,
      not_running: null,
      cash_on_hand_cents: null,
      cash_as_of: null,
      cash_source_url: null,
      field_meta: {
        person: {
          source_url: 'https://sample-town.example.invalid/officials',
          quote: 'Mayor Robin Shaw',
          confidence: 'high',
          checked_at: '2026-12-01T12:00:00.000Z',
        },
      },
    };
    const futureWinner: BOfficeholder = {
      ...incumbent,
      source_key: 'holder:next',
      person_key: 'person:alex-patel',
      since: '2027-01-01',
      term_end: '2031-01-01',
    };

    const watchInput = buildOfficeWatchInputFromStageRows({
      state: 'VT',
      now: '2026-12-29T12:00:00.000Z',
      today: '2026-12-29',
      offices: [mayor],
      officeRefs: [ref],
      officeholders: [incumbent, futureWinner],
    });
    expect(watchInput.transitionKeys?.has(mayor.slug)).toBe(true);
    const result = upsertOfficeWatch(watchInput);
    const record = result.records[0];
    expect(record).toBeDefined();
    expect(record?.signal).toBe('transition');
    expect(record?.named_slots).toHaveLength(1);
    expect(record?.named_slots[0]?.person_key).toBe('person:robin-shaw');

    const holderWatch = record?.field_watches.find((w) => w.field === 'holder');
    const existsWatch = record?.field_watches.find((w) => w.field === 'office_exists');
    expect(holderWatch?.proof.timestamps.seen_at).toBe('2026-12-01T12:00:00.000Z');
    expect(existsWatch?.proof.timestamps.seen_at).toBe('2026-12-29T12:00:00.000Z');
  });
});

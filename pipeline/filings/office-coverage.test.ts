import { describe, expect, it } from 'vitest';
import type {
  BDistrict,
  BElection,
  BFilingTrack,
  BJurisdiction,
  BOffice,
} from '@citizenrun/shared';
import type { CertificationRow } from '../stages/deadlines/certification.ts';
import { OFFICE_WATCH_FIELDS, upsertOfficeWatch } from '../stages/derive/office-watch.ts';
import type { OfficeWatchOfficeInput, OfficeWatchRecord } from '../stages/derive/office-watch.ts';
import type { OfficeRefRow } from '../stages/shared/office-ref.ts';
import type { TableAdapterConfig } from './adapters/table/config.ts';
import {
  COVERAGE_TRACK_KINDS,
  buildOfficeCoverage,
  buildOfficeCoverageInputFromStageRows,
  evaluateTrackHourlyWindow,
  planOfficeCoverage,
  tableConfigToRegistryEntry,
  verifyOfficeCoverageInvariants,
} from './office-coverage.ts';
import type {
  CoverageContestInput,
  CoverageTrackInput,
  FilingRegistryEntryInput,
} from './office-coverage.ts';

const NOW = '2027-01-10T15:00:00.000Z';
const TODAY = '2027-01-10';
const HASH_A = 'a'.repeat(64);

function makeWatch(
  office: OfficeWatchOfficeInput,
  extra: {
    readonly appointments?: Parameters<typeof upsertOfficeWatch>[0]['appointments'];
    readonly previousRecords?: readonly OfficeWatchRecord[];
  } = {},
): {
  readonly record: OfficeWatchRecord;
  readonly migrations: ReturnType<typeof upsertOfficeWatch>['unresolvedMigrations'];
} {
  const result = upsertOfficeWatch({
    now: NOW,
    today: TODAY,
    offices: [office],
    appointments: extra.appointments,
    previousRecords: extra.previousRecords,
  });
  const record = result.records.find((item) => item.lifecycle === 'active') ?? result.records[0];
  if (record === undefined) {
    throw new Error('expected watch record');
  }
  return { record, migrations: result.unresolvedMigrations };
}

describe('evaluateTrackHourlyWindow', () => {
  it('evaluates earliest opening minus 1 local day through latest close plus 7 local days and never invents an opening date', () => {
    const missingOpen = evaluateTrackHourlyWindow(
      {
        opens_on: null,
        opening_basis: 'not_set_by_law',
        closes_on: '2027-08-06',
        petition_opens: null,
        petition_due: null,
        track_kind: 'general',
      },
      '2027-08-05',
    );
    expect(missingOpen.earliest_known_opening).toBeNull();
    expect(missingOpen.hourly_window_start).toBeNull();
    expect(missingOpen.hourly_window_end).toBeNull();
    expect(missingOpen.in_hourly_window).toBe(false);
    expect(missingOpen.unknown_opening).toBe(true);

    // Exact boundary check: opens 2027-01-15, closes 2027-01-29 => [2027-01-14, 2027-02-05].
    const beforeLead = evaluateTrackHourlyWindow(
      { opens_on: '2027-01-15', closes_on: '2027-01-29', track_kind: 'general' },
      '2027-01-13',
    );
    expect(beforeLead.in_hourly_window).toBe(false);
    expect(beforeLead.hourly_window_start).toBe('2027-01-14');
    expect(beforeLead.hourly_window_end).toBe('2027-02-05');

    const onLeadDay = evaluateTrackHourlyWindow(
      { opens_on: '2027-01-15', closes_on: '2027-01-29', track_kind: 'general' },
      '2027-01-14',
    );
    expect(onLeadDay.in_hourly_window).toBe(true);

    const onGraceEnd = evaluateTrackHourlyWindow(
      { opens_on: '2027-01-15', closes_on: '2027-01-29', track_kind: 'general' },
      '2027-02-05',
    );
    expect(onGraceEnd.in_hourly_window).toBe(true);

    const afterGrace = evaluateTrackHourlyWindow(
      { opens_on: '2027-01-15', closes_on: '2027-01-29', track_kind: 'general' },
      '2027-02-06',
    );
    expect(afterGrace.in_hourly_window).toBe(false);

    // Earlier petition opening expands the hourly window start to petition_opens - 1 day.
    const petitionEarlier = evaluateTrackHourlyWindow(
      {
        opens_on: '2027-01-11',
        closes_on: '2027-01-19',
        petition_opens: '2027-01-05',
        petition_due: '2027-01-19',
        track_kind: 'special',
      },
      '2027-01-04',
    );
    expect(petitionEarlier.earliest_known_opening).toBe('2027-01-05');
    expect(petitionEarlier.hourly_window_start).toBe('2027-01-04');
    expect(petitionEarlier.in_hourly_window).toBe(true);

    // Implausible inverted dates never become hourly eligible.
    const inverted = evaluateTrackHourlyWindow(
      { opens_on: '2027-03-10', closes_on: '2027-03-01', track_kind: 'general' },
      '2027-03-05',
    );
    expect(inverted.date_anomaly).toBe(true);
    expect(inverted.in_hourly_window).toBe(false);
  });
});

describe('office contest and track coverage binding', () => {
  it('distinguishes at-large pools, numbered divisions, and unresolved placeholder pools', () => {
    const numbered = makeWatch({
      state: 'IL',
      jurisdiction_key: 'census:170001',
      jurisdiction_kind: 'city',
      template_key: 'city-council-ward',
      office_type_id: 'city-council',
      district_key: 'ward:170001:3',
      slug: 'il-springfield-city-council-ward-3',
      seats: 1,
      body_size: 10,
    }).record;

    const atLarge = makeWatch({
      state: 'IL',
      jurisdiction_key: 'census:171111',
      jurisdiction_kind: 'school_district',
      template_key: 'school-board',
      office_type_id: 'school-board',
      district_key: 'tiger:unsd:1708730',
      slug: 'il-carlinville-community-unit-school-district-1-board-of-education',
      seats: 7,
      body_size: 7,
      elected_in_part: true,
    }).record;

    const placeholder = makeWatch({
      state: 'IL',
      jurisdiction_key: 'census:172222',
      jurisdiction_kind: 'special_district',
      template_key: 'library-board',
      office_type_id: 'library-board',
      district_key: 'special:172222',
      slug: 'il-example-library-district-board',
      placeholder: true,
      seat_count_known: false,
      seats: null,
    }).record;

    const result = buildOfficeCoverage({
      now: NOW,
      localDay: '2027-01-10',
      watchRecords: [numbered, atLarge, placeholder],
      officeMeta: [
        {
          office_lookup: 'il-springfield-city-council-ward-3',
          title: 'Springfield City Council Ward 3',
          jurisdiction_kind: 'city',
          county_geoid: '17167',
          seats_up_next: 1,
        },
        {
          office_lookup: 'il-carlinville-community-unit-school-district-1-board-of-education',
          title: 'Carlinville CUSD 1 Board of Education',
          jurisdiction_kind: 'school_district',
          county_geoid: '17117',
          seats_up_next: 4,
          vote_limit: 4,
        },
        {
          office_lookup: 'il-example-library-district-board',
          title: 'Example Library District Board',
          jurisdiction_kind: 'special_district',
          county_geoid: '17117',
        },
      ],
      contests: [
        {
          source_key: 'el-ward-3-2027',
          office_lookup: 'il-springfield-city-council-ward-3',
          election_date: '2027-04-06',
          kind: 'general',
          seats_up: 1,
        },
        {
          source_key: 'el-carlinville-2027',
          office_lookup: 'il-carlinville-community-unit-school-district-1-board-of-education',
          election_date: '2027-04-06',
          kind: 'general',
          seats_up: 4,
          vote_limit: 4,
        },
        {
          source_key: 'fixture-el-placeholder-2027',
          office_lookup: 'il-example-library-district-board',
          election_date: '2027-04-06',
          kind: 'general',
          seats_up: 3,
        },
      ],
    });

    const numberedRec = planOfficeCoverage(result, 'il-springfield-city-council-ward-3');
    const atLargeRec = planOfficeCoverage(
      result,
      'il-carlinville-community-unit-school-district-1-board-of-education',
    );
    const placeholderRec = planOfficeCoverage(result, 'il-example-library-district-board');

    expect(numberedRec?.seat_structure).toBe('numbered_division');
    expect(numberedRec?.contests[0]?.seats_up).toBe(1);
    expect(numberedRec?.contests[0]?.vote_limit).toBeNull();

    expect(atLargeRec?.seat_structure).toBe('at_large_pool');
    expect(atLargeRec?.contests[0]?.seats_up).toBe(4);
    expect(atLargeRec?.contests[0]?.vote_limit).toBe(4);

    expect(placeholderRec?.seat_structure).toBe('unresolved_pool');
    expect(placeholderRec?.contests[0]?.seats_up).toBeNull();
    expect(placeholderRec?.contests[0]?.vote_limit).toBeNull();
    expect(placeholderRec?.keep_discovery_active).toBe(true);
    expect(placeholderRec?.permit_automatic_placement).toBe(false);

    expect(verifyOfficeCoverageInvariants(result).passed).toBe(true);
  });

  it('preserves primary, general, runoff, special, write-in, independent, petition, and retention tracks independently across one cycle', () => {
    const legislativeWatch = makeWatch({
      state: 'CO',
      jurisdiction_key: 'state:CO',
      jurisdiction_kind: 'state',
      template_key: 'state-house',
      office_type_id: 'state-house',
      district_key: 'tiger:sldl:08001',
      slug: 'co-house-district-1',
      seats: 1,
    }).record;

    const judicialWatch = makeWatch({
      state: 'CO',
      jurisdiction_key: 'state:CO',
      jurisdiction_kind: 'state',
      template_key: 'supreme-court',
      office_type_id: 'supreme-court',
      district_key: 'state:CO',
      slug: 'co-supreme-court-justice',
      seats: 1,
    }).record;

    const contests: CoverageContestInput[] = [
      {
        source_key: 'fixture-co-hd1-2028-prim-dem',
        office_lookup: 'co-house-district-1',
        election_date: '2028-06-27',
        kind: 'primary',
        party: 'democratic',
      },
      {
        source_key: 'fixture-co-hd1-2028-prim-rep',
        office_lookup: 'co-house-district-1',
        election_date: '2028-06-27',
        kind: 'primary',
        party: 'republican',
      },
      {
        source_key: 'fixture-co-hd1-2028-runoff',
        office_lookup: 'co-house-district-1',
        election_date: '2028-07-25',
        kind: 'primary_runoff',
        party: 'democratic',
      },
      {
        source_key: 'co-hd1-2028-gen',
        office_lookup: 'co-house-district-1',
        election_date: '2028-11-07',
        kind: 'general',
      },
      {
        source_key: 'co-hd1-2027-reg-superseded',
        office_lookup: 'co-house-district-1',
        election_date: '2027-11-02',
        kind: 'general',
      },
      {
        source_key: 'co-sc-2028-ret',
        office_lookup: 'co-supreme-court-justice',
        election_date: '2028-11-07',
        kind: 'retention',
      },
    ];

    const tracks: CoverageTrackInput[] = [
      {
        source_key: 'tr-dem-primary',
        election_key: 'fixture-co-hd1-2028-prim-dem',
        track: 'party_primary',
        opens_on: '2028-01-03',
        closes_on: '2028-03-21',
        petition_opens: '2028-01-03',
        petition_due: '2028-03-21',
      },
      {
        source_key: 'tr-dem-writein',
        election_key: 'fixture-co-hd1-2028-prim-dem',
        track: 'write_in',
        opens_on: null,
        closes_on: '2028-04-21',
      },
      {
        source_key: 'tr-rep-primary',
        election_key: 'fixture-co-hd1-2028-prim-rep',
        track: 'party_primary',
        opens_on: '2028-01-03',
        closes_on: '2028-03-21',
      },
      {
        source_key: 'tr-runoff',
        election_key: 'fixture-co-hd1-2028-runoff',
        track: 'party_primary',
        opens_on: '2028-06-28',
        closes_on: '2028-07-05',
      },
      {
        source_key: 'tr-gen-nonpartisan',
        election_key: 'co-hd1-2028-gen',
        track: 'nonpartisan',
        opens_on: '2028-05-01',
        closes_on: '2028-07-13',
      },
      {
        source_key: 'tr-gen-ind',
        election_key: 'co-hd1-2028-gen',
        track: 'independent',
        opens_on: '2028-05-18',
        closes_on: '2028-07-13',
        petition_opens: '2028-05-18',
        petition_due: '2028-07-13',
      },
      {
        source_key: 'tr-gen-writein',
        election_key: 'co-hd1-2028-gen',
        track: 'write_in',
        opens_on: null,
        closes_on: '2028-07-20',
      },
      {
        source_key: 'tr-ret',
        election_key: 'co-sc-2028-ret',
        track: 'incumbent',
        opens_on: '2028-05-01',
        closes_on: '2028-08-07',
      },
    ];

    const result = buildOfficeCoverage({
      now: '2028-01-02T15:00:00.000Z',
      localDay: '2028-01-02',
      watchRecords: [legislativeWatch, judicialWatch],
      contests,
      tracks,
      specialOrders: [
        {
          source_key: 'co-hd1-special-writ',
          office_lookup: 'co-house-district-1',
          election_date: '2027-06-15',
          kind: 'special',
          supersedes_election_key: 'co-hd1-2027-reg-superseded',
          opens_on: '2027-04-01',
          closes_on: '2027-04-20',
          source_url: 'https://www.sos.state.co.us/pubs/elections/special2027.html',
          citation: 'Governor Special Writ 2027-01',
        },
      ],
    });

    const houseRec = planOfficeCoverage(result, 'co-house-district-1');
    const courtRec = planOfficeCoverage(result, 'co-supreme-court-justice');

    expect(houseRec).not.toBeNull();
    expect(courtRec).not.toBeNull();
    expect(courtRec?.authority).toBe('court');

    // Special writ superseded ONLY co-hd1-2027-reg-superseded, leaving 2028 primary/general untouched.
    const superseded = houseRec?.contests.find(
      (c) => c.election_key === 'co-hd1-2027-reg-superseded',
    );
    expect(superseded?.election_date).toBe('2027-06-15');
    expect(superseded?.election_kind).toBe('special');
    expect(superseded?.special_order_applied).toBe(true);
    expect(superseded?.tracks[0]?.superseded_by_special).toBe(true);

    const regularGen = houseRec?.contests.find((c) => c.election_key === 'co-hd1-2028-gen');
    expect(regularGen?.election_date).toBe('2028-11-07');
    expect(regularGen?.special_order_applied).toBe(false);

    // Every one of the 8 track kinds is preserved independently across the two offices.
    const observedTrackKinds = new Set([
      ...(houseRec?.reconciliation.track.present_track_kinds ?? []),
      ...(courtRec?.reconciliation.track.present_track_kinds ?? []),
    ]);
    for (const kind of COVERAGE_TRACK_KINDS) {
      expect(observedTrackKinds.has(kind)).toBe(true);
    }

    // Both Democratic and Republican primaries on 2028-06-27 survive separately.
    const primaryContests =
      houseRec?.contests.filter((c) => c.election_date === '2028-06-27') ?? [];
    expect(primaryContests).toHaveLength(2);
    expect(primaryContests.map((c) => c.party_track)).toEqual(['democratic', 'republican']);
    expect(houseRec?.reconciliation.track.same_date_multi_track_dates).toContain('2028-06-27');
    expect(houseRec?.reconciliation.track.same_date_multi_track_dates).toContain('2028-11-07');

    // On 2028-01-02 (opens_on 2028-01-03 minus 1 day), hourly window is active.
    expect(houseRec?.in_hourly_window).toBe(true);
    expect(verifyOfficeCoverageInvariants(result).passed).toBe(true);
  });

  it('never delays daily discovery when opening date is missing, calendar is unknown, or no adapter exists', () => {
    const noOpeningWatch = makeWatch({
      state: 'AK',
      jurisdiction_key: 'census:020010',
      jurisdiction_kind: 'city',
      template_key: 'city-council',
      office_type_id: 'city-council',
      district_key: 'tiger:place:0200100',
      slug: 'ak-adak-city-council',
      seats: 7,
    }).record;

    const unknownCalWatch = makeWatch({
      state: 'WA',
      jurisdiction_key: 'census:536700',
      jurisdiction_kind: 'city',
      template_key: 'mayor',
      office_type_id: 'mayor',
      district_key: 'tiger:place:5367000',
      slug: 'wa-spokane-city-mayor',
      seats: 1,
    }).record;

    const noAdapterWatch = makeWatch({
      state: 'AL',
      jurisdiction_key: 'census:010700',
      jurisdiction_kind: 'city',
      template_key: 'mayor',
      office_type_id: 'mayor',
      district_key: 'tiger:place:0107000',
      slug: 'al-phenix-city-mayor',
      seats: 1,
    }).record;

    const result = buildOfficeCoverage({
      now: '2027-08-05T14:00:00.000Z',
      localDay: '2027-08-05',
      watchRecords: [noOpeningWatch, unknownCalWatch, noAdapterWatch],
      contests: [
        {
          source_key: 'ak-adak-2027-gen',
          office_lookup: 'ak-adak-city-council',
          election_date: '2027-10-05',
          kind: 'general',
        },
        {
          source_key: 'fixture-al-phenix-2029-gen',
          office_lookup: 'al-phenix-city-mayor',
          election_date: '2029-08-28',
          kind: 'general',
        },
      ],
      tracks: [
        {
          source_key: 'ak-adak-nonpartisan',
          election_key: 'ak-adak-2027-gen',
          track: 'nonpartisan',
          opens_on: null,
          opening_basis: 'not_set_by_law',
          closes_on: '2027-08-06',
        },
        {
          source_key: 'ak-adak-writein',
          election_key: 'ak-adak-2027-gen',
          track: 'write_in',
          opens_on: null,
          opening_basis: 'not_set_by_law',
          closes_on: '2027-09-30',
        },
        {
          source_key: 'al-phenix-nonpartisan',
          election_key: 'fixture-al-phenix-2029-gen',
          track: 'nonpartisan',
          opens_on: '2029-06-12',
          closes_on: '2029-06-26',
        },
      ],
      earlyRegistrations: [
        {
          authority: 'wa-pdc',
          cycle: '2027',
          candidacy_id: 'WA-SPK-001',
          office_lookup: 'wa-spokane-city-mayor',
          registered_on: '2026-11-10',
          source_url: 'https://data.wa.gov/d/3h9x-7bvm',
        },
        {
          authority: 'wa-pdc',
          cycle: '2027',
          candidacy_id: 'WA-SPK-002',
          office_lookup: 'wa-spokane-city-mayor',
          registered_on: '2026-12-01',
          source_url: 'https://data.wa.gov/d/3h9x-7bvm',
        },
      ],
    });

    // Missing opening date: even 1 day before close, NEVER invents opening date; stays daily.
    const akRec = planOfficeCoverage(result, 'ak-adak-city-council');
    expect(akRec?.unknown_opening).toBe(true);
    expect(akRec?.in_hourly_window).toBe(false);
    expect(akRec?.hourly_poll_eligible).toBe(false);
    expect(akRec?.keep_discovery_active).toBe(true);
    expect(akRec?.contests[0]?.tracks).toHaveLength(2);
    expect(
      akRec?.contests[0]?.tracks.every((t) => t.opens_on === null && !t.in_hourly_window),
    ).toBe(true);

    // Unknown calendar (Spokane Mayor): retains both early registrations and stays in daily discovery.
    const waRec = planOfficeCoverage(result, 'wa-spokane-city-mayor');
    expect(waRec?.unknown_calendar).toBe(true);
    expect(waRec?.coverage_status).toBe('unknown_calendar');
    expect(waRec?.early_registrations).toHaveLength(2);
    expect(waRec?.keep_discovery_active).toBe(true);

    // Missing adapter (Phenix City AL): stays assigned for daily discovery instead of dropped.
    const alRec = planOfficeCoverage(result, 'al-phenix-city-mayor');
    expect(alRec?.coverage_status).toBe('missing_adapter');
    expect(alRec?.keep_discovery_active).toBe(true);

    // All three offices have active daily discovery work items.
    expect(result.discoveryWork).toHaveLength(3);
    expect(result.discoveryWork.every((work) => work.cadence === 'daily')).toBe(true);
    expect(
      result.discoveryWork.find((work) => work.slug === 'al-phenix-city-mayor')?.reasons,
    ).toContain('missing_adapter');
    expect(
      result.discoveryWork.find((work) => work.slug === 'wa-spokane-city-mayor')?.reasons,
    ).toContain('unknown_calendar');
    expect(
      result.discoveryWork.find((work) => work.slug === 'ak-adak-city-council')?.reasons,
    ).toContain('unknown_opening_date');

    expect(verifyOfficeCoverageInvariants(result).passed).toBe(true);
  });

  it('holds old-vintage contests separately on redistricting and map-vintage changes while keeping discovery active', () => {
    const oldWatch = makeWatch({
      state: 'TX',
      jurisdiction_key: 'census:481900',
      jurisdiction_kind: 'city',
      template_key: 'city-council-district',
      office_type_id: 'city-council',
      district_key: 'ward:481900:4',
      map_vintage: '2022-plan',
      slug: 'tx-dallas-city-council-district-4',
      seats: 1,
    }).record;

    const updated = upsertOfficeWatch({
      now: '2027-01-12T12:00:00.000Z',
      today: '2027-01-12',
      previousRecords: [oldWatch],
      offices: [
        {
          state: 'TX',
          jurisdiction_key: 'census:481900',
          jurisdiction_kind: 'city',
          template_key: 'city-council-district',
          office_type_id: 'city-council',
          district_key: 'ward:481900:4',
          map_vintage: '2027-redistrict',
          slug: 'tx-dallas-city-council-district-4',
          seats: 1,
        },
      ],
    });
    const activeNewWatch = updated.records.find(
      (record) =>
        record.lifecycle === 'active' && record.identity.map_vintage === '2027-redistrict',
    );
    expect(activeNewWatch).toBeDefined();

    const result = buildOfficeCoverage({
      now: '2027-01-15T12:00:00.000Z',
      localDay: '2027-01-15',
      watchRecords: activeNewWatch !== undefined ? [activeNewWatch] : [],
      unresolvedMigrations: updated.unresolvedMigrations,
      contests: [
        {
          source_key: 'tx-dallas-d4-old-map-2027',
          office_lookup: activeNewWatch?.watch_key ?? '',
          election_date: '2027-05-01',
          kind: 'general',
          effective_map_vintage: '2022-plan',
        },
        {
          source_key: 'tx-dallas-d4-new-map-2027',
          office_lookup: activeNewWatch?.watch_key ?? '',
          election_date: '2027-05-01',
          kind: 'general',
          effective_map_vintage: '2027-redistrict',
        },
      ],
      registryEntries: [
        {
          id: 'tx-dallas-clerk-2027',
          state: 'TX',
          method: 'single_file',
          conditional: true,
          address: 'https://dallascityhall.com/elections/2027-candidates.csv',
          jurisdiction_key: 'census:481900',
          office_types: ['city-council'],
          election_dates: ['2027-05-01'],
          reviewed_contest_parser: true,
        },
      ],
    });

    const rec = result.records[0];
    expect(rec?.map_rebind_required).toBe(true);
    expect(rec?.coverage_status).toBe('map_rebind_hold');
    expect(rec?.has_verified_seat_coverage).toBe(false);
    expect(rec?.historical_map_contests).toHaveLength(1);
    expect(rec?.historical_map_contests[0]?.election_key).toBe('tx-dallas-d4-old-map-2027');
    expect(rec?.historical_map_contests[0]?.historical_boundary_hold).toBe(true);
    expect(rec?.contests).toHaveLength(1);
    expect(rec?.contests[0]?.election_key).toBe('tx-dallas-d4-new-map-2027');
    expect(rec?.keep_discovery_active).toBe(true);
    expect(result.discoveryWork[0]?.reasons).toContain('map_vintage_rebind_required');

    expect(verifyOfficeCoverageInvariants(result).passed).toBe(true);
  });

  it('enforces multi-county geography scope and preserves two filing lists sharing one date', () => {
    const longboatKey = makeWatch({
      state: 'FL',
      jurisdiction_key: 'census:124263',
      jurisdiction_kind: 'city',
      template_key: 'city-council',
      office_type_id: 'city-council',
      district_key: 'tiger:place:1241150',
      slug: 'fl-longboat-key-town-city-council',
      seats: 7,
    }).record;

    const manateeAdapter: FilingRegistryEntryInput = {
      id: 'fl-manatee-soe-longboat-key-2027',
      state: 'FL',
      method: 'single_file',
      conditional: true,
      address:
        'https://www.voterfocus.com/CampaignFinance/export.php?op=candidates&county=manatee&election=224',
      jurisdiction_key: 'census:124263',
      covered_county_geoids: ['12081'],
      office_types: ['city-council'],
      election_dates: ['2027-03-09'],
      reviewed_contest_parser: true,
      is_table_adapter: true,
    };

    const sarasotaAdapter: FilingRegistryEntryInput = {
      id: 'fl-sarasota-soe-longboat-key-2027',
      state: 'FL',
      method: 'single_file',
      conditional: true,
      address:
        'https://www.voterfocus.com/CampaignFinance/export.php?op=candidates&county=sarasota&election=154',
      jurisdiction_key: 'census:124263',
      covered_county_geoids: ['12115'],
      office_types: ['city-council'],
      election_dates: ['2027-03-09'],
      reviewed_contest_parser: true,
      is_table_adapter: true,
    };

    const baseInput = {
      now: '2027-01-12T15:00:00.000Z',
      localDay: '2027-01-12',
      watchRecords: [longboatKey],
      officeMeta: [
        {
          office_lookup: 'fl-longboat-key-town-city-council',
          title: 'Longboat Key Town Commission',
          jurisdiction_kind: 'city' as const,
          county_geoids: ['12081', '12115'],
          unit_adapter_ids: [
            'fl-manatee-soe-longboat-key-2027',
            'fl-sarasota-soe-longboat-key-2027',
          ],
        },
      ],
      contests: [
        {
          source_key: 'fl-lbk-2027-gen',
          office_lookup: 'fl-longboat-key-town-city-council',
          election_date: '2027-03-09',
          kind: 'general' as const,
        },
      ],
      tracks: [
        {
          source_key: 'fl-lbk-2027-track',
          election_key: 'fl-lbk-2027-gen',
          track: 'nonpartisan' as const,
          opens_on: '2027-01-11',
          closes_on: '2027-01-15',
        },
      ],
    };

    // Case A: only Manatee County adapter present -> partial county coverage, NEVER full coverage.
    const partial = buildOfficeCoverage({
      ...baseInput,
      registryEntries: [manateeAdapter],
    });
    const partialRec = planOfficeCoverage(partial, 'fl-longboat-key-town-city-council');
    expect(partialRec?.multi_county).toBe(true);
    expect(partialRec?.covered_county_geoids).toEqual(['12081']);
    expect(partialRec?.missing_county_geoids).toEqual(['12115']);
    expect(partialRec?.coverage_status).toBe('partial_county_coverage');
    expect(partialRec?.has_verified_seat_coverage).toBe(false);
    expect(partial.discoveryWork[0]?.missing_county_geoids).toEqual(['12115']);
    expect(verifyOfficeCoverageInvariants(partial).passed).toBe(true);

    // Case B: both Manatee and Sarasota adapters present -> full multi-county coverage AND both
    // filing lists sharing 2027-03-09 are preserved independently.
    const full = buildOfficeCoverage({
      ...baseInput,
      registryEntries: [manateeAdapter, sarasotaAdapter],
    });
    const fullRec = planOfficeCoverage(full, 'fl-longboat-key-town-city-council');
    expect(fullRec?.covered_county_geoids).toEqual(['12081', '12115']);
    expect(fullRec?.missing_county_geoids).toEqual([]);
    expect(fullRec?.coverage_status).toBe('covered');
    expect(fullRec?.has_verified_seat_coverage).toBe(true);
    expect(fullRec?.verified_adapters).toEqual([
      'fl-manatee-soe-longboat-key-2027',
      'fl-sarasota-soe-longboat-key-2027',
    ]);
    expect(fullRec?.contests[0]?.matched_adapter_ids).toEqual([
      'fl-manatee-soe-longboat-key-2027',
      'fl-sarasota-soe-longboat-key-2027',
    ]);
    expect(fullRec?.reconciliation.track.same_date_multi_list_dates).toEqual(['2027-03-09']);
    expect(fullRec?.hourly_poll_eligible).toBe(true);
    expect(full.discoveryWork[0]?.cadence).toBe('hourly');
    expect(verifyOfficeCoverageInvariants(full).passed).toBe(true);
  });

  it('rejects inherited-county single-city configs for other units and separates Adair official recaps from association leads', () => {
    const esteroCouncil = makeWatch({
      state: 'FL',
      jurisdiction_key: 'census:244716',
      jurisdiction_kind: 'city',
      template_key: 'city-council',
      office_type_id: 'city-council',
      district_key: 'tiger:place:1221150',
      slug: 'fl-estero-village-city-council',
      seats: 7,
    }).record;

    const fortMyersCouncil = makeWatch({
      state: 'FL',
      jurisdiction_key: 'census:244999',
      jurisdiction_kind: 'city',
      template_key: 'city-council',
      office_type_id: 'city-council',
      district_key: 'tiger:place:1224125',
      slug: 'fl-fort-myers-city-council',
      seats: 6,
    }).record;

    const adairSurveyor = makeWatch({
      state: 'KY',
      jurisdiction_key: 'county:21001',
      jurisdiction_kind: 'county',
      template_key: 'county-surveyor',
      office_type_id: 'county-surveyor',
      district_key: 'tiger:county:21001',
      slug: 'ky-adair-county-surveyor',
      seats: 1,
    }).record;

    const adairColumbiaMayor = makeWatch({
      state: 'KY',
      jurisdiction_key: 'census:193398',
      jurisdiction_kind: 'city',
      template_key: 'mayor',
      office_type_id: 'mayor',
      district_key: 'tiger:place:2116750',
      slug: 'ky-columbia-city-mayor',
      seats: 1,
    }).record;

    const result = buildOfficeCoverage({
      now: NOW,
      localDay: TODAY,
      watchRecords: [esteroCouncil, fortMyersCouncil, adairSurveyor, adairColumbiaMayor],
      officeMeta: [
        {
          office_lookup: 'fl-estero-village-city-council',
          title: 'Estero Village Council',
          jurisdiction_kind: 'city',
          parent_jurisdiction_key: 'county:12071',
          county_geoid: '12071',
        },
        {
          office_lookup: 'fl-fort-myers-city-council',
          title: 'Fort Myers City Council',
          jurisdiction_kind: 'city',
          parent_jurisdiction_key: 'county:12071',
          county_geoid: '12071',
        },
        {
          office_lookup: 'ky-adair-county-surveyor',
          title: 'Adair County Surveyor',
          jurisdiction_kind: 'county',
          county_geoid: '21001',
        },
        {
          office_lookup: 'ky-columbia-city-mayor',
          title: 'Columbia City Mayor',
          jurisdiction_kind: 'city',
          parent_jurisdiction_key: 'county:21001',
          county_geoid: '21001',
        },
      ],
      contests: [
        {
          source_key: 'fl-estero-2027',
          office_lookup: 'fl-estero-village-city-council',
          election_date: '2027-03-02',
          kind: 'general',
        },
        {
          source_key: 'fixture-fl-fort-myers-2027',
          office_lookup: 'fl-fort-myers-city-council',
          election_date: '2027-03-02',
          kind: 'general',
        },
        {
          source_key: 'ky-adair-surveyor-2030',
          office_lookup: 'ky-adair-county-surveyor',
          election_date: '2030-11-05',
          kind: 'general',
        },
        {
          source_key: 'fixture-ky-columbia-mayor-2030',
          office_lookup: 'ky-columbia-city-mayor',
          election_date: '2030-11-05',
          kind: 'general',
        },
      ],
      registryEntries: [
        // Inherited Lee County config scoped strictly to Estero village.
        {
          id: 'fl-lee-soe-estero-2027',
          state: 'FL',
          method: 'single_file',
          conditional: false,
          address:
            'https://www.voterfocus.com/CampaignFinance/export.php?op=candidates&county=lee&election=38',
          jurisdiction_key: 'census:244716',
          inherited_from_county_key: 'county:12071',
          single_city_only: true,
          covered_county_geoids: ['12071'],
          office_types: ['city-council'],
          election_dates: ['2027-03-02'],
          reviewed_contest_parser: true,
          is_table_adapter: true,
        },
        // Unverified statewide FL adapter: must NOT claim seat coverage for Fort Myers.
        {
          id: 'fl-elections',
          state: 'FL',
          method: 'fragmented',
          conditional: false,
          address: 'https://dos.elections.myflorida.com/candidates/downloadcanlist.asp',
          covers_local_offices: false,
          reviewed_contest_parser: false,
        },
        // Inherited Adair County config covering only Columbia city.
        {
          id: 'ky-adair-columbia-city-only',
          state: 'KY',
          method: 'single_file',
          conditional: false,
          address: 'https://adaircountyclerk.ky.gov/columbia-mayor.csv',
          jurisdiction_key: 'census:193398',
          inherited_from_county_key: 'county:21001',
          single_city_only: true,
          covered_county_geoids: ['21001'],
          office_types: ['mayor'],
          election_dates: ['2030-11-05'],
          reviewed_contest_parser: true,
        },
        // Official Adair County recap covering Surveyor (4,791 votes) where association file omits it.
        {
          id: 'ky-adair-official-recap',
          state: 'KY',
          method: 'single_file',
          conditional: false,
          address:
            'https://elect.ky.gov/results/2020-2029/2026ElectionReports/GeneralRecaps/Adair.pdf',
          jurisdiction_key: 'county:21001',
          covered_county_geoids: ['21001'],
          office_types: ['county-surveyor', 'county-clerk'],
          reviewed_contest_parser: true,
          source_priority: 'official_recap',
        },
        // Association lead: kept separate and NEVER establishes verified seat coverage.
        {
          id: 'ky-kaco-association-lead',
          state: 'KY',
          method: 'single_file',
          conditional: false,
          address: 'https://www.kaco.org/county-information/county-officials-directory/',
          jurisdiction_key: 'county:21001',
          covered_county_geoids: ['21001'],
          office_types: ['county-clerk'],
          reviewed_contest_parser: true,
          source_priority: 'association_lead',
        },
      ],
    });

    const esteroRec = planOfficeCoverage(result, 'fl-estero-village-city-council');
    const fortMyersRec = planOfficeCoverage(result, 'fl-fort-myers-city-council');
    const surveyorRec = planOfficeCoverage(result, 'ky-adair-county-surveyor');
    const columbiaRec = planOfficeCoverage(result, 'ky-columbia-city-mayor');

    // Estero IS covered by its own config.
    expect(esteroRec?.has_verified_seat_coverage).toBe(true);
    expect(esteroRec?.verified_adapters).toEqual(['fl-lee-soe-estero-2027']);

    // Fort Myers in the SAME county is NOT covered by Estero's config OR by unverified fl-elections.
    expect(fortMyersRec?.has_verified_seat_coverage).toBe(false);
    expect(fortMyersRec?.rejected_inherited_county_adapters).toEqual(['fl-lee-soe-estero-2027']);
    expect(fortMyersRec?.scope_review_adapters).toEqual(['fl-elections']);
    expect(fortMyersRec?.coverage_status).toBe('scope_review');
    expect(fortMyersRec?.keep_discovery_active).toBe(true);

    // Adair County Surveyor rejects Columbia's single-city config, keeps official recap verified,
    // and keeps association lead separate without claiming coverage.
    expect(surveyorRec?.rejected_inherited_county_adapters).toEqual([
      'ky-adair-columbia-city-only',
    ]);
    expect(surveyorRec?.official_recap_sources).toEqual(['ky-adair-official-recap']);
    expect(surveyorRec?.association_lead_sources).toEqual(['ky-kaco-association-lead']);
    expect(surveyorRec?.verified_adapters).toEqual(['ky-adair-official-recap']);
    expect(
      surveyorRec?.adapter_evaluations.find((ev) => ev.adapter_id === 'ky-kaco-association-lead')
        ?.counts_as_seat_coverage,
    ).toBe(false);

    // Columbia City Mayor IS covered by its own city config.
    expect(columbiaRec?.has_verified_seat_coverage).toBe(true);
    expect(columbiaRec?.verified_adapters).toEqual(['ky-adair-columbia-city-only']);

    expect(verifyOfficeCoverageInvariants(result).passed).toBe(true);
  });

  it('enforces NC campaign-money field and finance-adapter exclusion while keeping nc-sbe candidate list eligible', () => {
    const ncWatch = makeWatch({
      state: 'NC',
      jurisdiction_key: 'county:37183',
      jurisdiction_kind: 'county',
      template_key: 'county-commission',
      office_type_id: 'county-commission',
      district_key: 'tiger:county:37183',
      slug: 'nc-wake-county-commission-district-1',
      seats: 1,
    }).record;

    const result = buildOfficeCoverage({
      now: '2027-12-10T15:00:00.000Z',
      localDay: '2027-12-10',
      watchRecords: [ncWatch],
      officeMeta: [
        {
          office_lookup: 'nc-wake-county-commission-district-1',
          title: 'Wake County Board of Commissioners District 1',
          jurisdiction_kind: 'county',
          county_geoid: '37183',
        },
      ],
      contests: [
        {
          source_key: 'fixture-nc-wake-2028-prim',
          office_lookup: 'nc-wake-county-commission-district-1',
          election_date: '2028-03-07',
          kind: 'primary',
          party: 'democratic',
        },
      ],
      tracks: [
        {
          source_key: 'nc-wake-2028-prim-track',
          election_key: 'fixture-nc-wake-2028-prim',
          track: 'party_primary',
          opens_on: '2027-12-06',
          closes_on: '2027-12-17',
        },
      ],
      registryEntries: [
        {
          id: 'nc-sbe',
          state: 'NC',
          method: 'single_file',
          conditional: true,
          address: 'https://www.ncsbe.gov/results-data/candidate-lists',
          covers_local_offices: true,
          office_types: ['county-commission'],
          reviewed_contest_parser: true,
        },
        {
          id: 'nc-committee-finance',
          state: 'NC',
          method: 'single_file',
          conditional: true,
          address: 'https://cf.ncsbe.gov/CFOrgLkup/',
          covers_local_offices: true,
          office_types: ['county-commission'],
          reviewed_contest_parser: true,
          is_finance_registration: true,
        },
      ],
    });

    const ncRec = planOfficeCoverage(result, 'nc-wake-county-commission-district-1');
    expect(ncRec?.field_policies).toHaveLength(OFFICE_WATCH_FIELDS.length);
    const moneyField = ncRec?.field_policies.find((f) => f.field === 'campaign_money');
    expect(moneyField?.action).toBe('exclude');
    expect(moneyField?.exclusion_reason).not.toBeNull();
    expect(ncRec?.excluded_adapters).toEqual(['nc-committee-finance']);
    expect(ncRec?.verified_adapters).toEqual(['nc-sbe']);
    expect(ncRec?.hourly_poll_eligible).toBe(true);
    expect(result.summary.nc_campaign_money_excluded_offices).toBe(1);

    expect(verifyOfficeCoverageInvariants(result).passed).toBe(true);
  });

  it('reconciles election date, track, and appointed remainder separately even when full and remainder contests share one date', () => {
    const boardWatch = makeWatch(
      {
        state: 'IL',
        jurisdiction_key: 'census:171111',
        jurisdiction_kind: 'school_district',
        template_key: 'school-board',
        office_type_id: 'school-board',
        district_key: 'tiger:unsd:1708730',
        slug: 'il-carlinville-board',
        seats: 7,
        body_size: 7,
      },
      {
        appointments: [
          {
            office_lookup: 'il-carlinville-board',
            person_key: 'person:appointed-trustee',
            naming_authority: 'Board of Education',
            appointed_on: '2026-08-15',
            effective_on: '2026-08-15',
            remainder_ends_on: '2029-04',
          },
        ],
      },
    ).record;

    const result = buildOfficeCoverage({
      now: '2026-12-15T15:00:00.000Z',
      localDay: '2026-12-15',
      watchRecords: [boardWatch],
      contests: [
        {
          source_key: 'il-carlinville-2027-full',
          office_lookup: 'il-carlinville-board',
          election_date: '2027-04-06',
          kind: 'general',
          term_kind: 'full',
          seats_up: 4,
        },
        {
          source_key: 'fixture-il-carlinville-2027-rem',
          office_lookup: 'il-carlinville-board',
          election_date: '2027-04-06',
          kind: 'general',
          term_kind: 'appointed_remainder',
          remainder_ends_on: '2029-04',
          seats_up: 1,
        },
      ],
      tracks: [
        {
          source_key: 'tr-full',
          election_key: 'il-carlinville-2027-full',
          track: 'nonpartisan',
          opens_on: '2026-12-14',
          closes_on: '2026-12-21',
        },
        {
          source_key: 'tr-rem',
          election_key: 'fixture-il-carlinville-2027-rem',
          track: 'nonpartisan',
          opens_on: '2026-12-14',
          closes_on: '2026-12-21',
        },
      ],
      clerkLeads: [
        {
          office_lookup: 'il-carlinville-board',
          election_date: '2027-04-13',
          kind: 'general',
          opens_on: '2026-12-14',
          closes_on: '2026-12-21',
          source_url: 'https://macoupincountyil.gov/elections',
        },
      ],
      registryEntries: [
        {
          id: 'il-macoupin-regular-only',
          state: 'IL',
          method: 'single_file',
          conditional: false,
          address: 'https://macoupincountyil.gov/candidates-2027.csv',
          jurisdiction_key: 'census:171111',
          office_types: ['school-board'],
          election_dates: ['2027-04-06'],
          covers_appointed_remainder: false,
          reviewed_contest_parser: true,
        },
      ],
    });

    const rec = planOfficeCoverage(result, 'il-carlinville-board');
    expect(rec?.contests).toHaveLength(2);
    expect(rec?.reconciliation.election_date.date_mismatch_requires_clerk_review).toBe(true);
    expect(rec?.reconciliation.appointed_remainder.has_active_appointment).toBe(true);
    expect(rec?.reconciliation.appointed_remainder.has_remainder_contest).toBe(true);
    expect(rec?.reconciliation.appointed_remainder.coexists_with_full_term_same_date).toBe(true);
    expect(rec?.reconciliation.appointed_remainder.remainder_contest_keys).toEqual([
      'fixture-il-carlinville-2027-rem',
    ]);
    expect(rec?.reconciliation.appointed_remainder.remainder_end_dates).toEqual(['2029-04']);

    // Regular-only adapter matches ONLY the full-term contest, NOT the appointed remainder contest.
    const fullContest = rec?.contests.find((c) => c.election_key === 'il-carlinville-2027-full');
    const remContest = rec?.contests.find(
      (c) => c.election_key === 'fixture-il-carlinville-2027-rem',
    );
    expect(fullContest?.matched_adapter_ids).toEqual(['il-macoupin-regular-only']);
    expect(remContest?.matched_adapter_ids).toEqual([]);

    expect(verifyOfficeCoverageInvariants(result).passed).toBe(true);
  });

  it('emits identity_review and deduplicated council_review_only without counting ambiguous leads as filings', () => {
    const tacomaA = makeWatch({
      state: 'WA',
      jurisdiction_key: 'census:537000',
      jurisdiction_kind: 'city',
      template_key: 'city-council-a',
      office_type_id: 'city-council',
      district_key: 'tiger:place:5370000',
      slug: 'wa-tacoma-city-council-1',
      seats: 1,
    }).record;

    const tacomaB = makeWatch({
      state: 'WA',
      jurisdiction_key: 'census:537000',
      jurisdiction_kind: 'city',
      template_key: 'city-council-b',
      office_type_id: 'city-council',
      district_key: 'tiger:place:5370000',
      slug: 'wa-tacoma-city-council-2',
      seats: 1,
    }).record;

    const lanarkA = makeWatch({
      state: 'IL',
      jurisdiction_key: 'census:174195',
      jurisdiction_kind: 'city',
      template_key: 'alderman-group-a',
      office_type_id: 'city-council',
      district_key: 'ward:174195:1',
      term_group: 'A',
      slug: 'il-lanark-city-council-ward-1-a',
      seats: 1,
    }).record;

    const lanarkB = makeWatch({
      state: 'IL',
      jurisdiction_key: 'census:174195',
      jurisdiction_kind: 'city',
      template_key: 'alderman-group-b',
      office_type_id: 'city-council',
      district_key: 'ward:174195:1',
      term_group: 'B',
      slug: 'il-lanark-city-council-ward-1-b',
      seats: 1,
    }).record;

    const result = buildOfficeCoverage({
      now: NOW,
      localDay: TODAY,
      watchRecords: [tacomaA, tacomaB, lanarkA, lanarkB],
      officeMeta: [
        { office_lookup: 'wa-tacoma-city-council-1', title: 'Tacoma City Council' },
        { office_lookup: 'wa-tacoma-city-council-2', title: 'Tacoma City Council' },
        { office_lookup: 'il-lanark-city-council-ward-1-a', title: 'Lanark Alderman Ward 1' },
        { office_lookup: 'il-lanark-city-council-ward-1-b', title: 'Lanark Alderman Ward 1' },
      ],
      contests: [
        {
          source_key: 'il-lanark-2027',
          office_lookup: 'il-lanark-city-council-ward-1-a',
          election_date: '2027-04-06',
          kind: 'general',
        },
        {
          source_key: 'il-lanark-2029',
          office_lookup: 'il-lanark-city-council-ward-1-b',
          election_date: '2029-04-03',
          kind: 'general',
        },
      ],
      councilReviewLeads: [
        {
          authority: 'wa-pdc',
          cycle: '2027',
          candidacy_id: 'PDC-9988',
          candidate_office_lookups: ['wa-tacoma-city-council-1', 'wa-tacoma-city-council-2'],
          reason: 'ambiguous_target_pair',
        },
        // Duplicate input for the same registration must collapse to one review-only entry.
        {
          authority: 'wa-pdc',
          cycle: '2027',
          candidacy_id: 'PDC-9988',
          candidate_office_lookups: ['wa-tacoma-city-council-2', 'wa-tacoma-city-council-1'],
          reason: 'ambiguous_target_pair',
        },
      ],
    });

    // Tacoma pair without modeled dates -> ambiguous_office_collision hold.
    const tacomaRec1 = planOfficeCoverage(result, 'wa-tacoma-city-council-1');
    const tacomaRec2 = planOfficeCoverage(result, 'wa-tacoma-city-council-2');
    expect(tacomaRec1?.coverage_status).toBe('identity_review_hold');
    expect(tacomaRec1?.identity_review?.kind).toBe('ambiguous_office_collision');
    expect(tacomaRec1?.identity_review?.requires_position_proof).toBe(true);
    expect(tacomaRec1?.identity_review?.countable_filing).toBe(false);

    // One deduplicated council_review_only item attached to both targets, never countable.
    expect(result.councilReviews).toHaveLength(1);
    expect(result.councilReviews[0]?.review_only).toBe(true);
    expect(result.councilReviews[0]?.countable_filing).toBe(false);
    expect(result.councilReviews[0]?.candidate_slugs).toEqual([
      'wa-tacoma-city-council-1',
      'wa-tacoma-city-council-2',
    ]);
    expect(tacomaRec1?.council_review_only).toHaveLength(1);
    expect(tacomaRec2?.council_review_only).toHaveLength(1);

    // Lanark Ward 1 pair with distinct election dates -> distinct_term_group_review, not conflated.
    const lanarkRecA = planOfficeCoverage(result, 'il-lanark-city-council-ward-1-a');
    expect(lanarkRecA?.identity_review?.kind).toBe('distinct_term_group_review');
    expect(lanarkRecA?.identity_review?.distinct_election_dates).toEqual([
      '2027-04-06',
      '2029-04-03',
    ]);
    expect(lanarkRecA?.coverage_status).not.toBe('identity_review_hold');

    expect(verifyOfficeCoverageInvariants(result).passed).toBe(true);
  });

  it('integrates stage 2, 4, and 5 rows, table adapter configs, federal US+state signals, and deterministic replay', () => {
    const jurisdiction: BJurisdiction = {
      source_key: 'state:CO',
      kind: 'state',
      name: 'Colorado',
      state: 'CO',
      census_id: null,
      parent_key: null,
      population: 5_800_000,
      website: 'https://colorado.gov',
      timezone: 'America/Denver',
      budget_cents: null,
      budget_year: null,
      census_active: true,
      label_lng: -105.5,
      label_lat: 39.0,
      field_meta: {},
    };

    const district: BDistrict = {
      source_key: 'tiger:cd:0801',
      jurisdiction_key: 'state:CO',
      name: 'Colorado Congressional District 1',
      level: 'federal',
      geometry_quality: 'exact',
      geom_hash: HASH_A,
      population: 720_000,
      population_18: 570_000,
      lean: null,
      lean_basis: null,
      field_meta: {},
    };

    const office: BOffice = {
      source_key: 'co-us-house-district-1',
      slug: 'co-us-house-district-1',
      jurisdiction_key: 'state:CO',
      district_key: 'tiger:cd:0801',
      office_type_id: 'us-house',
      title: 'U.S. Representative, Colorado District 1',
      placeholder: false,
      seats: 1,
      body_size: 8,
      seats_up_next: 1,
      vacant_seats_up_next: null,
      term_years: 2,
      term_limit_terms: null,
      partisan: true,
      party_selection: null,
      electorate: 570_000,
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
    };

    const ref: OfficeRefRow = {
      slug: 'co-us-house-district-1',
      identity: 'state:CO|us-house|tiger:cd:0801',
      origin: 's02-known',
      template_key: 'us-house',
      office_type_id: 'us-house',
      jurisdiction_key: 'state:CO',
      jurisdiction_kind: 'state',
      district_key: 'tiger:cd:0801',
      county_geoid: null,
      party: null,
      party_selection: null,
      partisan: true,
      schedule: 'co_even',
      track_set: 'co_federal',
      stagger: [],
      stagger_group: null,
      seats: 1,
      body_size: 8,
      term_years: 2,
      pay_annual_cents: null,
      pay_range: null,
      template_seats: 1,
      population: 720_000,
    };

    const watch = makeWatch({
      state: 'CO',
      jurisdiction_key: 'state:CO',
      jurisdiction_kind: 'state',
      template_key: 'us-house',
      office_type_id: 'us-house',
      district_key: 'tiger:cd:0801',
      slug: 'co-us-house-district-1',
      seats: 1,
    }).record;

    const knownElection: BElection = {
      source_key: 'fixture-co-cd1-2028-prim-known',
      office_key: 'co-us-house-district-1',
      election_date: '2028-06-27',
      kind: 'primary',
      party: 'democratic',
      turnout_class: 'primary',
      deadline_conflict: null,
      elects_outright: false,
      field_meta: {},
    };

    const expandElection: BElection = {
      source_key: 'fixture-co-cd1-2028-prim-expand',
      office_key: 'co-us-house-district-1',
      election_date: '2028-06-27',
      kind: 'primary',
      party: 'democratic',
      turnout_class: 'primary',
      deadline_conflict: null,
      elects_outright: false,
      field_meta: {},
    };

    const track: BFilingTrack = {
      source_key: 'co-cd1-2028-prim-track',
      election_key: 'fixture-co-cd1-2028-prim-expand',
      track: 'party_primary',
      opens_on: '2028-01-03',
      opening_basis: 'date',
      closes_on: '2028-03-21',
      closes_time: '17:00',
      petition_opens: '2028-01-03',
      petition_due: '2028-03-21',
      fee_cents: null,
      signatures: 1500,
      where_to_file: 'Colorado Secretary of State',
      basis: 'computed',
      source_url: 'https://www.coloradosos.gov/pubs/elections/candidates/index.html',
      quote: 'Candidates file between January 3 and March 21.',
      rule_citation: 'C.R.S. 1-4-801',
      confidence: 'high',
      checked_at: NOW,
      field_meta: {},
    };

    const cert: CertificationRow = {
      election_key: 'fixture-co-cd1-2028-prim-expand',
      date: '2028-07-19',
      citation: 'C.R.S. 1-10-103',
      source_url: 'https://www.coloradosos.gov/pubs/elections/canvass.html',
      quote: 'State canvass due 22 days after primary.',
    };

    const tableConfig: TableAdapterConfig = {
      source: 'co-sos-federal-table',
      state: 'CO',
      jurisdiction_key: null,
      url: 'https://www.coloradosos.gov/pubs/elections/vote/2028PrimaryCandidates.csv',
      format: 'csv',
      free_list: false,
      conditional: true,
      header: ['Candidate Name', 'Office', 'District', 'Party', 'Status'],
      columns: {
        name: 'Candidate Name',
        office: 'Office',
        district: 'District',
        party: 'Party',
        status: 'Status',
      },
      name_format: 'first_last',
      presence_status: null,
      status_map: { Certified: 'qualified' },
      contest_rules: [
        {
          id: 'us-house-rule',
          office_text: '^u\\.?s\\.? representative$',
          office_key: 'us-house',
          jurisdiction: 'list',
          case: {
            office_text: 'U.S. Representative',
            district_text: null,
            office_key: 'us-house',
          },
        },
      ],
      election: { from: 'fixed', date: '2028-06-27', kind: 'primary' },
    };

    const tableEntry = tableConfigToRegistryEntry(tableConfig);
    expect(tableEntry.office_types).toEqual(['us-house']);
    expect(tableEntry.reviewed_contest_parser).toBe(true);

    const input = buildOfficeCoverageInputFromStageRows({
      now: '2028-01-02T18:00:00.000Z',
      watchRecords: [watch],
      jurisdictions: [jurisdiction],
      districts: [district],
      offices: [office],
      officeRefs: [ref],
      expandElections: [expandElection],
      knownElections: [knownElection],
      filingTracks: [track],
      certifications: [cert],
      tableAdapterConfigs: [tableConfig],
      registryEntries: [
        {
          id: 'fec',
          state: 'US',
          method: 'single_file',
          conditional: true,
          address: 'https://www.fec.gov/campaign-finance-data/candidate-master-file-description/',
          covers_statewide: true,
          office_types: ['president', 'us-senate', 'us-house'],
          reviewed_contest_parser: true,
        },
      ],
    });

    const firstRun = buildOfficeCoverage(input);
    const secondRun = buildOfficeCoverage(input);

    // Deterministic idempotent replay.
    expect(secondRun).toEqual(firstRun);

    const rec = planOfficeCoverage(firstRun, 'co-us-house-district-1');
    expect(rec?.authority).toBe('federal');
    // Stage 4 election supersedes stage 2 election for the same office.
    expect(rec?.contests).toHaveLength(1);
    expect(rec?.contests[0]?.election_key).toBe('fixture-co-cd1-2028-prim-expand');
    expect(rec?.contests[0]?.certification_checkpoint?.verified_proof).toBe(false);
    // Both federal US signal and CO state signal are attached.
    expect(rec?.daily_signals.map((s) => s.state)).toEqual(['CO', 'US']);
    // Both FEC and CO SOS table adapter match the same contest date and are preserved.
    expect(rec?.verified_adapters).toEqual(['co-sos-federal-table', 'fec']);
    expect(rec?.contests[0]?.matched_adapter_ids).toEqual(['co-sos-federal-table', 'fec']);
    expect(rec?.reconciliation.track.same_date_multi_list_dates).toEqual(['2028-06-27']);
    // 2028-01-02 in America/Denver is opens_on (2028-01-03) minus 1 local day => hourly eligible!
    expect(rec?.local_day).toBe('2028-01-02');
    expect(rec?.hourly_poll_eligible).toBe(true);
    expect(firstRun.discoveryWork[0]?.cadence).toBe('hourly');

    expect(verifyOfficeCoverageInvariants(firstRun).passed).toBe(true);
  });

  it('keeps multi-county adapters on different cycles partial, enforces review_only without address, and flags trackless next vote days', () => {
    const multiCountySchool = makeWatch({
      state: 'FL',
      jurisdiction_key: 'census:129901',
      jurisdiction_kind: 'school_district',
      template_key: 'school-board',
      office_type_id: 'school-board',
      district_key: 'tiger:unsd:1299010',
      slug: 'fl-tri-county-school-board',
      seats: 5,
    }).record;

    const tracklessRunoffWatch = makeWatch({
      state: 'AZ',
      jurisdiction_key: 'census:045500',
      jurisdiction_kind: 'city',
      template_key: 'mayor',
      office_type_id: 'mayor',
      district_key: 'tiger:place:0455000',
      slug: 'az-example-city-mayor',
      seats: 1,
    }).record;

    const result = buildOfficeCoverage({
      now: '2027-01-12T15:00:00.000Z',
      localDay: '2027-01-12',
      watchRecords: [multiCountySchool, tracklessRunoffWatch],
      officeMeta: [
        {
          office_lookup: 'fl-tri-county-school-board',
          title: 'Tri-County School Board',
          jurisdiction_kind: 'school_district',
          county_geoids: ['12081', '12115'],
        },
        {
          office_lookup: 'az-example-city-mayor',
          title: 'Example City Mayor',
          jurisdiction_kind: 'city',
          county_geoid: '04013',
        },
      ],
      contests: [
        {
          source_key: 'fl-tri-2027',
          office_lookup: 'fl-tri-county-school-board',
          election_date: '2027-03-09',
          kind: 'general',
        },
        {
          source_key: 'fl-tri-2029',
          office_lookup: 'fl-tri-county-school-board',
          election_date: '2029-03-06',
          kind: 'general',
        },
        {
          source_key: 'fixture-az-mayor-2027-runoff',
          office_lookup: 'az-example-city-mayor',
          election_date: '2027-05-18',
          kind: 'general_runoff',
        },
      ],
      tracks: [
        {
          source_key: 'fl-tri-2027-track',
          election_key: 'fl-tri-2027',
          track: 'nonpartisan',
          opens_on: '2027-01-11',
          closes_on: '2027-01-15',
        },
      ],
      registryEntries: [
        // County A covers 2027, County B covers only 2029 -> 2027 contest must stay partial!
        {
          id: 'fl-county-a-2027',
          state: 'FL',
          method: 'single_file',
          conditional: false,
          address: 'https://manatee.example.gov/2027.csv',
          jurisdiction_key: 'census:129901',
          covered_county_geoids: ['12081'],
          office_types: ['school-board'],
          election_dates: ['2027-03-09'],
          reviewed_contest_parser: true,
        },
        {
          id: 'fl-county-b-2029',
          state: 'FL',
          method: 'single_file',
          conditional: false,
          address: 'https://sarasota.example.gov/2029.csv',
          jurisdiction_key: 'census:129901',
          covered_county_geoids: ['12115'],
          office_types: ['school-board'],
          election_dates: ['2029-03-06'],
          reviewed_contest_parser: true,
        },
        // Adapter with no address -> strictly review_only, never hourly.
        {
          id: 'az-notices',
          state: 'AZ',
          method: 'fragmented',
          conditional: true,
          address: null,
        },
      ],
    });

    const triRec = planOfficeCoverage(result, 'fl-tri-county-school-board');
    expect(triRec?.coverage_status).toBe('partial_county_coverage');
    expect(triRec?.has_verified_seat_coverage).toBe(false);
    expect(triRec?.covered_county_geoids).toEqual(['12081']);
    expect(triRec?.missing_county_geoids).toEqual(['12115']);
    // Non-conditional adapter inside an open filing window stays daily (never hourly).
    expect(triRec?.in_hourly_window).toBe(true);
    expect(triRec?.hourly_poll_eligible).toBe(false);

    const azRec = planOfficeCoverage(result, 'az-example-city-mayor');
    expect(azRec?.reconciliation.election_date.missing_track_on_next_vote_day).toBe(true);
    expect(azRec?.adapter_evaluations.find((ev) => ev.adapter_id === 'az-notices')?.poll_mode).toBe(
      'review_only',
    );
    expect(
      result.discoveryWork.find((work) => work.slug === 'az-example-city-mayor')?.reasons,
    ).toContain('missing_track_on_next_vote_day');

    expect(verifyOfficeCoverageInvariants(result).passed).toBe(true);
  });
});

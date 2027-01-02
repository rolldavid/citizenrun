import { ncRules } from '@citizenrun/rules/states/nc';
import { BOfficeSchema } from '@citizenrun/shared';
import type { BOffice } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { certifiedOf } from '../../sources/state-results/index.ts';
import { archivedCertificationOf } from '../s07-results.ts';
import { OfficeRefRowSchema } from '../shared/office-ref.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { buildElections } from './elections.ts';
import {
  applyVerifiedTermLengths,
  loadVerifiedTermLengths,
  parseVerifiedTermLengthsFile,
} from './term-lengths.ts';

const CHECKED_AT = '2026-12-27T00:00:00.000Z';

function ncOffice(overrides: Partial<BOffice> = {}): BOffice {
  return BOfficeSchema.parse({
    source_key: 'nc-cary-town',
    slug: 'nc-cary-town',
    jurisdiction_key: 'census:131775',
    district_key: 'tiger:place:3710740',
    office_type_id: 'city-council',
    title: 'Cary Town Council',
    placeholder: false,
    seats: 6,
    body_size: 6,
    seats_up_next: null,
    vacant_seats_up_next: null,
    term_years: null,
    term_limit_terms: null,
    partisan: null,
    party_selection: null,
    electorate: null,
    pay_annual_cents: null,
    pay_kind: null,
    pay_amount_cents: null,
    pay_period: null,
    pay_change_note: null,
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
  });
}

function ncRef(overrides: Partial<OfficeRefRow> = {}): OfficeRefRow {
  return OfficeRefRowSchema.parse({
    slug: 'nc-cary-town',
    identity: 'census:131775|city-council|tiger:place:3710740',
    origin: 's04-expand',
    template_key: null,
    office_type_id: 'city-council',
    jurisdiction_key: 'census:131775',
    jurisdiction_kind: 'city',
    district_key: 'tiger:place:3710740',
    county_geoid: '37183',
    party: null,
    party_selection: null,
    partisan: null,
    schedule: null,
    track_set: null,
    stagger: [],
    stagger_group: null,
    seats: 6,
    body_size: 6,
    term_years: null,
    pay_annual_cents: null,
    pay_range: null,
    template_seats: null,
    population: 180000,
    ...overrides,
  });
}

describe('verified local term lengths (NC)', () => {
  it('loads data/term-lengths/nc.yaml with full coverage and expected exclusions', async () => {
    const data = await loadVerifiedTermLengths('NC');
    const byType = new Map<string, number>();
    for (const entry of data.byUnitType.values()) {
      byType.set(entry.officeTypeId, (byType.get(entry.officeTypeId) ?? 0) + 1);
    }

    // At least 540 municipal councils (plus Raleigh in template), all 115 school boards,
    // all 100 county commissions, all 25 sanitary/water districts, and 510+ mayors.
    expect(byType.get('city-council')).toBeGreaterThanOrEqual(540);
    expect(byType.get('school-board')).toBe(115);
    expect(byType.get('county-commission')).toBe(100);
    expect(byType.get('water-district-board')).toBe(25);
    expect(byType.get('soil-water-conservation-board')).toBe(17);
    expect(byType.get('mayor')).toBeGreaterThanOrEqual(510);

    // Six ambiguous transition towns are intentionally left open.
    const openTowns = [
      'census:211803', // Hookerton
      'census:171254', // Carrboro
      'census:208980', // Bayboro
      'census:186801', // China Grove
      'census:191055', // Dobson
      'census:211409', // Monroe
    ];
    for (const unitKey of openTowns) {
      expect(data.byUnitType.get(`${unitKey}|city-council`), unitKey).toBeUndefined();
      expect(data.byUnitType.get(`${unitKey}|mayor`), unitKey).toBeUndefined();
    }

    // Verified municipal mayor entries carry official NC SBE schedules and cycles;
    // parity-transition municipalities (Mesic, Morehead City) stay intentionally unscheduled.
    let scheduledMayors = 0;
    for (const entry of data.byUnitType.values()) {
      if (entry.officeTypeId !== 'mayor') continue;
      if (entry.schedule !== undefined) {
        scheduledMayors += 1;
        expect(entry.trackSet, entry.unitKey).toBe('nc_municipal');
        expect(entry.cycleFirst, entry.unitKey).toBe(entry.asOf);
        expect(entry.cycleEvery, entry.unitKey).toBe(entry.termYears);
        expect(entry.validFrom, entry.unitKey).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
      }
    }
    expect(scheduledMayors).toBeGreaterThanOrEqual(495);
    expect(data.byUnitType.get('census:131757|mayor')?.schedule).toBeUndefined(); // Mesic transition
    expect(data.byUnitType.get('census:208951|mayor')?.schedule).toBeUndefined(); // Morehead City transition

    // Offices that changed term length reflect the newest regular row.
    expect(data.byUnitType.get('census:110108|city-council')?.termYears).toBe(4); // Salisbury (2 -> 4 in 2025)
    expect(data.byUnitType.get('census:110076|city-council')?.termYears).toBe(4); // Halifax (2 -> 4 in 2025)
    expect(data.byUnitType.get('census:109979|school-board')?.termYears).toBe(4); // Burke Schools (5 -> 4 in 2026)
    expect(data.bySeat.get('census:171115|county-commission|at-large')?.termYears).toBe(2); // Stanly at-large (4 -> 2 in 2026)
    expect(data.byUnitType.get('census:171115|county-commission')?.termYears).toBe(4); // Stanly districts
  });

  it('applies verified term lengths without overwriting template terms and handles seat overrides', async () => {
    const data = await loadVerifiedTermLengths('NC');
    const offices: BOffice[] = [
      ncOffice(),
      ncOffice({
        source_key: 'nc-charlotte-city-council-at-large',
        slug: 'nc-charlotte-city-council-at-large',
        jurisdiction_key: 'census:194726',
        district_key: 'tiger:place:3712000',
        title: 'Charlotte City Council At-Large',
        seats: 4,
        body_size: 11,
        term_years: 2,
      }),
      ncOffice({
        source_key: 'nc-stanly-county-commission-at-large',
        slug: 'nc-stanly-county-commission-at-large',
        jurisdiction_key: 'census:171115',
        district_key: 'tiger:county:37167',
        office_type_id: 'county-commission',
        title: 'Stanly County Board of Commissioners At-Large',
        seats: 2,
        body_size: 7,
      }),
      ncOffice({
        source_key: 'nc-stanly-county-commission-district-1',
        slug: 'nc-stanly-county-commission-district-1',
        jurisdiction_key: 'census:171115',
        district_key: 'parent_fallback:census:171115:district-1',
        office_type_id: 'county-commission',
        title: 'Stanly County Board of Commissioners District 1',
        seats: 1,
        body_size: 7,
      }),
      ncOffice({
        source_key: 'nc-carrboro-town',
        slug: 'nc-carrboro-town',
        jurisdiction_key: 'census:171254',
        district_key: 'tiger:place:3710620',
        title: 'Carrboro Town Council',
      }),
    ];
    const officeRefs: OfficeRefRow[] = [
      ncRef(),
      ncRef({
        slug: 'nc-charlotte-city-council-at-large',
        identity: 'census:194726|charlotte-city-council-at-large|tiger:place:3712000',
        template_key: 'charlotte-city-council-at-large',
        jurisdiction_key: 'census:194726',
        district_key: 'tiger:place:3712000',
        seats: 4,
        body_size: 11,
        term_years: 2,
        schedule: 'nc_municipal_partisan',
        track_set: 'nc_municipal',
      }),
      ncRef({
        slug: 'nc-stanly-county-commission-at-large',
        identity: 'census:171115|county-commission|tiger:county:37167',
        office_type_id: 'county-commission',
        jurisdiction_key: 'census:171115',
        jurisdiction_kind: 'county',
        district_key: 'tiger:county:37167',
        county_geoid: '37167',
        seats: 2,
        body_size: 7,
        schedule: 'nc_state_general',
        track_set: 'nc_partisan',
      }),
      ncRef({
        slug: 'nc-stanly-county-commission-district-1',
        identity: 'census:171115|county-commission|parent_fallback:census:171115:district-1',
        office_type_id: 'county-commission',
        jurisdiction_key: 'census:171115',
        jurisdiction_kind: 'county',
        district_key: 'parent_fallback:census:171115:district-1',
        county_geoid: '37167',
        seats: 1,
        body_size: 7,
        schedule: 'nc_state_general',
        track_set: 'nc_partisan',
      }),
      ncRef({
        slug: 'nc-carrboro-town',
        identity: 'census:171254|city-council|tiger:place:3710620',
        jurisdiction_key: 'census:171254',
        district_key: 'tiger:place:3710620',
      }),
    ];

    const out = applyVerifiedTermLengths({ data, offices, officeRefs, checkedAt: CHECKED_AT });
    expect(out.termed).toBe(3);
    expect(out.scheduled).toBe(1);

    const bySlug = new Map(out.offices.map((o) => [o.slug, o]));
    const refBySlug = new Map(out.officeRefs.map((r) => [r.slug, r]));

    expect(bySlug.get('nc-cary-town')?.term_years).toBe(4);
    expect(bySlug.get('nc-cary-town')?.field_meta['term_years']?.source_url).toContain(
      'Candidate_Listing_2025.csv',
    );
    expect(refBySlug.get('nc-cary-town')?.term_years).toBe(4);
    expect(refBySlug.get('nc-cary-town')?.schedule).toBe('nc_municipal_runoff');
    expect(refBySlug.get('nc-cary-town')?.elected_in_part).toBe(true);

    // Template Charlotte entry is untouched.
    expect(bySlug.get('nc-charlotte-city-council-at-large')?.term_years).toBe(2);
    expect(
      bySlug.get('nc-charlotte-city-council-at-large')?.field_meta['term_years'],
    ).toBeUndefined();
    expect(refBySlug.get('nc-charlotte-city-council-at-large')?.schedule).toBe(
      'nc_municipal_partisan',
    );

    // Stanly County gets seat-specific 2-year term on at-large and 4-year on district seat.
    expect(bySlug.get('nc-stanly-county-commission-at-large')?.term_years).toBe(2);
    expect(bySlug.get('nc-stanly-county-commission-district-1')?.term_years).toBe(4);

    // Carrboro stays open.
    expect(bySlug.get('nc-carrboro-town')?.term_years).toBeNull();
    expect(refBySlug.get('nc-carrboro-town')?.schedule).toBeNull();
  });

  it('produces 2027-10-05 for Cary and all 8 October cities, 2027-11-02 for regular odd towns, and skips 2027 for quadrennial/even towns', async () => {
    const data = await loadVerifiedTermLengths('NC');
    const octoberCities = [
      ['nc-cary-town', 'census:131775'],
      ['nc-rocky-mount-city', 'census:208976'],
      ['nc-dunn-city', 'census:171212'],
      ['nc-erwin-town', 'census:191050'],
      ['nc-statesville-city', 'census:208971'],
      ['nc-henderson-city', 'census:110118'],
      ['nc-dobbins-heights-town', 'census:131762'],
      ['nc-elizabeth-city', 'census:194728'],
    ] as const;

    const extras = [
      ['nc-aberdeen-town', 'census:110093'], // odd biennial -> 2027-11-02
      ['nc-como-town', 'census:110083'], // odd quadrennial (2025) -> 2029-11-06
      ['nc-montreat-town', 'census:110044'], // even biennial (2026) -> 2028-11-07
      ['nc-hookerton-town', 'census:211803'], // open -> no elections
    ] as const;

    const all = [...octoberCities, ...extras];
    const offices = all.map(([slug, unitKey]) =>
      ncOffice({
        source_key: slug,
        slug,
        jurisdiction_key: unitKey,
        district_key: `tiger:place:${unitKey}`,
      }),
    );
    const refs = all.map(([slug, unitKey]) =>
      ncRef({
        slug,
        identity: `${unitKey}|city-council|tiger:place:${unitKey}`,
        jurisdiction_key: unitKey,
        district_key: `tiger:place:${unitKey}`,
      }),
    );

    // Also include a staggered 4-year county commission to verify it does not turn years_unknown.
    offices.push(
      ncOffice({
        source_key: 'nc-alamance-county-board-of-commissioners',
        slug: 'nc-alamance-county-board-of-commissioners',
        jurisdiction_key: 'census:171069',
        district_key: 'tiger:county:37001',
        office_type_id: 'county-commission',
        title: 'Alamance County Board of Commissioners',
        seats: 5,
        body_size: 5,
      }),
    );
    refs.push(
      ncRef({
        slug: 'nc-alamance-county-board-of-commissioners',
        identity: 'census:171069|county-board-of-commissioners|tiger:county:37001',
        template_key: 'county-board-of-commissioners',
        office_type_id: 'county-commission',
        jurisdiction_key: 'census:171069',
        jurisdiction_kind: 'county',
        district_key: 'tiger:county:37001',
        county_geoid: '37001',
        partisan: true,
        schedule: 'nc_state_general',
        track_set: 'nc_partisan',
        seats: 5,
        body_size: 5,
      }),
    );

    const applied = applyVerifiedTermLengths({
      data,
      offices,
      officeRefs: refs,
      checkedAt: CHECKED_AT,
    });
    const built = buildElections({
      refs: applied.officeRefs.map((ref) => ({ ref, statewide: false })),
      rules: ncRules,
      state: 'NC',
      today: '2026-12-27',
      now: new Date(CHECKED_AT),
      newestRetrievedOn: '2026-12-27',
      heldCycles: new Map(),
    });

    const datesFor = (slug: string) =>
      built.elections
        .filter((e) => e.office_key === slug && e.election_date > '2026-12-27')
        .map((e) => [e.election_date, e.kind]);

    for (const [slug] of octoberCities) {
      expect(datesFor(slug).slice(0, 2), slug).toEqual([
        ['2027-10-05', 'general'],
        ['2027-11-02', 'general_runoff'],
      ]);
    }
    expect(datesFor('nc-aberdeen-town')[0]).toEqual(['2027-11-02', 'general']);
    expect(datesFor('nc-como-town')[0]).toEqual(['2029-11-06', 'general']);
    expect(datesFor('nc-montreat-town')[0]).toEqual(['2028-11-07', 'general']);
    expect(datesFor('nc-hookerton-town')).toEqual([]);
    expect(
      datesFor('nc-alamance-county-board-of-commissioners').some(
        ([d, k]) => d === '2028-11-07' && k === 'general',
      ),
    ).toBe(true);
    expect(built.yearsUnknown).toBe(0);
  });

  it('returns empty data for a state without a verified term-lengths file', async () => {
    const empty = await loadVerifiedTermLengths('ZZ');
    expect(empty.byUnitType.size).toBe(0);
    expect(empty.bySeat.size).toBe(0);
  });

  it('schedules unscheduled mayor offices when schedule, track_set, and cycle are provided, and rejects schedules without track_set', () => {
    const yaml = `
schema_version: 1
state: NC
sources:
  - url: https://example.test/nc-candidates-2025.csv
    year: 2025
terms:
  - unit_key: census:131775
    office_type_id: mayor
    term_years: 4
    source: 0
    quote: TOWN OF CARY MAYOR; term=4
    as_of: 2025
    schedule: nc_municipal_runoff
    track_set: nc_municipal
    cycle_first: 2025
    cycle_every: 4
    valid_from: 2025-11-04
`;
    const parsed = parseVerifiedTermLengthsFile(yaml, 'NC', 'test-nc-mayor.yaml');
    const mayorOffice = ncOffice({
      source_key: 'nc-cary-mayor',
      slug: 'nc-cary-mayor',
      office_type_id: 'mayor',
      title: 'Cary Mayor',
      seats: 1,
      body_size: 1,
    });
    const mayorRef = ncRef({
      slug: 'nc-cary-mayor',
      identity: 'census:131775|mayor|tiger:place:3710740',
      office_type_id: 'mayor',
      seats: 1,
      body_size: 1,
    });
    const applied = applyVerifiedTermLengths({
      data: parsed,
      offices: [mayorOffice],
      officeRefs: [mayorRef],
      checkedAt: CHECKED_AT,
    });
    expect(applied.termed).toBe(1);
    expect(applied.scheduled).toBe(1);
    expect(applied.officeRefs[0]?.schedule).toBe('nc_municipal_runoff');
    expect(applied.officeRefs[0]?.track_set).toBe('nc_municipal');
    expect(applied.officeRefs[0]?.derived_cycle?.first).toBe(2025);
    expect(applied.officeRefs[0]?.derived_cycle?.every).toBe(4);

    const missingTrackSet = `
schema_version: 1
state: NC
sources:
  - url: https://example.test/nc-candidates-2025.csv
    year: 2025
terms:
  - unit_key: census:131775
    office_type_id: mayor
    term_years: 4
    source: 0
    quote: TOWN OF CARY MAYOR; term=4
    as_of: 2025
    schedule: nc_municipal_runoff
    cycle_first: 2025
    cycle_every: 4
    valid_from: 2025-11-04
`;
    expect(() =>
      parseVerifiedTermLengthsFile(missingTrackSet, 'NC', 'test-missing-track-set.yaml'),
    ).toThrow(/track_set/u);
  });

  it('certifies scheduled NC mayors from data/term-lengths/nc.yaml via N.C.G.S. § 163-182.5 statutory canvass dates', async () => {
    const data = await loadVerifiedTermLengths('NC');
    const sampleMayors = [
      ['nc-sparta-mayor', 'census:110035', 'Sparta Mayor'],
      ['nc-cary-mayor', 'census:131775', 'Cary Mayor'],
      ['nc-kernersville-mayor', 'census:171192', 'Kernersville Mayor'],
    ] as const;

    const offices = sampleMayors.map(([slug, unitKey, title]) =>
      ncOffice({
        source_key: slug,
        slug,
        jurisdiction_key: unitKey,
        district_key: `tiger:place:${unitKey}`,
        office_type_id: 'mayor',
        title,
        seats: 1,
        body_size: 1,
      }),
    );
    const refs = sampleMayors.map(([slug, unitKey]) =>
      ncRef({
        slug,
        identity: `${unitKey}|mayor|tiger:place:${unitKey}`,
        office_type_id: 'mayor',
        jurisdiction_key: unitKey,
        district_key: `tiger:place:${unitKey}`,
        seats: 1,
        body_size: 1,
      }),
    );

    const applied = applyVerifiedTermLengths({
      data,
      offices,
      officeRefs: refs,
      checkedAt: '2027-01-02T00:00:00.000Z',
    });
    expect(applied.scheduled).toBe(3);

    const archivedCert = archivedCertificationOf('NC', applied.officeRefs, ncRules);
    // County canvass is +10 days under N.C.G.S. § 163-182.5(b); runoff first election is +7 days.
    expect(
      archivedCert({
        officeSlug: 'nc-sparta-mayor',
        date: '2025-11-04',
        kind: 'general',
        party: null,
      }),
    ).toBe('2025-11-14');
    expect(
      archivedCert({
        officeSlug: 'nc-cary-mayor',
        date: '2023-10-10',
        kind: 'general',
        party: null,
      }),
    ).toBe('2023-10-17');
    expect(
      archivedCert({
        officeSlug: 'nc-kernersville-mayor',
        date: '2025-11-04',
        kind: 'general',
        party: null,
      }),
    ).toBe('2025-11-14');

    // Certified after statutory canvass day; held before canvass day.
    expect(
      certifiedOf({
        today: '2027-01-02',
        contest: {
          officeSlug: 'nc-sparta-mayor',
          seatKey: null,
          kind: 'general',
          party: null,
          electionKey: null,
          sourceKey: 'nc-sparta-mayor|2025-11-04|general',
        },
        date: '2025-11-04',
        fetchedAt: '2025-11-15T12:00:00.000Z',
        certifiedStated: false,
        certification: new Map(),
        archivedCertification: archivedCert,
        state: 'NC',
      }),
    ).toBe(true);

    expect(
      certifiedOf({
        today: '2027-01-02',
        contest: {
          officeSlug: 'nc-sparta-mayor',
          seatKey: null,
          kind: 'general',
          party: null,
          electionKey: null,
          sourceKey: 'nc-sparta-mayor|2025-11-04|general',
        },
        date: '2025-11-04',
        fetchedAt: '2025-11-14T12:00:00.000Z',
        certifiedStated: false,
        certification: new Map(),
        archivedCertification: archivedCert,
        state: 'NC',
      }),
    ).toBe(false);
  });
});

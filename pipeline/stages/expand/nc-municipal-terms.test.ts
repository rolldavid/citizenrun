import { ncRules } from '@citizenrun/rules/states/nc';
import { BOfficeSchema } from '@citizenrun/shared';
import type { BOffice } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { loadSources, sourceHosts } from '../../lib/data-files.ts';
import { OfficeRefRowSchema } from '../shared/office-ref.ts';
import type { DerivedCycleRow, OfficeRefRow } from '../shared/office-ref.ts';
import { buildElections } from './elections.ts';
import { mergeCycles } from './local-cycles.ts';
import {
  applyNcMunicipalTerms,
  loadNcMunicipalTerms,
  ncMunicipalDerivedCycles,
  ncMunicipalTermsByUnit,
} from './nc-municipal-terms.ts';
import { applySeatsUpNext } from './special-elections.ts';

function ncCouncilOffice(slug: string, unitKey: string, overrides: Partial<BOffice> = {}): BOffice {
  return BOfficeSchema.parse({
    source_key: slug,
    slug,
    jurisdiction_key: unitKey,
    district_key: `tiger:place:37${unitKey.slice(-5)}`,
    office_type_id: 'city-council',
    title: `${slug} Council`,
    placeholder: false,
    seats: 5,
    body_size: 5,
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

function ncCouncilRef(
  slug: string,
  unitKey: string,
  overrides: Partial<OfficeRefRow> = {},
): OfficeRefRow {
  return OfficeRefRowSchema.parse({
    slug,
    identity: `${unitKey}|placeholder|tiger:place:37${unitKey.slice(-5)}`,
    origin: 's04-expand',
    template_key: null,
    office_type_id: 'city-council',
    jurisdiction_key: unitKey,
    jurisdiction_kind: 'city',
    district_key: `tiger:place:37${unitKey.slice(-5)}`,
    county_geoid: '37183',
    party: null,
    party_selection: null,
    partisan: null,
    schedule: null,
    track_set: null,
    stagger: [],
    stagger_group: null,
    seats: 5,
    body_size: 5,
    term_years: null,
    pay_annual_cents: null,
    pay_range: null,
    template_seats: null,
    population: 10000,
    ...overrides,
  });
}

const EXCLUDED_OPEN_UNITS = [
  ['Hookerton', 'census:211803'],
  ['Carrboro', 'census:171254'],
  ['Bayboro', 'census:208980'],
  ['China Grove', 'census:186801'],
  ['Dobson', 'census:191055'],
  ['Monroe', 'census:211409'],
] as const;

const OCTOBER_RUNOFF_2027_UNITS = [
  ['Cary', 'census:131775', 4],
  ['Rocky Mount', 'census:208976', 4],
  ['Dunn', 'census:171212', 4],
  ['Erwin', 'census:191050', 4],
  ['Statesville', 'census:208971', 4],
  ['Henderson', 'census:110118', 4],
  ['Dobbins Heights', 'census:131762', 4],
  ['Elizabeth City', 'census:194728', 2],
] as const;

describe('North Carolina municipal council term lengths and cycles', () => {
  it('validates data/nc-municipal-terms.yaml cleanly with >= 540 council coverage, zero uncitable hosts, and the six open towns excluded', async () => {
    const file = await loadNcMunicipalTerms();
    const byUnit = ncMunicipalTermsByUnit(file);

    // 538 municipal councils in the table plus 14 charter council offices for Charlotte (8) and
    // Raleigh (6) in data/templates/nc.yaml gives 552 council offices with verified term_years.
    expect(file.entries.length).toBeGreaterThanOrEqual(538);
    expect(file.entries.length + 14).toBeGreaterThanOrEqual(540);
    expect([...new Set(file.entries.map((row) => row.office_type_id))]).toEqual(['city-council']);
    expect(file.entries.every((row) => row.term_years === 2 || row.term_years === 4)).toBe(true);

    // All six open towns and Stallings (mixed 2025 regular terms) are intentionally excluded.
    for (const [name, unitKey] of EXCLUDED_OPEN_UNITS) {
      expect(byUnit.has(unitKey), name).toBe(false);
    }
    expect(byUnit.has('census:171300'), 'Stallings').toBe(false);

    // Towns whose council term lengths changed over 2020-2026 carry the newest regular row.
    const changedExpected: readonly (readonly [string, string, number])[] = [
      ['Davidson', 'census:131743', 4],
      ['Salisbury', 'census:110108', 4],
      ['Mint Hill', 'census:131744', 4],
      ['Hildebran', 'census:131703', 4],
      ['Rural Hall', 'census:171194', 4],
      ['Oriental', 'census:194738', 2],
      ['Harmony', 'census:208970', 4],
      ['Love Valley', 'census:110085', 4],
      ['Faith', 'census:205081', 4],
    ];
    for (const [name, unitKey, expectedTerm] of changedExpected) {
      expect(byUnit.get(unitKey)?.termYears, name).toBe(expectedTerm);
    }

    // All eight October election-and-runoff cities voting in 2027 use nc_municipal_runoff.
    for (const [name, unitKey, expectedTerm] of OCTOBER_RUNOFF_2027_UNITS) {
      const entry = byUnit.get(unitKey);
      expect(entry?.termYears, name).toBe(expectedTerm);
      expect(entry?.schedule, name).toBe('nc_municipal_runoff');
    }

    // No uncitable hosts appear in sources.
    const sources = await loadSources();
    const uncitable = new Set(
      sources
        .filter((row) => row.forbidden && !(row.mode === 'manual' && row.owner_item !== undefined))
        .flatMap((row) => sourceHosts(row)),
    );
    for (const src of file.sources) {
      const host = new URL(src.url).hostname;
      expect(
        [...uncitable].some((h) => host === h || host.endsWith(`.${h}`)),
        src.url,
      ).toBe(false);
    }
  });

  it('applies term_years and schedules in stage 4 so Cary shows 2027-10-05, leaves excluded towns and mayors untouched, and preserves existing template terms', async () => {
    const data = ncMunicipalTermsByUnit(await loadNcMunicipalTerms());
    const checkedAt = '2026-12-27T07:00:00.000Z';
    const today = '2026-12-27';
    const now = new Date(checkedAt);

    const offices: BOffice[] = [
      ncCouncilOffice('nc-cary-town', 'census:131775', { seats: 6, body_size: 6 }),
      ncCouncilOffice('nc-dunn-city', 'census:171212', { seats: 6, body_size: 6 }),
      ncCouncilOffice('nc-new-bern-city', 'census:202302', { seats: 6, body_size: 6 }),
      ncCouncilOffice('nc-montreat-town', 'census:110044', { seats: 5, body_size: 5 }),
      ncCouncilOffice('nc-hookerton-town', 'census:211803', { seats: 5, body_size: 5 }),
      ncCouncilOffice('nc-carrboro-town', 'census:171254', { seats: 6, body_size: 6 }),
      // Existing mayor office must never receive council term_years or schedule.
      ncCouncilOffice('nc-cary-town-mayor', 'census:131775', {
        office_type_id: 'mayor',
        seats: 1,
        body_size: null,
      }),
      // Already-modeled office (e.g. from template) must never be overwritten.
      ncCouncilOffice('nc-custom-council', 'census:131775', {
        term_years: 2,
      }),
    ];
    const refs: OfficeRefRow[] = [
      ncCouncilRef('nc-cary-town', 'census:131775', { seats: 6, body_size: 6 }),
      ncCouncilRef('nc-dunn-city', 'census:171212', { seats: 6, body_size: 6 }),
      ncCouncilRef('nc-new-bern-city', 'census:202302', { seats: 6, body_size: 6 }),
      ncCouncilRef('nc-montreat-town', 'census:110044', { seats: 5, body_size: 5 }),
      ncCouncilRef('nc-hookerton-town', 'census:211803', { seats: 5, body_size: 5 }),
      ncCouncilRef('nc-carrboro-town', 'census:171254', { seats: 6, body_size: 6 }),
      ncCouncilRef('nc-cary-town-mayor', 'census:131775', {
        office_type_id: 'mayor',
        seats: 1,
        body_size: null,
      }),
      ncCouncilRef('nc-custom-council', 'census:131775', {
        term_years: 2,
        schedule: 'nc_municipal_primary',
        track_set: 'nc_municipal',
      }),
    ];

    const applied = applyNcMunicipalTerms({ data, offices, officeRefs: refs, checkedAt });
    expect(applied.termsApplied).toBe(4);
    expect(applied.schedulesApplied).toBe(4);

    const bySlug = new Map(applied.offices.map((o) => [o.slug, o]));
    expect(bySlug.get('nc-cary-town')?.term_years).toBe(4);
    expect(bySlug.get('nc-cary-town')?.field_meta['term_years']?.source_url).toContain(
      'Candidate_Listing_2025.csv',
    );
    expect(bySlug.get('nc-dunn-city')?.term_years).toBe(4);
    expect(bySlug.get('nc-new-bern-city')?.term_years).toBe(4);
    expect(bySlug.get('nc-montreat-town')?.term_years).toBe(4);
    // Excluded open towns remain null.
    expect(bySlug.get('nc-hookerton-town')?.term_years).toBeNull();
    expect(bySlug.get('nc-carrboro-town')?.term_years).toBeNull();
    // Mayor untouched, already-modeled council preserved.
    expect(bySlug.get('nc-cary-town-mayor')?.term_years).toBeNull();
    expect(bySlug.get('nc-custom-council')?.term_years).toBe(2);

    const registerCycles = ncMunicipalDerivedCycles({
      data,
      refs: applied.officeRefs,
      checkedAt,
    });
    const merged = mergeCycles({
      refs: applied.officeRefs,
      results: new Map(),
      pages: registerCycles,
      held: new Map(),
      now,
    });
    expect(merged.conflicts).toEqual([]);

    const refsWithCycles = applied.officeRefs.map((ref) => ({
      ref: { ...ref, derived_cycle: merged.cycles.get(ref.slug) ?? null },
      statewide: false,
    }));
    const built = buildElections({
      refs: refsWithCycles,
      rules: ncRules,
      state: 'NC',
      today,
      now,
      newestRetrievedOn: today,
      heldCycles: new Map(),
    });

    const datesFor = (slug: string) =>
      built.elections
        .filter((e) => e.office_key === slug && e.election_date >= today)
        .map((e) => [e.election_date, e.kind]);

    // Cary elects biennially (staggered 4-year seats) on 2027-10-05 / 2027-11-02 and 2029-10-09 /
    // 2029-11-06; Dunn elects quadrennially on 2027-10-05 / 2027-11-02 only.
    expect(datesFor('nc-cary-town')).toEqual([
      ['2027-10-05', 'general'],
      ['2027-11-02', 'general_runoff'],
      ['2029-10-09', 'general'],
      ['2029-11-06', 'general_runoff'],
    ]);
    expect(datesFor('nc-cary-town')[0]).toEqual(['2027-10-05', 'general']);
    expect(datesFor('nc-dunn-city')).toEqual([
      ['2027-10-05', 'general'],
      ['2027-11-02', 'general_runoff'],
    ]);
    // New Bern elects quadrennially in 2030 under S.L. 2026-18 (nonpartisan plurality), not 2027 or 2029.
    expect(datesFor('nc-new-bern-city')).toEqual([['2030-11-05', 'general']]);
    // Montreat elects in even years (2028-11-07), not 2027.
    expect(datesFor('nc-montreat-town')).toEqual([['2028-11-07', 'general']]);
    // Excluded towns and mayor emit no elections.
    expect(datesFor('nc-hookerton-town')).toEqual([]);
    expect(datesFor('nc-carrboro-town')).toEqual([]);
    expect(datesFor('nc-cary-town-mayor')).toEqual([]);
  });

  it('avoids false conflicts when stage 7 results give a consistent 4-year cohort inside a staggered biennial board, while preserving opposite-parity conflicts', async () => {
    const data = ncMunicipalTermsByUnit(await loadNcMunicipalTerms());
    const checkedAt = '2026-12-27T07:00:00.000Z';
    const now = new Date(checkedAt);

    const caryRef = ncCouncilRef('nc-cary-town', 'census:131775', {
      seats: 6,
      body_size: 6,
      term_years: 4,
      schedule: 'nc_municipal_runoff',
      track_set: 'nc_municipal',
    });
    const consistentResult: DerivedCycleRow = {
      first: 2023,
      every: 4,
      citation: {
        citation: 'Certified results, 2023-10-10 general',
        sourceUrl: 'https://s3.amazonaws.com/dl.ncsbe.gov/ENRS/2023_10_10/results_pct_20231010.zip',
        quote: 'Winner 1000',
        validFrom: '2023-10-10',
        validTo: null,
      },
      result_key: 'nc-cary-town|2023-10-10|general',
      checked_at: checkedAt,
      basis: 'result',
    };
    const resultCycles = new Map<string, DerivedCycleRow>([['nc-cary-town', consistentResult]]);
    const registerCycles = ncMunicipalDerivedCycles({
      data,
      refs: [caryRef],
      resultCycles,
      checkedAt,
    });
    const mergedConsistent = mergeCycles({
      refs: [caryRef],
      results: resultCycles,
      pages: registerCycles,
      held: new Map(),
      now,
    });
    expect(mergedConsistent.conflicts).toEqual([]);
    expect(mergedConsistent.cycles.get('nc-cary-town')).toEqual(consistentResult);

    // Opposite parity (even-year result vs odd-year register) still produces a conflict.
    const evenResult: DerivedCycleRow = { ...consistentResult, first: 2024 };
    const evenResults = new Map<string, DerivedCycleRow>([['nc-cary-town', evenResult]]);
    const registerForEven = ncMunicipalDerivedCycles({
      data,
      refs: [caryRef],
      resultCycles: evenResults,
      checkedAt,
    });
    const mergedConflict = mergeCycles({
      refs: [caryRef],
      results: evenResults,
      pages: registerForEven,
      held: new Map(),
      now,
    });
    expect(mergedConflict.conflicts).toHaveLength(1);
    expect(mergedConflict.cycles.has('nc-cary-town')).toBe(false);
  });

  it('carries the 209 verified single-title seats_up values (Sparta=3, Gamewell=2, excluding Fayetteville) through elections onto seats_up_next', async () => {
    const file = await loadNcMunicipalTerms();
    const byUnit = ncMunicipalTermsByUnit(file);
    const withSeatsUp = file.entries.filter((e) => e.seats_up !== undefined);
    expect(withSeatsUp).toHaveLength(209);

    expect(byUnit.get('census:110035')?.seatsUp).toBe(3); // Sparta town
    expect(byUnit.get('census:110050')?.seatsUp).toBe(2); // Gamewell town
    // Multi-title / non-fitting boards such as Fayetteville and Cary stay without seats_up.
    expect(byUnit.get('census:131717')?.seatsUp).toBeUndefined();
    expect(byUnit.get('census:131775')?.seatsUp).toBeUndefined();

    const checkedAt = '2026-12-28T12:00:00.000Z';
    const today = '2026-12-28';
    const now = new Date(checkedAt);
    const offices = [
      ncCouncilOffice('nc-sparta-town', 'census:110035', { seats: 5, body_size: 6 }),
      ncCouncilOffice('nc-gamewell-town', 'census:110050', { seats: 5, body_size: 6 }),
    ];
    const refs = [
      ncCouncilRef('nc-sparta-town', 'census:110035', { seats: 5, body_size: 6 }),
      ncCouncilRef('nc-gamewell-town', 'census:110050', { seats: 5, body_size: 6 }),
    ];
    const applied = applyNcMunicipalTerms({ data: byUnit, offices, officeRefs: refs, checkedAt });
    const cycles = ncMunicipalDerivedCycles({ data: byUnit, refs: applied.officeRefs, checkedAt });
    const built = buildElections({
      refs: applied.officeRefs.map((ref) => ({
        ref: { ...ref, derived_cycle: cycles.get(ref.slug) ?? null },
        statewide: false,
      })),
      rules: ncRules,
      state: 'NC',
      today,
      now,
      newestRetrievedOn: today,
      heldCycles: new Map(),
    });
    expect(built.contestsBySlug.get('nc-sparta-town')?.[0]?.seatsUp).toBe(3);
    expect(built.contestsBySlug.get('nc-gamewell-town')?.[0]?.seatsUp).toBe(2);

    const updated = applySeatsUpNext({
      offices: applied.offices,
      contestsBySlug: built.contestsBySlug,
      specialContestsBySlug: new Map(),
      today,
    });
    expect(updated.map((o) => [o.slug, o.seats_up_next])).toEqual([
      ['nc-sparta-town', 3],
      ['nc-gamewell-town', 2],
    ]);
  });

  it('moves municipalities whose 2027 votes were cancelled by S.L. 2026-25, S.L. 2026-18, and S.L. 2025-13 to 2028 or 2030', async () => {
    const data = ncMunicipalTermsByUnit(await loadNcMunicipalTerms());
    const checkedAt = '2026-12-30T12:00:00.000Z';
    const today = '2026-12-30';
    const now = new Date(checkedAt);

    const movedTo2028: readonly (readonly [
      string,
      string,
      'nc_municipal_partisan' | 'nc_municipal',
    ])[] = [
      ['nc-kannapolis-city', 'census:208949', 'nc_municipal_partisan'],
      ['nc-aberdeen-town', 'census:110093', 'nc_municipal_partisan'],
      ['nc-cameron-town', 'census:171238', 'nc_municipal_partisan'],
      ['nc-carthage-town', 'census:171239', 'nc_municipal_partisan'],
      ['nc-foxfire-village', 'census:131748', 'nc_municipal_partisan'],
      ['nc-pinebluff-town', 'census:131746', 'nc_municipal_partisan'],
      ['nc-pinehurst-village', 'census:171242', 'nc_municipal_partisan'],
      ['nc-robbins-town', 'census:171240', 'nc_municipal_partisan'],
      ['nc-southern-pines-town', 'census:171241', 'nc_municipal_partisan'],
      ['nc-taylortown-town', 'census:110094', 'nc_municipal_partisan'],
      ['nc-vass-town', 'census:131747', 'nc_municipal_partisan'],
      ['nc-whispering-pines-village', 'census:193815', 'nc_municipal_partisan'],
      ['nc-belville-town', 'census:191043', 'nc_municipal'],
      ['nc-bolivia-town', 'census:205060', 'nc_municipal'],
      ['nc-brookford-town', 'census:208953', 'nc_municipal'],
      ['nc-catawba-town', 'census:205065', 'nc_municipal'],
      ['nc-claremont-city', 'census:186779', 'nc_municipal'],
      ['nc-conover-city', 'census:212978', 'nc_municipal'],
      ['nc-hickory-city', 'census:208954', 'nc_municipal'],
      ['nc-long-view-town', 'census:131707', 'nc_municipal'],
      ['nc-maiden-town', 'census:171162', 'nc_municipal'],
      ['nc-marion-city', 'census:205076', 'nc_municipal'],
      ['nc-newton-city', 'census:208955', 'nc_municipal'],
      ['nc-old-fort-town', 'census:208974', 'nc_municipal'],
      ['nc-pink-hill-town', 'census:205075', 'nc_municipal'],
      ['nc-snow-hill-town', 'census:110072', 'nc_municipal'],
      ['nc-grantsboro-town', 'census:139457', 'nc_municipal'],
    ];

    const offices = movedTo2028.map(([slug, unitKey]) => ncCouncilOffice(slug, unitKey));
    const refs = movedTo2028.map(([slug, unitKey]) => ncCouncilRef(slug, unitKey));

    const applied = applyNcMunicipalTerms({ data, offices, officeRefs: refs, checkedAt });
    const cycles = ncMunicipalDerivedCycles({ data, refs: applied.officeRefs, checkedAt });
    const built = buildElections({
      refs: applied.officeRefs.map((ref) => ({
        ref: { ...ref, derived_cycle: cycles.get(ref.slug) ?? null },
        statewide: false,
      })),
      rules: ncRules,
      state: 'NC',
      today,
      now,
      newestRetrievedOn: today,
      heldCycles: new Map(),
    });

    for (const [slug, unitKey, expectedSchedule] of movedTo2028) {
      expect(data.get(unitKey)?.schedule, slug).toBe(expectedSchedule);
      const generalDates = built.elections
        .filter((e) => e.office_key === slug && e.kind === 'general' && e.election_date >= today)
        .map((e) => e.election_date);
      expect(
        generalDates.some((d) => d.startsWith('2027-')),
        `${slug} must not vote in 2027`,
      ).toBe(false);
      expect(generalDates[0], `${slug} next general must be 2028`).toBe('2028-11-07');
    }
  });
});

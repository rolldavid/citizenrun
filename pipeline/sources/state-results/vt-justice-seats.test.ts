import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BOfficeSchema } from '@citizenrun/shared';
import type { BOffice } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { placeGroup } from '../../stages/contests/resolve.ts';
import { loadLocalContestRules } from '../../stages/contests/rules.ts';
import {
  applyVerifiedBoardSizes,
  loadVerifiedBoardSizes,
  verifiedBoardSizesForState,
} from '../../stages/expand/board-sizes.ts';
import { attachGraduatedPowers } from '../../stages/expand/graduated-powers.ts';
import {
  applyVerifiedTermLengths,
  loadVerifiedTermLengths,
} from '../../stages/expand/term-lengths.ts';
import { matchCanonicalRowOfficer } from '../../stages/local/directory-match.ts';
import type { BodyOffice, DirectoryOfficeRecord } from '../../stages/local/directory-match.ts';
import { vtJusticeHoldings } from '../../stages/local/vt-justices.ts';
import type { RosterRead, StoredDirectories } from '../../stages/local/state.ts';
import { directoryHolderOf } from '../../stages/s09-local.ts';
import { OfficeRefRowSchema } from '../../stages/shared/office-ref.ts';
import type { OfficeRefRow } from '../../stages/shared/office-ref.ts';
import { loadRelevanceDefaults } from '../../stages/shared/reference.ts';
import { repoRoot } from '../../stages/shared/repo.ts';
import type { TemplateOutput } from '../../templates/output.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { justiceGroups, VT_JP } from '../state-local-rosters/vt-justices.ts';
import {
  VT_EXPECTED_JUSTICE_TOWNS,
  VT_JUSTICE_BALLOT_TOWN_SHARD_URL,
  extractVtBallotJusticeSeatCounts,
  vtJusticeConstitutionalCap,
} from './vt-justice-seats.ts';

type PilotUnit = {
  readonly key: string;
  readonly kind: string;
  readonly name: string;
  readonly POPULATION: number | null;
};

function vtJusticeOffice(overrides: Partial<BOffice> = {}): BOffice {
  return BOfficeSchema.parse({
    source_key: 'vt-justice-of-the-peace-orwell-town',
    slug: 'vt-justice-of-the-peace-orwell-town',
    jurisdiction_key: 'census:176574',
    district_key: 'tiger:cousub:5000153725',
    office_type_id: 'trial-judge',
    title: 'Justice of the peace, Orwell town',
    placeholder: false,
    seats: 7,
    body_size: 7,
    seats_up_next: null,
    vacant_seats_up_next: null,
    term_years: 2,
    term_limit_terms: null,
    partisan: true,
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

function vtJusticeRef(overrides: Partial<OfficeRefRow> = {}): OfficeRefRow {
  return OfficeRefRowSchema.parse({
    slug: 'vt-justice-of-the-peace-orwell-town',
    identity: 'census:176574|justices-of-the-peace-town-1000|tiger:cousub:5000153725',
    origin: 's04-expand',
    template_key: 'justices-of-the-peace-town-1000',
    office_type_id: 'trial-judge',
    jurisdiction_key: 'census:176574',
    jurisdiction_kind: 'township',
    district_key: 'tiger:cousub:5000153725',
    county_geoid: '50001',
    party: null,
    party_selection: null,
    partisan: true,
    schedule: 'vt_court_jp',
    track_set: 'vt_court_jp',
    stagger: [],
    stagger_group: null,
    seats: 7,
    body_size: 7,
    term_years: 2,
    pay_annual_cents: null,
    pay_range: null,
    template_seats: 7,
    population: 1255,
    ...overrides,
  });
}

describe('Vermont Justice of the Peace ballot seat counts and constitutional cap check', () => {
  it('enforces Vt. Const. ch. II, § 52 population tiers strictly as a ceiling check', () => {
    expect(vtJusticeConstitutionalCap(null)).toBeNull();
    expect(vtJusticeConstitutionalCap(-1)).toBeNull();
    expect(vtJusticeConstitutionalCap(100.5)).toBeNull();
    expect(vtJusticeConstitutionalCap(Number.NaN)).toBeNull();

    expect(vtJusticeConstitutionalCap(0)).toBe(5);
    expect(vtJusticeConstitutionalCap(446)).toBe(5);
    expect(vtJusticeConstitutionalCap(999)).toBe(5);

    expect(vtJusticeConstitutionalCap(1000)).toBe(7);
    expect(vtJusticeConstitutionalCap(1005)).toBe(7);
    expect(vtJusticeConstitutionalCap(1999)).toBe(7);

    expect(vtJusticeConstitutionalCap(2000)).toBe(10);
    expect(vtJusticeConstitutionalCap(2862)).toBe(10);
    expect(vtJusticeConstitutionalCap(2999)).toBe(10);

    expect(vtJusticeConstitutionalCap(3000)).toBe(12);
    expect(vtJusticeConstitutionalCap(4455)).toBe(12);
    expect(vtJusticeConstitutionalCap(4999)).toBe(12);

    expect(vtJusticeConstitutionalCap(5000)).toBe(15);
    expect(vtJusticeConstitutionalCap(44743)).toBe(15);
  });

  it('extracts ballot vote-for counts, skips ballot questions, fails closed on count mismatch, and holds towns above constitutional cap', () => {
    const sampleShard = {
      d: [
        {
          o: [
            { on: 'TOWN BALLOT QUESTION 1', tn: 'ORWELL', vf: 1, bq: { q: 'Approve budget?' } },
            { on: 'JUSTICE OF THE PEACE', tn: 'ORWELL', ctyn: 'ADDISON', vf: 5 },
            { on: 'JUSTICE OF THE PEACE', tn: 'LUNENBURG', ctyn: 'ESSEX', vf: 3 },
            { on: 'JUSTICE OF THE PEACE', tn: 'WALTHAM', ctyn: 'ADDISON', vf: 3 },
            { on: 'JUSTICE OF THE PEACE', tn: 'JAMAICA', ctyn: 'WINDHAM', vf: 7 },
            { on: 'JUSTICE OF THE PEACE', tn: 'NEWPORT CITY', ctyn: 'ORLEANS', vf: 15 },
            { on: 'JUSTICE OF THE PEACE', tn: 'PITTSFORD', ctyn: 'RUTLAND', vf: 12 },
            { on: 'JUSTICE OF THE PEACE', tn: 'ROCKINGHAM', ctyn: 'WINDHAM', vf: 15 },
            { on: 'JUSTICE OF THE PEACE', tn: 'BURLINGTON', ctyn: 'CHITTENDEN', vf: 15 },
          ],
        },
      ],
    };

    // Default expectedTowns = 247 fails closed when only 8 towns are present.
    const mismatch = extractVtBallotJusticeSeatCounts(sampleShard);
    expect(mismatch).toMatchObject({
      ok: false,
      reason: 'town_count_mismatch',
      expectedTowns: VT_EXPECTED_JUSTICE_TOWNS,
      actualTowns: 8,
    });

    // With explicit expectedTowns = 8 and 2020 Census populations (1 V.S.A. § 130):
    // Newport city (4,455 -> cap 12, vf 15), Pittsford (2,862 -> cap 10, vf 12), and
    // Rockingham (4,832 -> cap 12, vf 15) are held above the constitutional cap, while
    // Jamaica (1,005 -> cap 7, vf 7) and towns below cap (Orwell 5, Lunenburg 3, Waltham 3) pass.
    const censusPopulations = new Map<string, number>([
      ['Orwell town', 1239],
      ['Lunenburg town', 1246],
      ['Waltham town', 446],
      ['Jamaica town', 1005],
      ['Newport city', 4455],
      ['Pittsford town', 2862],
      ['Rockingham town', 4832],
      ['Burlington city', 44743],
    ]);
    const extracted = extractVtBallotJusticeSeatCounts(sampleShard, {
      expectedTowns: 8,
      censusPopulations,
    });
    expect(extracted.ok).toBe(true);
    if (!extracted.ok) return;
    expect(extracted.totalTowns).toBe(8);
    expect(extracted.totalBallotSeats).toBe(75);
    expect(extracted.accepted.map((e) => [e.name, e.kind, e.seats, e.constitutionalCap])).toEqual([
      ['Burlington city', 'city', 15, 15],
      ['Jamaica town', 'township', 7, 7],
      ['Lunenburg town', 'township', 3, 7],
      ['Orwell town', 'township', 5, 7],
      ['Waltham town', 'township', 3, 5],
    ]);
    expect(
      extracted.heldAboveCap.map((e) => [e.name, e.seats, e.censusPopulation, e.constitutionalCap]),
    ).toEqual([
      ['Newport city', 15, 4455, 12],
      ['Pittsford town', 12, 2862, 10],
      ['Rockingham town', 15, 4832, 12],
    ]);

    // Rejects invalid payloads, missing vf, and duplicate towns.
    expect(extractVtBallotJusticeSeatCounts(null)).toMatchObject({
      ok: false,
      reason: 'invalid_payload',
    });
    expect(
      extractVtBallotJusticeSeatCounts(
        { d: [{ o: [{ on: 'JUSTICE OF THE PEACE', tn: 'ORWELL', vf: 0 }] }] },
        { expectedTowns: 1 },
      ),
    ).toMatchObject({ ok: false, reason: 'invalid_vote_for' });
    expect(
      extractVtBallotJusticeSeatCounts(
        {
          d: [
            {
              o: [
                { on: 'JUSTICE OF THE PEACE', tn: 'ORWELL', vf: 5 },
                { on: 'JUSTICE OF THE PEACE', tn: 'Orwell', vf: 5 },
              ],
            },
          ],
        },
        { expectedTowns: 2 },
      ),
    ).toMatchObject({ ok: false, reason: 'duplicate_town' });
  });

  it('loads all 244 verified Vermont Justice of the Peace sizes (1,925 seats) and holds the 3 above-cap municipalities', async () => {
    const file = await loadVerifiedBoardSizes();
    const vtSizes = verifiedBoardSizesForState(file, 'VT');
    const jpRows = [...vtSizes.sizes.values()].filter((r) => r.officeTypeId === 'trial-judge');

    expect(jpRows).toHaveLength(244);
    expect(jpRows.reduce((sum, r) => sum + r.seats, 0)).toBe(1925);
    expect(jpRows.every((r) => r.sourceUrl === VT_JUSTICE_BALLOT_TOWN_SHARD_URL)).toBe(true);
    expect(jpRows.every((r) => r.replacesDefault === true)).toBe(true);

    // Cross-check every entry against the 247 non-village units in the VT Census fixture.
    const fixturePath = join(
      repoRoot(),
      'pipeline',
      'stages',
      'pilots',
      '__fixtures__',
      'vt',
      'courts',
      'units.json',
    );
    const units = JSON.parse(await readFile(fixturePath, 'utf8')) as PilotUnit[];
    const nonVillages = units.filter((u) => !u.name.endsWith(' village'));
    expect(nonVillages).toHaveLength(247);

    const byKey = new Map(jpRows.map((r) => [r.unitKey, r]));
    const omitted = nonVillages
      .filter((u) => !byKey.has(u.key))
      .map((u) => [u.key, u.name])
      .sort((a, b) => (a[0] < b[0] ? -1 : 1));
    expect(omitted).toEqual([
      ['census:176557', 'Newport city'],
      ['census:176635', 'Pittsford town'],
      ['census:176654', 'Rockingham town'],
    ]);

    // Spot-check key municipalities where ballot vf differs from annual Census estimate tiers.
    const seatsOf = (unitKey: string) => byKey.get(unitKey)?.seats;
    expect(seatsOf('census:176574')).toBe(5); // Orwell town (ballot 5 vs Census tier 7)
    expect(seatsOf('census:140627')).toBe(3); // Lunenburg town (ballot 3 vs Census tier 7)
    expect(seatsOf('census:205557')).toBe(3); // Waltham town (under 1,000, ballot 3)
    expect(seatsOf('census:176594')).toBe(5); // Brunswick town (under 1,000, ballot 5)
    expect(seatsOf('census:176652')).toBe(7); // Jamaica town (2020 Census 1,005, ballot 7)
    expect(seatsOf('census:209678')).toBe(9); // Underhill town (ballot 9 vs Census tier 12)
    expect(seatsOf('census:176591')).toBe(12); // Jericho town (ballot 12 vs Census tier 15)
    expect(seatsOf('census:176645')).toBe(14); // Northfield town (ballot 14 vs Census tier 15)
    expect(seatsOf('census:176576')).toBe(6); // Shoreham town (ballot 6 vs Census tier 7)
    expect(seatsOf('census:176660')).toBe(12); // Chester town (2020 Census 3,005, ballot 12)
    expect(seatsOf('census:187833')).toBe(12); // Hyde Park town (2020 Census 3,020, ballot 12)
    expect(seatsOf('census:135962')).toBe(12); // Poultney town (2020 Census 3,020, ballot 12)
    expect(seatsOf('census:211883')).toBe(12); // Westminster town (2020 Census 3,016, ballot 12)
    expect(seatsOf('census:176546')).toBe(15); // Burlington city
    expect(seatsOf('census:176547')).toBe(15); // Essex Junction city

    // 81 small-town placeholder entries graduate immediately; 163 >=1,000 entries wait for 2027-02-01.
    const immediate = jpRows.filter((r) => r.effectiveFrom === undefined);
    const deferred = jpRows.filter((r) => r.effectiveFrom === '2027-02-01');
    expect(immediate).toHaveLength(81);
    expect(deferred).toHaveLength(163);
  });

  it('graduates small-town placeholders immediately with 2-year terms and statutory powers while keeping sitting 2025-2026 justices intact until 2027-02-01', async () => {
    const [boardFile, vtTerms, relevanceDefaults] = await Promise.all([
      loadVerifiedBoardSizes(),
      loadVerifiedTermLengths('VT'),
      loadRelevanceDefaults(repoRoot()),
    ]);
    const vtSizes = verifiedBoardSizesForState(boardFile, 'VT');

    // Load data/templates/vt/courts.yaml to verify attachGraduatedPowers attaches all 3 BCA powers.
    const fragment = await fragmentTemplateForTest(
      join(repoRoot(), 'data', 'templates', 'vt', 'courts.yaml'),
      { stubKinds: { town: 'township' } },
    );
    const templateOut: TemplateOutput = {
      template: fragment.template,
      grounded: {},
    };

    const orwellOffice = vtJusticeOffice();
    const orwellRef = vtJusticeRef();
    const walthamOffice = vtJusticeOffice({
      source_key: 'vt-justice-of-the-peace-waltham-town',
      slug: 'vt-justice-of-the-peace-waltham-town',
      jurisdiction_key: 'census:205557',
      district_key: 'tiger:cousub:5000176375',
      title: 'Justice of the peace, Waltham town',
      placeholder: true,
      seats: 1,
      body_size: null,
      term_years: null,
    });
    const walthamRef = vtJusticeRef({
      slug: 'vt-justice-of-the-peace-waltham-town',
      identity: 'census:205557|justices-of-the-peace-town-by-vote|tiger:cousub:5000176375',
      template_key: 'justices-of-the-peace-town-by-vote',
      jurisdiction_key: 'census:205557',
      district_key: 'tiger:cousub:5000176375',
      seats: 1,
      body_size: null,
      template_seats: null,
      population: 451,
    });

    // Before 2027-02-01: Waltham graduates immediately to 3 seats + 2-year term + 3 BCA powers,
    // while Orwell keeps its 7-seat template count so sitting 2025-2026 justices are not dropped.
    const beforeFeb = applyVerifiedBoardSizes({
      data: vtSizes,
      offices: [orwellOffice, walthamOffice],
      officeRefs: [orwellRef, walthamRef],
      officePowers: [],
      checkedAt: '2026-12-27T12:00:00.000Z',
      today: '2026-12-27',
    });
    const orwellBefore = beforeFeb.offices.find((o) => o.slug === orwellOffice.slug);
    const walthamBefore = beforeFeb.offices.find((o) => o.slug === walthamOffice.slug);
    expect(orwellBefore?.seats).toBe(7);
    expect(walthamBefore?.placeholder).toBe(false);
    expect(walthamBefore?.seats).toBe(3);
    expect(walthamBefore?.body_size).toBe(3);

    const termed = applyVerifiedTermLengths({
      data: vtTerms,
      offices: beforeFeb.offices,
      officeRefs: beforeFeb.officeRefs,
      checkedAt: '2026-12-27T12:00:00.000Z',
    });
    expect(termed.offices.find((o) => o.slug === walthamOffice.slug)?.term_years).toBe(2);

    const powers = attachGraduatedPowers({
      state: 'VT',
      template: templateOut,
      offices: termed.offices,
      officeRefs: termed.officeRefs,
      officePowers: [],
      relevanceDefaults,
    });
    expect(
      powers.officePowers
        .filter((p) => p.office_key === walthamOffice.slug)
        .map((p) => p.power_id)
        .sort(),
    ).toEqual(['assessment-appeals', 'election-administration', 'poll-worker-appointments']);

    // Verify vtJusticeHoldings still seats Shoreham's 2 sitting 2025-2026 justices on 2027-01-31
    // (Shoreham ballot vf is 6, below Census tier 7, so effective_from 2027-02-01 protects it).
    const shorehamUnit = jurisdiction('census:176576', {
      name: 'Shoreham town',
      kind: 'township',
      state: 'VT',
      population: 1260,
      census_active: true,
    });
    const shorehamOffice = office('vt-justice-of-the-peace-shoreham-town', {
      jurisdiction_key: shorehamUnit.source_key,
      district_key: 'tiger:cousub:5000165050',
      office_type_id: 'trial-judge',
      title: 'Justice of the peace, Shoreham town',
      seats: 7,
      body_size: 7,
      partisan: true,
      term_years: 2,
    });
    const shorehamRef = officeRef(shorehamOffice.slug, {
      jurisdiction_key: shorehamUnit.source_key,
      district_key: 'tiger:cousub:5000165050',
      office_type_id: 'trial-judge',
      template_key: 'justices-of-the-peace-town-1000',
      jurisdiction_kind: 'township',
      county_geoid: '50001',
      schedule: 'vt_court_jp',
      track_set: 'vt_court_jp',
      seats: 7,
      body_size: 7,
      template_seats: 7,
      partisan: true,
      term_years: 2,
      population: 1260,
    });
    const shorehamBefore = applyVerifiedBoardSizes({
      data: vtSizes,
      offices: [shorehamOffice],
      officeRefs: [shorehamRef],
      officePowers: [],
      checkedAt: '2027-01-31T12:00:00.000Z',
      today: '2027-01-31',
    });
    const cell = (x: number, y: number, str: string) => ({ x, y, str, width: 20 });
    const header = [
      cell(22, 579, 'Last Updated:'),
      cell(60, 579, '12/4/2025'),
      cell(261, 558, '2025 - 2026 VERMONT JUSTICES OF THE PEACE'),
      cell(593, 578, 'Orange highlight = Information valid as of 2024'),
      cell(24, 542, 'COUNTY'),
      cell(60, 542, 'TOWN'),
      cell(125, 542, 'NAME'),
    ];
    const jpRows = (
      justiceGroups(
        [
          [
            ...header,
            cell(23, 533, 'Addison'),
            cell(60, 533, 'Shoreham'),
            cell(125, 533, 'Avery Sample'),
          ],
          [...header, cell(125, 533, 'Robin Example')],
        ],
        '2027-01-31',
      )?.rows ?? []
    )
      .map(directoryHolderOf)
      .filter((r) => r !== null);
    const read: RosterRead<StoredDirectories> = {
      state: 'VT',
      source: 'directories',
      read_at: '2027-01-31T09:00:00.000Z',
      read_on: '2027-01-31',
      payload: { rows: jpRows, outcomes: { [VT_JP]: 'ok' } },
    };
    const holdings = vtJusticeHoldings({
      read,
      units: [shorehamUnit],
      refs: shorehamBefore.officeRefs,
      records: new Map(shorehamBefore.offices.map((o) => [o.slug, o])),
      today: '2027-01-31',
      blocked: new Set(),
    });
    expect(holdings).toHaveLength(2);

    // On 2027-02-01 (4 V.S.A. § 491 term start): Orwell switches to 5 and Shoreham to 6.
    const onFeb1 = applyVerifiedBoardSizes({
      data: vtSizes,
      offices: [orwellOffice, shorehamOffice],
      officeRefs: [orwellRef, shorehamRef],
      officePowers: [],
      checkedAt: '2027-02-01T12:00:00.000Z',
      today: '2027-02-01',
    });
    expect(onFeb1.offices.find((o) => o.slug === orwellOffice.slug)?.seats).toBe(5);
    expect(onFeb1.offices.find((o) => o.slug === shorehamOffice.slug)?.seats).toBe(6);
  });

  it('matches Vermont Assistant Judges and Justices of the Peace in directory-match without colliding with Probate Judges or non-principal assistants', () => {
    const countyOffices: BodyOffice[] = [
      {
        slug: 'vt-chittenden-county-assistant-judge',
        unitKey: 'census:135927',
        officeTypeId: 'trial-judge',
        label: null,
        seats: 2,
      },
      {
        slug: 'vt-chittenden-county-probate-judge',
        unitKey: 'census:135927',
        officeTypeId: 'trial-judge',
        label: null,
        seats: 1,
      },
    ];
    const countyRecords = new Map<string, DirectoryOfficeRecord>([
      [
        'vt-chittenden-county-assistant-judge',
        {
          slug: 'vt-chittenden-county-assistant-judge',
          office_type_id: 'trial-judge',
          title: 'Chittenden County Assistant Judge',
          placeholder: false,
          seats: 2,
          body_size: 2,
        },
      ],
      [
        'vt-chittenden-county-probate-judge',
        {
          slug: 'vt-chittenden-county-probate-judge',
          office_type_id: 'trial-judge',
          title: 'Chittenden County Probate Judge',
          placeholder: false,
          seats: 1,
          body_size: 1,
        },
      ],
    ]);

    expect(
      matchCanonicalRowOfficer({
        officeTitle: 'Assistant Judge',
        seat: null,
        unitName: 'Chittenden County',
        unitOffices: countyOffices,
        records: countyRecords,
      }),
    ).toEqual({ slug: 'vt-chittenden-county-assistant-judge', seat: null });

    expect(
      matchCanonicalRowOfficer({
        officeTitle: 'Probate Judge',
        seat: null,
        unitName: 'Chittenden County',
        unitOffices: countyOffices,
        records: countyRecords,
      }),
    ).toEqual({ slug: 'vt-chittenden-county-probate-judge', seat: null });

    // Non-principal modifiers remain rejected even for Assistant Judge.
    for (const rejected of [
      'Acting Assistant Judge',
      'Deputy Assistant Judge',
      'Former Assistant Judge',
      'Assistant Clerk',
      "Assistant State's Attorney",
    ]) {
      expect(
        matchCanonicalRowOfficer({
          officeTitle: rejected,
          seat: null,
          unitName: 'Chittenden County',
          unitOffices: countyOffices,
          records: countyRecords,
        }),
        rejected,
      ).toBeNull();
    }

    // Town and city Justices of the Peace match cleanly.
    const townOffices: BodyOffice[] = [
      {
        slug: 'vt-justice-of-the-peace-orwell-town',
        unitKey: 'census:176574',
        officeTypeId: 'trial-judge',
        label: null,
        seats: 5,
      },
    ];
    const townRecords = new Map<string, DirectoryOfficeRecord>([
      [
        'vt-justice-of-the-peace-orwell-town',
        {
          slug: 'vt-justice-of-the-peace-orwell-town',
          office_type_id: 'trial-judge',
          title: 'Justice of the peace, Orwell town',
          placeholder: false,
          seats: 5,
          body_size: 5,
        },
      ],
    ]);
    expect(
      matchCanonicalRowOfficer({
        officeTitle: 'Justice of the Peace',
        seat: null,
        unitName: 'Orwell town',
        unitOffices: townOffices,
        records: townRecords,
      }),
    ).toEqual({ slug: 'vt-justice-of-the-peace-orwell-town', seat: null });
  });

  it('resolves vt-sos-open-results Justice of the Peace contests for both Vermont towns and cities', async () => {
    const rules = (await loadLocalContestRules()).filter(
      (r) => r.state === 'VT' && r.source === 'vt-sos-open-results',
    );
    const units = [
      {
        key: 'census:176574',
        kind: 'township' as const,
        name: 'Orwell town',
        folded: 'orwell town',
        countyGeoids: ['50001'],
        active: true,
      },
      {
        key: 'census:176546',
        kind: 'city' as const,
        name: 'Burlington city',
        folded: 'burlington city',
        countyGeoids: ['50007'],
        active: true,
      },
    ];
    const townPlaced = placeGroup(
      {
        source: 'vt-sos-open-results',
        electionDate: '2026-11-03',
        officeText: 'Justice of the Peace',
        districtText: 'Orwell town',
        jurisdictionText: 'Orwell town',
        countyFips: null,
      },
      rules,
      units,
      'VT',
    );
    expect(townPlaced).toMatchObject({
      unitKey: 'census:176574',
      label: null,
    });

    const cityPlaced = placeGroup(
      {
        source: 'vt-sos-open-results',
        electionDate: '2026-11-03',
        officeText: 'Justice of the Peace',
        districtText: 'Burlington city',
        jurisdictionText: 'Burlington city',
        countyFips: null,
      },
      rules,
      units,
      'VT',
    );
    expect(cityPlaced).toMatchObject({
      unitKey: 'census:176546',
      label: null,
    });
  });
});

// The District of Columbia's municipal family (D-950, D-671): the fragment
// `data/templates/dc/municipal.yaml` checked alone and read through `fragmentTemplateForTest`. Its
// one government type holds the Advisory Neighborhood Commissioners, one entry per commission and
// one fixed-label entry per single-member district numbered 10 or above, labelled with the official
// ids. It is expanded over the saved general-purpose unit of the District with the family's part on
// the District's holidays. Every expected value below is written by hand from the Office of Advisory
// Neighborhood Commissions' published list and the cited sections, never computed by the code under
// test.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { dcHolidays } from '@citizenrun/rules/states/dc/holidays';
import { dcMunicipalPart } from '@citizenrun/rules/states/dc/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'dc', 'municipal.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'dc', 'municipal');
const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');
/** The listing's one general-purpose unit of the District, CITY OF WASHINGTON DC. */
const CITY = 'census:124214';

/** Each commission with the number of its single-member districts, from its published list. */
const COMMISSIONS: readonly (readonly [id: string, smds: number])[] = [
  ['1A', 10],
  ['1B', 9],
  ['1C', 9],
  ['1D', 7],
  ['1E', 7],
  ['2A', 9],
  ['2B', 9],
  ['2C', 4],
  ['2D', 2],
  ['2E', 8],
  ['2F', 8],
  ['2G', 6],
  ['3A', 5],
  ['3B', 6],
  ['3C', 8],
  ['3D', 7],
  ['3E', 8],
  ['3F', 6],
  ['3G', 7],
  ['4A', 7],
  ['4B', 10],
  ['4C', 7],
  ['4D', 8],
  ['4E', 6],
  ['5A', 9],
  ['5B', 7],
  ['5C', 7],
  ['5D', 9],
  ['5E', 6],
  ['5F', 7],
  ['6A', 7],
  ['6B', 9],
  ['6C', 7],
  ['6D', 8],
  ['6E', 9],
  ['6/8F', 5],
  ['7B', 9],
  ['7C', 9],
  ['7D', 10],
  ['7E', 7],
  ['7F', 8],
  ['8A', 7],
  ['8B', 7],
  ['8C', 8],
  ['8D', 8],
  ['8E', 9],
];

/** The District's single-member district total, from the published list. */
const SMD_TOTAL = 345;

let fragment: FragmentTemplate;
let run: PilotRun;
let units: PilotUnits;
let dir: string;

/**
 * The fixture sections `fragmentTemplateForTest` adds (the chambers, the federal block and the
 * party committee) answered with no contest and no track: no assertion reads them.
 */
function stubPart(template: FragmentTemplate['template']): StateRulesPart {
  const entries = [
    ...template.legislature,
    ...template.party_committee.offices,
    template.federal.us_house,
    template.federal.us_senate,
  ];
  return {
    family: 'fixture-sections',
    schedules: [...new Set(entries.map((e) => e.schedule))],
    trackSets: [...new Set(entries.map((e) => e.track_set))],
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  const rules: StateRules = composeStateRules({
    state: 'DC',
    holidays: dcHolidays,
    parts: [dcMunicipalPart, stubPart(fragment.template)],
  });
  dir = await mkdtemp(join(tmpdir(), 'dc-municipal-'));
  const templatePath = join(dir, 'dc.yaml');
  await writeFile(templatePath, fragment.text);
  units = await loadPilotUnits(UNITS);
  run = await runPilotExpansion({ templatePath, rules, units, today: TODAY, now: NOW });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function municipality() {
  const type = fragment.template.government_types.find((t) => t.key === 'municipality');
  expect(type).toBeDefined();
  return type;
}

/** The labels an entry gives, by PIPE-expand's `{n}` substitution, written out here by hand. */
function labelsOf(pattern: string | null, count: number): string[] {
  if (pattern === null) return [];
  if (!pattern.includes('{n}')) return [pattern];
  return Array.from({ length: count }, (_, i) => pattern.replace('{n}', String(i + 1)));
}

describe('District of Columbia municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'DC' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("each of the part's ids is named by an entry of the fragment", () => {
    const named = fragment.template.government_types
      .filter((t) => t.kind === 'city' || t.kind === 'township')
      .flatMap((t) => t.offices);
    expect([...new Set(named.map((o) => o.schedule))].sort()).toEqual(
      [...dcMunicipalPart.schedules].sort(),
    );
    expect([...new Set(named.map((o) => o.track_set))].sort()).toEqual(
      [...dcMunicipalPart.trackSets].sort(),
    );
  });

  it('the District is one city type with the commissioners', () => {
    const types = fragment.template.government_types.filter(
      (t) => t.kind === 'city' || t.kind === 'township',
    );
    expect(types.map((t) => [t.key, t.kind, t.elected.value])).toEqual([
      ['municipality', 'city', true],
    ]);
    const offices = municipality()?.offices ?? [];
    // 46 commissions and the three districts numbered 10 (1A10, 4B10, 7D10): 49 of 120 entries.
    expect(offices).toHaveLength(49);
    expect(offices.length).toBeLessThanOrEqual(120);
    for (const o of offices) {
      expect(o.office_type, o.key).toBe('city-council');
      expect(o.title, o.key).toBe(
        'Advisory Neighborhood Commissioner, Single Member District {label}',
      );
      expect([
        o.seats.arrangement,
        o.schedule,
        o.track_set,
        o.partisan?.value,
        o.term_years?.value,
      ]).toEqual(['by_district', 'dc_muni_anc', 'dc_muni_anc_petition', false, 2]);
      expect(o.applies_to, o.key).toBeNull();
      expect(o.placeholder, o.key).toBeUndefined();
    }
  });

  it('ANC offices carry the official ids', () => {
    const offices = municipality()?.offices ?? [];
    const labels = offices.flatMap((o) =>
      labelsOf(o.seats.label_pattern, o.seats.district_count?.value ?? 0),
    );
    const official = COMMISSIONS.flatMap(([id, smds]) =>
      Array.from({ length: smds }, (_, i) => `${id}${String(i + 1).padStart(2, '0')}`),
    );
    expect(official).toHaveLength(SMD_TOTAL);
    expect([...labels].sort()).toEqual([...official].sort());
    expect(new Set(labels).size).toBe(SMD_TOTAL);
    // Entry keys: one per commission, and one per district numbered 10 or above.
    expect(offices.map((o) => o.key).filter((k) => /\d{2}$/.test(k))).toEqual([
      'anc-1a10',
      'anc-4b10',
      'anc-7d10',
    ]);
    expect(offices.find((o) => o.key === 'anc-68f')?.seats.label_pattern).toBe('6/8F0{n}');
    expect(offices.find((o) => o.key === 'anc-34g')?.seats.label_pattern).toBe('3G0{n}');
    expect(offices.find((o) => o.key === 'anc-1a10')?.seats.label_pattern).toBe('1A10');
  });

  it('every count is cited to the published list of its commission', () => {
    for (const o of municipality()?.offices ?? []) {
      const count = o.seats.district_count;
      expect(count?.source_url, o.key).toMatch(
        /^https:\/\/oanc\.dc\.gov\/anc-profile\/anc-[0-9a-g]+$/,
      );
      // The quote is the last id the entry labels, as the list prints it.
      const last = labelsOf(o.seats.label_pattern, count?.value ?? 0).at(-1);
      expect(count?.quote, o.key).toBe(last);
    }
  });

  it('each saved unit expands to its offices', () => {
    // The saved unit is the District's one city: kind city, the type every entry applies to.
    expect(units.jurisdictions.map((j) => [j.source_key, j.kind])).toEqual([
      [CITY, 'city'],
      ['state:DC', 'state'],
    ]);
    const offices = officesOf(run, CITY);
    // One office of one seat per single-member district, on a district that falls back to the
    // District (no single-member-district layer is loaded), labelled with its official id.
    expect(offices).toHaveLength(SMD_TOTAL);
    const official = COMMISSIONS.flatMap(([id, smds]) =>
      Array.from({ length: smds }, (_, i) => `${id}${String(i + 1).padStart(2, '0')}`),
    );
    const prefix = 'Advisory Neighborhood Commissioner, Single Member District ';
    expect(offices.map((o) => o.title.slice(prefix.length)).sort()).toEqual([...official].sort());
    for (const o of offices) {
      const label = o.title.slice(prefix.length);
      expect(o.title.startsWith(prefix), o.title).toBe(true);
      expect(
        [o.office_type_id, o.seats, o.placeholder, o.seats_up_next, o.district_key],
        o.title,
      ).toEqual([
        'city-council',
        1,
        false,
        1,
        `parent_fallback:${CITY}:${label.toLowerCase().replace('/', '-')}`,
      ]);
    }
    expect(officesOf(run, 'state:DC')).toEqual([]);
  });

  it('ANC elections follow the schedule', () => {
    // The window runs from 400 days before 15 January 2026 to 1,095 days after it: the generals of
    // 3 November 2026 and 7 November 2028, no party (D.C. Code §§ 1-309.04(b), 1-309.06(a)).
    for (const o of officesOf(run, CITY)) {
      expect(
        electionsOf(run, o.slug).map((e) => [e.election_date, e.kind, e.party]),
        o.title,
      ).toEqual([
        ['2026-11-03', 'general', null],
        ['2028-11-07', 'general', null],
      ]);
    }
    // 2026: the petition of 25 electors is filed with the Board by 5:00 p.m. on Wednesday
    // 5 August, the 90th day before the election.
    const smd = officesOf(run, CITY).find((o) => o.title.endsWith(' 6/8F05'));
    const general = electionsOf(run, smd?.slug ?? '').find((e) => e.election_date === '2026-11-03');
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [
        t.track,
        t.petition_opens,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.signatures,
        t.where_to_file,
      ]),
    ).toEqual([
      [
        'nonpartisan',
        null,
        null,
        '2026-08-05',
        '17:00',
        25,
        'District of Columbia Board of Elections',
      ],
    ]);
  });
});

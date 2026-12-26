// South Dakota's statewide family (D-950, D-951): its fragment checked alone, validated with the
// family's rules part, and expanded over the saved state unit and stage 2's office refs. Every
// expected value is written by hand from the fragment, the saved units and the cited sections, never
// computed by the code under test. The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { sdRules } from '@citizenrun/rules/states/sd';
import { sdHolidays } from '@citizenrun/rules/states/sd/holidays';
import { sdStatewidePart } from '@citizenrun/rules/states/sd/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { cachedPayInForce } from '../../pay/appropriations.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { chamberEligibility } from '../expand/eligibility.ts';
import { buildKnownBodies } from '../s02-known.ts';
import { district, GROUNDED, knownInput } from '../s02-known.fixtures.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'sd', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'sd', 'statewide');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');
const STATE = 'state:SD';

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (its
 * government types, special districts and party committee), answered with no contest and no track:
 * no assertion reads them.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['sd_county_general', 'sd_local_odd', 'sd_state_primary', 'sd_state_general'],
  trackSets: ['sd_nonpartisan', 'sd_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'SD',
  holidays: sdHolidays,
  parts: [sdStatewidePart, stubSections],
});

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'sd-statewide-'));
  const templatePath = join(dir, 'sd.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(UNITS),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function office(title: string) {
  const found = officesOf(run, STATE).filter((o) => o.title === title);
  expect(found, title).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error(`no office ${title}`);
  }
  return only;
}

function dates(title: string): readonly string[] {
  return electionsOf(run, office(title).slug).map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );
}

/** Each office of the fragment: title, office type and seats (art. IV, §§ 1, 2, 7; 49-1-2; 3-12C-203). */
const OFFICES = [
  ['Governor of South Dakota', 'governor', 1],
  ['Lieutenant Governor of South Dakota', 'statewide-executive-other', 1],
  ['South Dakota Secretary of State', 'secretary-of-state', 1],
  ['South Dakota Attorney General', 'attorney-general', 1],
  ['South Dakota State Auditor', 'statewide-executive-other', 1],
  ['South Dakota State Treasurer', 'state-treasurer', 1],
  ['South Dakota Commissioner of School and Public Lands', 'oil-gas-land-commission', 1],
  ['South Dakota Public Utilities Commissioner', 'utility-commission', 3],
  [
    'South Dakota Retirement System Board of Trustees, trustees elected by member and employer groups',
    'pension-board',
    14,
  ],
] as const;

const CONVENTION_OFFICES = [
  'South Dakota Secretary of State',
  'South Dakota Attorney General',
  'South Dakota State Auditor',
  'South Dakota State Treasurer',
  'South Dakota Commissioner of School and Public Lands',
] as const;

/** The labels stage 2 gives an SLDL key: the last three characters with leading zeros removed. */
function label(districtKey: string): string {
  return districtKey.slice(-3).replace(/^0+/, '');
}

describe('SD statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'SD' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'SD',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    expect(fragment.stubbed).not.toContain('statewide');
    expect(fragment.stubbed).not.toContain('legislature');
    expect(fragment.template.legislature.map((chamber) => chamber.office_type)).toEqual([
      'state-senate',
      'state-house',
    ]);
  });

  it("every id of the part is named by the fragment, and every id it names is the part's", async () => {
    const own = parseYaml(await readFile(FRAGMENT, 'utf8'), 'statewide.yaml');
    const text = JSON.stringify(own);
    const named = new Set(
      [...text.matchAll(/"(?:schedule|track_set)":"([a-z0-9_]+)"/g)].map((m) => m[1]),
    );
    expect([...named].sort()).toEqual(
      [...new Set([...sdStatewidePart.schedules, ...sdStatewidePart.trackSets])].sort(),
    );
  });

  it('applies the approved 2027 session salary in its own year with independent chamber proofs', async () => {
    const input = await knownInput({
      state: 'SD',
      stateFips: '46',
      stateName: 'South Dakota',
      districts: [
        district('SD', 'tiger:sldu:46001', 'State Senate District 1'),
        district('SD', 'tiger:sldl:46001', 'State House District 1'),
      ],
      rules: sdRules,
      openStates: [],
      legislators: [],
    });
    const source = 'https://boardsandcommissions.sd.gov/bcuploads/20261020m_draft.pdf';
    for (const [today, senateProof, active] of [
      ['2026-12-31', true, false],
      ['2027-01-01', true, true],
      ['2027-06-30', false, true],
      ['2027-12-31', true, true],
      ['2028-01-01', true, false],
    ] as const) {
      const grounded = {
        'legislature.1.pay': GROUNDED,
        ...(senateProof ? { 'legislature.0.pay': GROUNDED } : {}),
      };
      const known = buildKnownBodies({
        ...input,
        today,
        now: new Date(today),
        template: { ...run.template, grounded },
      });
      const members = known.offices.filter((o) => o.office_type_id.startsWith('state-'));
      expect(members).toHaveLength(2);
      for (const office of members) {
        const paid = active && (office.office_type_id === 'state-house' || senateProof);
        expect([
          office.pay_kind,
          office.pay_period,
          office.pay_amount_cents,
          office.pay_annual_cents,
        ]).toEqual(paid ? ['salary', 'year', 1649200, 1649200] : [null, null, null, null]);
        const meta = office.field_meta['pay_annual_cents'];
        expect(meta?.source_url).toBe(paid ? source : undefined);
        if (paid)
          expect(meta?.quote).toContain(
            '2027 session salary for members of the Legislature to $16,492',
          );
      }
      expect(cachedPayInForce({ source_url: source, quote: null }, today, 1649200)).toBe(active);
      expect(
        known.officeRefs
          .filter((r) => r.office_type_id.startsWith('state-'))
          .every((r) => r.pay_annual_cents === null),
      ).toBe(true);
    }
  });

  it('the House counts follow the statute', async () => {
    // 2-2-46: two representatives per district; Districts 26 and 28 each two single-member districts.
    const house = fragment.template.legislature.find((c) => c.office_type === 'state-house');
    expect(house?.seats_per_district?.count.value).toBe(2);
    expect(house?.seats_per_district?.arrangement).toBe('together');
    expect(house?.seats_by_district?.map((item) => [item.districts, item.count.value])).toEqual([
      [['26A', '26B', '28A', '28B'], 1],
    ]);
    // Every one-member label is a label stage 2 gives an SLDL district, and every other SLDL
    // label is a district number from 1 to 35 other than 26 and 28.
    const units = await loadPilotUnits(UNITS);
    const labels = units.knownRefs
      .filter((r) => r.office_type_id === 'state-house')
      .map((r) => label(r.district_key))
      .sort();
    expect(labels.filter((l) => /[A-Z]/.test(l))).toEqual(['26A', '26B', '28A', '28B']);
    const numbered = labels.filter((l) => /^\d+$/.test(l)).map(Number);
    expect(numbered).toHaveLength(33);
    expect(numbered.includes(26) || numbered.includes(28)).toBe(false);
    // Stage 2's own seat counts agree: one for each lettered district, two for the others.
    const seats = new Map(
      units.knownRefs
        .filter((r) => r.office_type_id === 'state-house')
        .map((r) => [label(r.district_key), r.seats]),
    );
    expect(['26A', '26B', '28A', '28B'].map((l) => seats.get(l))).toEqual([1, 1, 1, 1]);
    expect(new Set(numbered.map((n) => seats.get(String(n))))).toEqual(new Set([2]));
    const senate = fragment.template.legislature.find((c) => c.office_type === 'state-senate');
    expect(senate?.seats_per_district).toBeNull();
  });

  it('stage 2 holds the two chambers and the federal offices', async () => {
    // 2-2-42: thirty-five senators; 2-2-44: seventy representatives in thirty-five districts, two of
    // which are each split in two (33 two-member offices and 4 one-member offices).
    const units = await loadPilotUnits(UNITS);
    const count = (type: string) => units.knownRefs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([35, 37, 1, 2]);
  });

  it('each saved unit expands to its offices', () => {
    for (const [title, type, seats] of OFFICES) {
      const found = office(title);
      expect([found.office_type_id, found.seats, found.district_key], title).toEqual([
        type,
        seats,
        'tiger:state:46',
      ]);
    }
    expect(officesOf(run, STATE)).toHaveLength(OFFICES.length);
    expect(office('Governor of South Dakota').partisan).toBe(true);
    expect(office('Lieutenant Governor of South Dakota').partisan).toBeNull();
  });

  it('elections follow the schedules', () => {
    // The 2026 primary (12-2-1, June 2) of the three recognized parties, the runoff eight weeks later
    // (12-6-51.1, July 28) and the general (12-2-2, November 3); the next Governor in 2030.
    expect(dates('Governor of South Dakota')).toEqual([
      '2026-06-02 primary democratic',
      '2026-06-02 primary libertarian',
      '2026-06-02 primary republican',
      '2026-07-28 primary_runoff democratic',
      '2026-07-28 primary_runoff libertarian',
      '2026-07-28 primary_runoff republican',
      '2026-11-03 general',
      '2030-06-04 primary democratic',
      '2030-06-04 primary libertarian',
      '2030-06-04 primary republican',
      '2030-07-30 primary_runoff democratic',
      '2030-07-30 primary_runoff libertarian',
      '2030-07-30 primary_runoff republican',
      '2030-11-05 general',
    ]);
    // The lieutenant governor with the Governor (art. IV, § 2), the convention officers at the
    // general (12-5-21; art. IV, § 7).
    expect(dates('Lieutenant Governor of South Dakota')).toEqual([
      '2026-11-03 general',
      '2030-11-05 general',
    ]);
    for (const title of CONVENTION_OFFICES) {
      expect(dates(title), title).toEqual(['2026-11-03 general', '2030-11-05 general']);
    }
    // 49-1-2: one commissioner at each general election (2026 and 2028 in the window).
    const commissioner = dates('South Dakota Public Utilities Commissioner');
    expect(commissioner.map((d) => `${d.slice(0, 4)} ${d.slice(11)}`)).toEqual([
      '2026 general',
      '2028 general',
    ]);
    // 3-12C-204: the board runs its own elections.
    expect(
      dates(
        'South Dakota Retirement System Board of Trustees, trustees elected by member and employer groups',
      ),
    ).toEqual([]);
  });

  it('the party petition and the independent certificate', () => {
    const governor = office('Governor of South Dakota');
    const elections = electionsOf(run, governor.slug);
    const tracksOf = (kind: string, party: string | null) => {
      const election = elections.find((e) => e.kind === kind && e.party === party);
      return run.deadlines.tracks
        .filter((t) => t.election_key === election?.source_key)
        .map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time]);
    };
    // The 2026 calendar: petitions by March 31; independent certificates by April 28.
    expect(tracksOf('primary', 'republican')).toEqual([
      ['party_primary', '2026-01-01', '2026-03-31', '17:00'],
    ]);
    expect(tracksOf('general', null)).toEqual([
      ['independent', '2026-01-01', '2026-04-28', '17:00'],
    ]);
    expect(tracksOf('primary_runoff', 'republican')).toEqual([]);
  });

  it('a convention office has no party primary track', () => {
    const attorney = office('South Dakota Attorney General');
    const keys = new Set(electionsOf(run, attorney.slug).map((e) => e.source_key));
    const tracks = run.deadlines.tracks.filter((t) => keys.has(t.election_key));
    expect(tracks.map((t) => t.track)).toEqual(['independent', 'independent']);
  });

  it('the running mate files nothing', () => {
    const lieutenant = office('Lieutenant Governor of South Dakota');
    const keys = new Set(electionsOf(run, lieutenant.slug).map((e) => e.source_key));
    expect(run.deadlines.tracks.filter((t) => keys.has(t.election_key))).toEqual([]);
  });
});

const CODE = 'https://sdlegislature.gov/api/Statutes/';

/**
 * The powers the statute pass read for each office of the family, in power id order (the order
 * the expansion writes them): [power, relevance, page].
 */
const STATUTE_POWERS: Readonly<Record<string, readonly (readonly [string, number, string])[]>> = {
  'Governor of South Dakota': [
    ['oil-gas-permits', 1, '1-41-19'],
    ['state-education-policy', 1, '1-45-6.1'],
    ['state-legislation', 2, '0N-4-4'],
  ],
  'Lieutenant Governor of South Dakota': [['state-legislation', 1, '0N-4-5']],
  'South Dakota Secretary of State': [
    ['election-administration', 2, '12-4-37'],
    ['election-rules-enforcement', 2, '12-27-29.1'],
  ],
  'South Dakota Attorney General': [['charging-decisions', 2, '1-11-1']],
  'South Dakota State Treasurer': [
    ['pension-investment', 2, '4-5-13'],
    ['public-fund-investment', 2, '1-10-1'],
  ],
  'South Dakota Commissioner of School and Public Lands': [
    ['pension-investment', 2, '4-5-13'],
    ['public-fund-investment', 2, '4-5-13'],
    ['state-land-leasing', 3, '5-7-1'],
  ],
  'South Dakota Public Utilities Commissioner': [
    ['large-load-contracts', 3, '49-34A-8.3'],
    ['utility-rates', 3, '49-34A-6'],
    ['utility-resource-plans', 3, '49-41B-4'],
  ],
  'South Dakota Retirement System Board of Trustees, trustees elected by member and employer groups':
    [['pension-investment', 1, '3-12C-209']],
};

/** SDCL 3-1-2: the first Monday of January after the election. */
const FIRST_MONDAY_OF_JANUARY = {
  month: 1,
  day: null,
  nth_weekday: { n: 1, weekday: 'mon' },
  year_offset: 1,
};

const ART_3_3 = `${CODE}0N-3-3.html`;
const ART_3_4 = `${CODE}0N-3-4.html`;
const ART_3_12 = `${CODE}0N-3-12.html`;
const SDCL_12_6_3_1 = `${CODE}12-6-3.1.html`;

describe('South Dakota statute pass, statewide', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: join(repoRoot(), 'data', 'templates', 'sd'),
      rules: sdRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function mergedOffice(title: string) {
    const found = officesOf(merged, STATE).filter((o) => o.title === title);
    expect(found, title).toHaveLength(1);
    const [only] = found;
    if (only === undefined) {
      throw new Error(`no office ${title}`);
    }
    return only;
  }

  function entry(key: string) {
    const found = merged.template.template.statewide.find((e) => e.key === key);
    if (found === undefined) {
      throw new Error(`no statewide entry ${key}`);
    }
    return found;
  }

  it('statute powers carry their quotes', () => {
    for (const [title, powers] of Object.entries(STATUTE_POWERS)) {
      const office = mergedOffice(title);
      const rows = merged.expand.officePowers.filter((p) => p.office_key === office.slug);
      expect(
        rows.map((p) => [p.power_id, p.relevance, p.source_url]),
        title,
      ).toEqual(
        powers.map(([power, relevance, page]) => [power, relevance, `${CODE}${page}.html`]),
      );
      // Each row carries the template's own quote for that power.
      const quotes = new Map(
        merged.template.template.statewide
          .filter((e) => e.title === title)
          .flatMap((e) => e.powers.map((p) => [p.power, p.quote] as const)),
      );
      for (const row of rows) {
        expect(row.quote, `${title} ${row.power_id}`).toBe(quotes.get(row.power_id));
        expect(row.quote?.length ?? 0, `${title} ${row.power_id}`).toBeGreaterThan(40);
      }
    }
    // Spot checks of the quoted words, copied from the cited sections.
    const quoteOf = (key: string, power: string) =>
      entry(key).powers.find((p) => p.power === power)?.quote;
    expect(quoteOf('public-utilities-commissioner', 'utility-rates')).toContain(
      'authorized, empowered and directed to regulate all rates',
    );
    expect(quoteOf('commissioner-of-school-and-public-lands', 'state-land-leasing')).toContain(
      'shall conduct all leasing of mineral interests owned by the state',
    );
    expect(quoteOf('state-treasurer', 'pension-investment')).toContain(
      'the state treasurer, the commissioner of school and public lands, and the executive director of the South Dakota Retirement System shall serve as ex officio voting members',
    );
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    // The State Auditor's type has no national default; the office carries its cited claims-audit,
    // warrant-refusal, and State Board of Finance powers (SDCL §§ 4-9-2, 4-9-7, 4-1-1).
    expect(defaults.get('statewide-executive-other') ?? []).toEqual([]);
    expect(entry('state-auditor').powers.map((p) => [p.power, p.relevance, p.citation])).toEqual([
      ['public-fund-investment', 2, 'SDCL § 4-9-2'],
      ['public-fund-investment', 2, 'SDCL § 4-9-7'],
      ['public-fund-investment', 2, 'SDCL § 4-1-1'],
    ]);
    const auditor = mergedOffice('South Dakota State Auditor');
    expect(
      merged.expand.officePowers
        .filter((p) => p.office_key === auditor.slug)
        .map((p) => [p.power_id, p.relevance, p.source_url]),
    ).toEqual([['public-fund-investment', 2, 'https://sdlegislature.gov/api/Statutes/4-9-2.html']]);
    // Both chambers carry the constitutional lawmaking powers (S.D. Const. art. III, § 1).
    for (const chamber of merged.template.template.legislature) {
      expect(
        chamber.powers.map((p) => [p.power, p.relevance, p.citation]),
        chamber.office_type,
      ).toEqual([
        ['state-legislation', 2, 'S.D. Const. art. III, § 1'],
        ['state-health-law', 2, 'S.D. Const. art. III, § 1'],
      ]);
    }
    // A pass entry replaces its type's defaults: the Attorney General's default
    // labor-law-enforcement is not carried.
    const attorney = mergedOffice('South Dakota Attorney General');
    expect(
      merged.expand.officePowers
        .filter((p) => p.office_key === attorney.slug)
        .map((p) => p.power_id),
    ).toEqual(['charging-decisions']);
  });

  it("legislators carry the constitution's qualifications", () => {
    const incompatible =
      "may not be a judge or court clerk, secretary of state, attorney general, state's attorney, recorder, sheriff, collector of public moneys or member of Congress, or hold any lucrative office under the United States, South Dakota or a foreign government";
    const duringTerm =
      'during the term, may not be appointed or elected to a civil office created, or whose pay was raised, during that term, or receive a civil appointment from the Governor, the Governor and Senate or the Legislature';
    const disqualified =
      'not convicted of bribery, perjury or another infamous crime, and not a collector or holder of public money who has failed to account for and pay over all of it';
    const expected = [
      ['min_age', '21', ART_3_3],
      ['residency', 'resident of South Dakota for the two years before the election', ART_3_3],
      [
        'residency',
        'resident of the district when signing the declaration of candidacy',
        SDCL_12_6_3_1,
      ],
      ['registered_voter', 'qualified elector in the district', ART_3_3],
      ['outside_employment_ban', incompatible, ART_3_3],
      ['outside_employment_ban', duringTerm, ART_3_12],
      ['other', 'United States citizen', ART_3_3],
      ['other', disqualified, ART_3_4],
    ];
    for (const chamber of ['state-senate', 'state-house'] as const) {
      expect(
        chamberEligibility(merged.template, chamber, `state:SD|${chamber}`)?.map((e) => [
          e.kind,
          e.value,
          e.source_url,
        ]),
        chamber,
      ).toEqual(expected);
    }
    // Each chamber quotes its own sentence of art. III, § 3.
    const age = (chamber: string) =>
      chamberEligibility(merged.template, chamber, `state:SD|${chamber}`)?.find(
        (e) => e.kind === 'min_age',
      )?.quote;
    expect(age('state-senate')).toMatch(/^No person is eligible for the office of senator/);
    expect(age('state-house')).toMatch(/^No person is eligible for the office of representative/);
  });

  it('terms start as the law says', () => {
    const keys = [
      'governor',
      'lieutenant-governor',
      'secretary-of-state',
      'attorney-general',
      'state-auditor',
      'state-treasurer',
      'commissioner-of-school-and-public-lands',
    ];
    for (const key of keys) {
      const start = entry(key).term_start;
      expect([start?.value, start?.source_url, start?.citation], key).toEqual([
        FIRST_MONDAY_OF_JANUARY,
        `${CODE}3-1-2.html`,
        'SDCL 3-1-2',
      ]);
    }
    // The Governor elected in 2026 takes office on Monday, January 4, 2027; in 2030, on Monday,
    // January 6, 2031 (January 1 is a Friday in 2027 and a Wednesday in 2031).
    const rule = entry('governor').term_start?.value;
    expect(
      rule === undefined ? null : [termStartDate(rule, 2026), termStartDate(rule, 2030)],
    ).toEqual(['2027-01-04', '2031-01-06']);
    // Not written: the commissioners' "first Tuesday after the first Monday in January" (SDCL
    // 49-1-2), which the rule's shape cannot state; the trustees' (3-12C-204 fixes only the day a
    // term expires); and the chambers' (no section read fixes when a legislator's term begins).
    expect(entry('public-utilities-commissioner').term_start).toBeNull();
    expect(entry('sdrs-elected-trustees').term_start).toBeNull();
    for (const chamber of merged.template.template.legislature) {
      expect(chamber.term_start?.value, chamber.office_type).toEqual({
        month: 1,
        day: null,
        nth_weekday: { n: 2, weekday: 'tue' },
        year_offset: 1,
      });
      expect(
        chamber.term_start ? termStartDate(chamber.term_start.value, 2026) : null,
        chamber.office_type,
      ).toBe('2027-01-12');
    }
  });
});

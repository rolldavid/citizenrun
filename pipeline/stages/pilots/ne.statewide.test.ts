// Nebraska's statewide family (D-950, D-951): its fragment checked alone, validated with the family's
// rules part, and expanded over the saved state unit and stage 2's office refs. Every expected value
// is written by hand from the fragment, the saved units and the cited sections, never computed by
// the code under test. The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { neHolidays } from '@citizenrun/rules/states/ne/holidays';
import { neRules } from '@citizenrun/rules/states/ne';
import { neStatewidePart } from '@citizenrun/rules/states/ne/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { chamberEligibility } from '../expand/eligibility.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ne', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ne', 'statewide');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');
const STATE = 'state:NE';

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (its
 * government types, special districts and party committee), answered with no contest and no track:
 * no assertion reads them.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['ne_county_general', 'ne_local_odd', 'ne_state_primary'],
  trackSets: ['ne_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'NE',
  holidays: neHolidays,
  parts: [neStatewidePart, stubSections],
});

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'ne-statewide-'));
  const templatePath = join(dir, 'ne.yaml');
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

const EXECUTIVES = [
  ['Governor of Nebraska', 'governor'],
  ['Lieutenant Governor of Nebraska', 'statewide-executive-other'],
  ['Nebraska Secretary of State', 'secretary-of-state'],
  ['Nebraska Attorney General', 'attorney-general'],
  ['Nebraska State Treasurer', 'state-treasurer'],
  ['Nebraska Auditor of Public Accounts', 'statewide-executive-other'],
] as const;

const commissioner = (n: number) => `Public Service Commissioner, District ${String(n)}`;

/** The 2026 statewide primary of each recognized party (32-401; the 2026 list) and the general. */
const PARTISAN_2026 = [
  '2026-05-12 primary democratic',
  '2026-05-12 primary legal_marijuana_now',
  '2026-05-12 primary libertarian',
  '2026-05-12 primary republican',
  '2026-11-03 general',
];

describe('NE statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'NE' })).toEqual({ ok: true });
  });

  it('the merged fragment validates with the part', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'NE',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    expect(fragment.stubbed).not.toContain('statewide');
    expect(fragment.stubbed).not.toContain('legislature');
    expect(fragment.template.legislature.map((chamber) => chamber.office_type)).toEqual([
      'state-senate',
    ]);
  });

  it("every id of the part is named by the fragment, and every id it names is the part's", async () => {
    const own = parseYaml(await readFile(FRAGMENT, 'utf8'), 'statewide.yaml');
    const text = JSON.stringify(own);
    const named = new Set(
      [...text.matchAll(/"(?:schedule|track_set)":"([a-z0-9_]+)"/g)].map((m) => m[1]),
    );
    expect([...named].sort()).toEqual(
      [...neStatewidePart.schedules, ...neStatewidePart.trackSets].sort(),
    );
  });

  it('each saved unit expands to its offices', () => {
    for (const [title, type] of EXECUTIVES) {
      const found = office(title);
      expect([found.office_type_id, found.seats, found.district_key], title).toEqual([
        type,
        1,
        'tiger:state:31',
      ]);
    }
    // The commission's districts have no loaded layer: each is a fallback on the state.
    for (const n of [1, 2, 3, 4, 5]) {
      const found = office(commissioner(n));
      expect([found.office_type_id, found.seats, found.district_key]).toEqual([
        'utility-commission',
        1,
        `parent_fallback:${STATE}:public-service-commission-district-${String(n)}`,
      ]);
    }
    expect(office('Governor of Nebraska').partisan).toBe(true);
  });

  it('stage 2 holds one chamber of 49 members and the federal offices', async () => {
    // Neb. Const. art. III, sec. 1: "a Legislature consisting of one chamber"; 32-508: "forty-nine
    // legislative districts". The saved refs come from stage 2, before the template was written.
    const units = await loadPilotUnits(UNITS);
    const count = (type: string) => units.knownRefs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([49, 0, 3, 2]);
  });

  it('elections follow the schedules', () => {
    // The window runs from 2025-10-27 to 2029-11-30. The executive officers in 1994 and each four
    // years (32-506, 32-507); the Lieutenant Governor at the general only (32-619.01).
    const partisan2030 = [
      '2030-05-14 primary democratic',
      '2030-05-14 primary legal_marijuana_now',
      '2030-05-14 primary libertarian',
      '2030-05-14 primary republican',
      '2030-11-05 general',
    ];
    const partisan2032 = [
      '2032-05-11 primary democratic',
      '2032-05-11 primary legal_marijuana_now',
      '2032-05-11 primary libertarian',
      '2032-05-11 primary republican',
      '2032-11-02 general',
    ];
    for (const [title] of EXECUTIVES) {
      expect(dates(title), title).toEqual(
        title === 'Lieutenant Governor of Nebraska'
          ? ['2026-11-03 general', '2030-11-05 general']
          : [...PARTISAN_2026, ...partisan2030],
      );
    }
    // 32-509(2): district two in 1996 and each six years; four and five in 1992 (the next in the
    // window is the following cycle's); one and three in 1994 (next is 2030).
    expect(dates(commissioner(2))).toEqual([...PARTISAN_2026, ...partisan2032]);
    for (const n of [4, 5]) {
      const years = dates(commissioner(n)).map((d) => d.slice(0, 4));
      expect(years).toHaveLength(5);
      expect(new Set(years)).toEqual(new Set(['2028']));
    }
    expect(dates(commissioner(1))).toEqual(partisan2030);
    expect(dates(commissioner(3))).toEqual(partisan2030);
  });

  it('incumbents and others have separate deadlines', () => {
    const governor = office('Governor of Nebraska');
    const primary = electionsOf(run, governor.slug).find(
      (e) => e.kind === 'primary' && e.party === 'republican',
    );
    const tracks = run.deadlines.tracks
      .filter((t) => t.election_key === primary?.source_key)
      .map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time]);
    // The 2026 calendar: filing from 5 January; incumbents by 17 February, others by 2 March, at 5 PM.
    expect(tracks).toEqual([
      ['incumbent', '2026-01-05', '2026-02-17', '17:00'],
      ['party_primary', '2026-01-05', '2026-03-02', '17:00'],
      ['write_in', '2026-01-05', '2026-05-01', '17:00'],
    ]);
  });

  it('the running mate files nothing', () => {
    const lieutenant = office('Lieutenant Governor of Nebraska');
    const keys = new Set(electionsOf(run, lieutenant.slug).map((e) => e.source_key));
    expect(run.deadlines.tracks.filter((t) => keys.has(t.election_key))).toEqual([]);
  });
});

// The statute pass (D-941, D-942) on the merged template, the folder data/templates/ne/, with the
// registered module, over the same saved state unit. Every expected value is written by hand from
// the cited sections. The expansion writes an office's power rows in power id order.
const MERGED = join(repoRoot(), 'data', 'templates', 'ne');
const NELEG = 'https://nebraskalegislature.gov/laws/';

describe('Nebraska statute pass, statewide', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: neRules,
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

  function powersOf(title: string) {
    const slug = mergedOffice(title).slug;
    return merged.expand.officePowers.filter((p) => p.office_key === slug);
  }

  function summary(title: string) {
    return powersOf(title).map((p) => [p.power_id, p.relevance, p.source_url]);
  }

  it('statute powers carry their quotes', () => {
    // Neb. Const. art. IV, secs. 15 and 28, art. VII, sec. 6; 72-1237(1); 57-904; 70-1003(1)(b).
    expect(summary('Governor of Nebraska')).toEqual([
      ['assessment-appeals', 1, `${NELEG}articles.php?article=IV-28`],
      ['oil-gas-permits', 1, `${NELEG}statutes.php?statute=57-904`],
      ['pension-investment', 1, `${NELEG}statutes.php?statute=72-1237`],
      ['public-fund-investment', 1, `${NELEG}statutes.php?statute=72-1237`],
      ['state-land-leasing', 1, `${NELEG}articles.php?article=VII-6`],
      ['state-legislation', 2, `${NELEG}articles.php?article=IV-15`],
      ['utility-resource-plans', 1, `${NELEG}statutes.php?statute=70-1003`],
    ]);
    expect(
      powersOf('Governor of Nebraska').find((p) => p.power_id === 'state-legislation')?.quote,
    ).toBe(
      'Every bill passed by the Legislature, before it becomes a law, shall be presented to the Governor. If he approves he shall sign it, and thereupon it shall become a law, but if he does not approve or reduces any item or items of appropriations, he shall return it with his objections to the Legislature',
    );
    // III-10: the Lieutenant Governor presides and votes only on a tie.
    expect(
      powersOf('Lieutenant Governor of Nebraska').map((p) => [p.power_id, p.relevance, p.quote]),
    ).toEqual([
      [
        'state-legislation',
        1,
        'The Lieutenant Governor shall preside, but shall vote only when the Legislature is equally divided.',
      ],
    ]);
    // 32-202 supervises the elections the county officials conduct; 32-201 decides disputed points
    // of election law until the courts change them.
    expect(summary('Nebraska Secretary of State')).toEqual([
      ['election-administration', 2, `${NELEG}statutes.php?statute=32-202`],
      ['election-rules-enforcement', 2, `${NELEG}statutes.php?statute=32-201`],
    ]);
    // 84-204: the county attorneys' powers, held in every county beside them.
    expect(summary('Nebraska Attorney General')).toEqual([
      ['charging-decisions', 2, `${NELEG}statutes.php?statute=84-204`],
    ]);
    // 77-2301(1): the Treasurer banks the state's money; the Investment Council invests it, and the
    // pension default is not carried (a nonvoting member of the council, 72-1237(1)).
    expect(
      powersOf('Nebraska State Treasurer').map((p) => [p.power_id, p.relevance, p.quote]),
    ).toEqual([
      [
        'public-fund-investment',
        2,
        'The State Treasurer shall deposit, and at all times keep on deposit for safekeeping, in the state or national banks, or some of them doing business in this state and of approved standing and responsibility, the amount of money in his or her hands belonging to the several current funds in the state treasury.',
      ],
    ]);
    // 66-1804(1) natural gas utilities and 57-1407(4) oil pipeline routes, for every district; the
    // electric defaults are not carried (power plants are the Power Review Board's, 70-1012(1)).
    for (const n of [1, 2, 3, 4, 5]) {
      const rows = powersOf(commissioner(n));
      expect(
        rows.map((p) => [p.power_id, p.relevance, p.source_url]),
        commissioner(n),
      ).toEqual([
        ['oil-gas-permits', 3, `${NELEG}statutes.php?statute=57-1407`],
        ['utility-rates', 3, `${NELEG}statutes.php?statute=66-1804`],
      ]);
      expect(rows[0]?.quote).toBe(
        'An application under the Major Oil Pipeline Siting Act shall be approved if the proposed route of the major oil pipeline is determined by the Public Service Commission to be in the public interest.',
      );
    }
  });

  it('defaults are replaced only where the statute speaks', () => {
    // 84-304(3)(a): the Auditor examines state accounts and expenditures, quoted with no fallback.
    expect(summary('Nebraska Auditor of Public Accounts')).toEqual([
      ['public-fund-investment', 2, `${NELEG}statutes.php?statute=84-304`],
    ]);
    expect(powersOf('Nebraska Auditor of Public Accounts')[0]?.quote).toContain(
      'books, accounts, vouchers, records, and expenditures',
    );
  });

  it('the chamber carries its constitutional powers', () => {
    // Art. III, sec. 1 (lawmaking, the type's two defaults) and art. VII, sec. 6 (the approval of
    // the Board of Educational Lands and Funds), read by stage 2 for every legislative office.
    const [chamber] = merged.template.template.legislature;
    expect(chamber?.powers.map((p) => [p.power, p.relevance, p.source_url])).toEqual([
      ['state-legislation', 2, `${NELEG}articles.php?article=III-1`],
      ['state-health-law', 2, `${NELEG}articles.php?article=III-1`],
      ['state-land-leasing', 1, `${NELEG}articles.php?article=VII-6`],
    ]);
  });

  it("legislators carry the constitution's qualifications", () => {
    // Art. III, sec. 8 (a registered voter, 21, a year in the district) and sec. 9 (no federal or
    // paid state office).
    expect(
      chamberEligibility(merged.template, 'state-senate', 'state:NE|state-senate')?.map((e) => [
        e.kind,
        e.value,
        e.source_url,
      ]),
    ).toEqual([
      ['min_age', '21', `${NELEG}articles.php?article=III-8`],
      [
        'residency',
        'resident of the district for the one year before the election, unless absent on the public business of the United States or of Nebraska',
        `${NELEG}articles.php?article=III-8`,
      ],
      [
        'registered_voter',
        'registered voter on the date of the general election',
        `${NELEG}articles.php?article=III-8`,
      ],
      [
        'outside_employment_ban',
        'may not hold an office under the United States or a paid office under Nebraska',
        `${NELEG}articles.php?article=III-9`,
      ],
    ]);
    expect(chamberEligibility(merged.template, 'state-house', 'state:NE|state-house')).toBeNull();
  });

  it('governor term start follows art. XVII sec. 5 and other unstated entries stay unset', () => {
    const { template } = merged.template;
    expect(template.legislature.map((c) => c.term_start?.value)).toEqual([
      {
        kind: 'on_or_after',
        month: 1,
        from_day: 3,
        weekday: 'wed',
        year_offset: 1,
      },
    ]);
    const legStart = template.legislature[0]?.term_start;
    expect(legStart ? termStartDate(legStart.value, 2026) : null).toBe('2027-01-06');
    for (const [title] of EXECUTIVES) {
      const entry = template.statewide.find((e) => e.title === title);
      if (entry?.key === 'governor') {
        expect(entry.term_start?.value, title).toEqual({
          kind: 'on_or_after',
          month: 1,
          from_day: 3,
          weekday: 'thu',
          year_offset: 1,
        });
        expect(entry.roster_url).toBe('https://governor.nebraska.gov/');
      } else {
        expect(entry?.term_start, title).toBeNull();
      }
    }
    for (const n of [1, 2, 3, 4, 5]) {
      const entry = template.statewide.find((e) => e.title === commissioner(n));
      expect(entry?.term_start, commissioner(n)).toBeNull();
    }
  });
});

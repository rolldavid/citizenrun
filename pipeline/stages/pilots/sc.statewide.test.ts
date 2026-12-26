// South Carolina's statewide family (D-950): its fragment checked alone, and the fragment expanded
// over the saved state unit and stage 2's office refs with the family's part. Stage 2 ran before
// the state had a template, so its refs carry no schedule; the test gives five of them what stage 2
// gives a ref from the fragment's legislature and federal entries, written by hand. Every expected
// value below is worked by hand from the fragment, the saved units and the cited sections, never
// computed by the code under test. The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { scRules } from '@citizenrun/rules/states/sc';
import { scHolidays } from '@citizenrun/rules/states/sc/holidays';
import { scStatewidePart } from '@citizenrun/rules/states/sc/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { chamberEligibility } from '../expand/eligibility.ts';
import { buildKnownBodies } from '../s02-known.ts';
import { district, knownInput } from '../s02-known.fixtures.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'sc', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'sc', 'statewide');
const TODAY = '2026-12-09';
const NOW = new Date('2026-12-09T12:00:00.000Z');
const STATE = 'state:SC';

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (its party
 * committee), answered with no contest and no track: no assertion reads them.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['sc_state_primary'],
  trackSets: ['sc_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'SC',
  holidays: scHolidays,
  parts: [scStatewidePart, stubSections],
});

/** What stage 2 gives a ref from the fragment (PIPE-known-bodies), by district, written by hand. */
const FROM_FRAGMENT: Readonly<Record<string, Partial<OfficeRefRow>>> = {
  // Every Senate district: group A, elected 2024 and every four years.
  'tiger:sldu:45001': {
    schedule: 'sc_senate',
    track_set: 'sc_partisan',
    partisan: true,
    stagger: [{ group: 'A', seats: 1, every: 4, first: 2024 }],
    stagger_group: 'A',
    term_years: 4,
  },
  'tiger:sldl:45001': {
    schedule: 'sc_state_federal',
    track_set: 'sc_partisan',
    partisan: true,
    stagger: [{ group: 'A', seats: 1, every: 2, first: 2024 }],
    stagger_group: 'A',
    term_years: 2,
  },
  'tiger:cd:4501': { schedule: 'sc_state_federal', track_set: 'sc_partisan', partisan: true },
};

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;
let refs: readonly OfficeRefRow[];

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'sc-statewide-'));
  const templatePath = join(dir, 'sc.yaml');
  await writeFile(templatePath, fragment.text);
  const units = await loadPilotUnits(UNITS);
  refs = units.knownRefs.map((ref) => {
    const own = FROM_FRAGMENT[ref.district_key];
    if (own !== undefined) {
      return { ...ref, ...own };
    }
    // The U.S. Senate seat of the class elected in 2026.
    if (ref.office_type_id === 'us-senate' && ref.stagger[0]?.first === 2026) {
      return { ...ref, schedule: 'sc_state_federal', track_set: 'sc_partisan', partisan: true };
    }
    return ref;
  });
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: { ...units, knownRefs: refs },
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function refOf(predicate: (ref: OfficeRefRow) => boolean): OfficeRefRow {
  const found = refs.filter(predicate);
  expect(found).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error('no such ref');
  }
  return only;
}

function stateOffice(title: string) {
  const found = officesOf(run, STATE).filter((o) => o.title === title);
  expect(found, title).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error(`no office ${title}`);
  }
  return only;
}

function dates(slug: string): readonly string[] {
  return electionsOf(run, slug).map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );
}

// The second Tuesday in June, the second primaries two weeks later, and the general.
const Y2026 = [
  '2026-06-09 primary democratic',
  '2026-06-09 primary republican',
  '2026-06-23 primary_runoff democratic',
  '2026-06-23 primary_runoff republican',
  '2026-11-03 general',
];
const Y2028 = [
  '2028-06-13 primary democratic',
  '2028-06-13 primary republican',
  '2028-06-27 primary_runoff democratic',
  '2028-06-27 primary_runoff republican',
  '2028-11-07 general',
];

const STATEWIDE_TITLES: readonly (readonly [string, string])[] = [
  ['Governor of South Carolina', 'governor'],
  ['Lieutenant Governor of South Carolina', 'statewide-executive-other'],
  ['Secretary of State of South Carolina', 'secretary-of-state'],
  ['Attorney General of South Carolina', 'attorney-general'],
  ['South Carolina State Treasurer', 'state-treasurer'],
  ['South Carolina Comptroller General', 'state-treasurer'],
  ['South Carolina Commissioner of Agriculture', 'statewide-executive-other'],
];

describe('SC statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'SC' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'SC',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    expect(fragment.stubbed).not.toContain('statewide');
    expect(fragment.stubbed).not.toContain('legislature');
    expect(fragment.template.statewide.map((entry) => entry.key)).toEqual([
      'governor',
      'lieutenant-governor',
      'secretary-of-state',
      'attorney-general',
      'state-treasurer',
      'comptroller-general',
      'commissioner-of-agriculture',
    ]);
    expect(fragment.template.legislature.map((chamber) => chamber.office_type)).toEqual([
      'state-senate',
      'state-house',
    ]);
  });

  it('no judge or commission office from the General Assembly’s elections', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    expect(text).not.toMatch(/office_type: '?(state-appellate-judge|utility-commission)/);
    const types = officesOf(run, STATE).map((o) => o.office_type_id);
    expect(types).not.toContain('state-appellate-judge');
    expect(types).not.toContain('utility-commission');
  });

  it('every id the part exports is named by the fragment', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    for (const id of scStatewidePart.schedules) {
      expect(text).toContain(`schedule: '${id}'`);
    }
    for (const id of scStatewidePart.trackSets) {
      expect(text).toContain(`track_set: '${id}'`);
    }
  });

  it('each saved unit expands to its offices', () => {
    for (const [title, type] of STATEWIDE_TITLES) {
      const office = stateOffice(title);
      expect([office.office_type_id, office.seats, office.district_key], title).toEqual([
        type,
        1,
        'tiger:state:45',
      ]);
    }
    // Stage 2's refs: 46 Senate districts, 124 House districts, 7 congressional districts and the
    // two U.S. Senate seats.
    const count = (type: string) => refs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([46, 124, 7, 2]);
  });

  it('elections follow the schedules', () => {
    // The window runs past 2028. The constitutional officers are elected every other even year
    // after 1970 (S.C. Const. art. IV, § 3; art. VI, § 7): 2026 in the window.
    for (const [title] of STATEWIDE_TITLES) {
      if (title.startsWith('Lieutenant')) {
        continue;
      }
      expect(dates(stateOffice(title).slug), title).toEqual([
        ...Y2026,
        '2030-06-11 primary democratic',
        '2030-06-11 primary republican',
        '2030-06-25 primary_runoff democratic',
        '2030-06-25 primary_runoff republican',
        '2030-11-05 general',
      ]);
    }
    // The Lieutenant Governor is elected jointly with the Governor at the general only.
    expect(dates(stateOffice('Lieutenant Governor of South Carolina').slug)).toEqual([
      '2026-11-03 general',
      '2030-11-05 general',
    ]);
    // Every Senate seat in 2024 and 2028; every House district every even year.
    expect(dates(refOf((r) => r.district_key === 'tiger:sldu:45001').slug)).toEqual(Y2028);
    expect(dates(refOf((r) => r.district_key === 'tiger:sldl:45001').slug)).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
    expect(dates(refOf((r) => r.district_key === 'tiger:cd:4501').slug)).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
  });

  it('the March filing period and the July petitions', () => {
    // The 2026 calendar: noon on 16 March to noon on 30 March for a party candidate; petitions by
    // noon on 15 July for the general.
    const governor = stateOffice('Governor of South Carolina');
    const elections = electionsOf(run, governor.slug);
    const primary = elections.find((e) => e.kind === 'primary' && e.party === 'republican');
    const general = elections.find((e) => e.kind === 'general');
    const runoff = elections.find((e) => e.kind === 'primary_runoff');
    const shape = (key: string | undefined) =>
      tracksOf(run, key ?? '').map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time]);
    expect(shape(primary?.source_key)).toEqual([
      ['party_primary', '2026-03-16', '2026-03-30', '12:00'],
    ]);
    expect(shape(general?.source_key)).toEqual([['independent', null, '2026-07-15', '12:00']]);
    expect(shape(runoff?.source_key)).toEqual([]);
    // The Lieutenant Governor files no paper of its own.
    const lieutenant = stateOffice('Lieutenant Governor of South Carolina');
    for (const election of electionsOf(run, lieutenant.slug)) {
      expect(tracksOf(run, election.source_key)).toEqual([]);
    }
  });
});

// The statute pass (D-941, D-942) on the merged folder data/templates/sc, expanded with the
// registered module over this family's saved state unit. Every expected value is written by hand
// from the fragment's entries and the sections they quote. The expansion writes an office's power
// rows in power id order.
describe('South Carolina statute pass, statewide', () => {
  const MERGED = join(repoRoot(), 'data', 'templates', 'sc');
  const CODE = (chapter: string) => `https://www.scstatehouse.gov/code/${chapter}.php`;
  const CONST = (article: string) => `https://www.scstatehouse.gov/scconstitution/${article}.pdf`;

  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: scRules,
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

  function quoteOf(title: string, power: string) {
    return powersOf(title).find((p) => p.power_id === power)?.quote;
  }

  const RSIC =
    '(A) There is established the "Retirement System Investment Commission" (RSIC) consisting of eight members, seven of which have voting privileges, as follows: (1) two members appointed by the Governor, one of which is an active member of the South Carolina Retirement System, Police Officers Retirement System, the Judges and Solicitors Retirement System, or the National Guard Retirement System;';

  it('statute powers carry their quotes', () => {
    // Art. IV, sec. 21 (the veto), and the appointment of the State Election Commission
    // (7-3-10(A)), the insurance director who approves rates (38-3-10), two members of the
    // Retirement System Investment Commission (9-16-315(A)(1)) and the Public Service Authority's
    // board (58-31-20(A)(1)).
    expect(summary('Governor of South Carolina')).toEqual([
      ['election-administration', 1, CODE('t07c003')],
      ['insurance-rate-review', 1, CODE('t38c003')],
      ['pension-investment', 1, CODE('t09c016')],
      ['public-power-governance', 1, CODE('t58c031')],
      ['state-legislation', 2, CONST('A04')],
    ]);
    expect(quoteOf('Governor of South Carolina', 'state-legislation')).toBe(
      'Every bill or joint resolution which shall have passed the General Assembly, except on a question of adjournment, shall, before it becomes a law, be presented to the Governor, and if he approves he shall sign it; if not, he shall return it, with his objections, to the house in which it originated',
    );
    expect(quoteOf('Governor of South Carolina', 'pension-investment')).toBe(RSIC);
    // Art. V, sec. 24: the chief prosecuting officer supervises; the circuit solicitors charge.
    expect(
      powersOf('Attorney General of South Carolina').map((p) => [p.power_id, p.relevance, p.quote]),
    ).toEqual([
      [
        'charging-decisions',
        2,
        'The Attorney General shall be the chief prosecuting officer of the State with authority to supervise the prosecution of all criminal cases in courts of record.',
      ],
    ]);
    // 11-9-660(A): the Treasurer invests the State's funds; the Commission, not the Treasurer,
    // invests the retirement systems' assets, and the Treasurer names one of its members.
    expect(summary('South Carolina State Treasurer')).toEqual([
      ['pension-investment', 1, CODE('t09c016')],
      ['public-fund-investment', 3, CODE('t11c009')],
    ]);
    expect(quoteOf('South Carolina State Treasurer', 'public-fund-investment')).toBe(
      'The State Treasurer has full power to invest and reinvest all funds of the State in any of the following:',
    );
    expect(quoteOf('South Carolina State Treasurer', 'pension-investment')).toBe(
      `${RSIC} (2) one member appointed by the State Treasurer;`,
    );
    // The Comptroller General names one member of the Commission (9-16-315(A)(3)); its type's
    // public-fund default is not carried.
    expect(summary('South Carolina Comptroller General')).toEqual([
      ['pension-investment', 1, CODE('t09c016')],
    ]);
    expect(quoteOf('South Carolina Comptroller General', 'pension-investment')).toBe(
      `${RSIC} (2) one member appointed by the State Treasurer; (3) one member appointed by the Comptroller General;`,
    );
    // Every row of an entry with powers is the entry's own: power, relevance, quote and page.
    for (const entry of merged.template.template.statewide) {
      if (entry.powers.length === 0) {
        continue;
      }
      const rows = powersOf(entry.title)
        .map((p) => [p.power_id, p.relevance, p.quote, p.source_url])
        .sort();
      const seen = new Set<string>();
      const own = entry.powers
        .filter((p) => {
          if (seen.has(p.power)) return false;
          seen.add(p.power);
          return true;
        })
        .map((p) => [p.power, p.relevance, p.quote, p.source_url])
        .sort();
      expect(rows, entry.key).toEqual(own);
    }
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The Secretary of State carries its cited S.C. Code § 7-17-300 canvass-recording duty in
    // place of the two unquoted national defaults.
    expect(
      powersOf('Secretary of State of South Carolina').map((p) => [
        p.power_id,
        p.relevance,
        p.quote,
      ]),
    ).toEqual([
      [
        'election-administration',
        1,
        'The Secretary of State shall record in his office, in a book to be kept by him for that purpose, each certified statement and determination which shall be delivered to him by the Board of State Canvassers and every dissent or protest that shall have been delivered to him by a canvasser.',
      ],
    ]);
    // The Lieutenant Governor and Commissioner of Agriculture carry their cited constitutional and
    // statutory powers.
    expect(
      powersOf('Lieutenant Governor of South Carolina').map((p) => [
        p.power_id,
        p.relevance,
        p.source_url,
      ]),
    ).toEqual([['state-legislation', 1, 'https://www.scstatehouse.gov/scconstitution/A04.pdf']]);
    expect(
      powersOf('South Carolina Commissioner of Agriculture').map((p) => [
        p.power_id,
        p.relevance,
        p.source_url,
      ]),
    ).toEqual([
      ['public-health-programs', 2, CODE('t46c003')],
      ['soil-water-conservation', 1, CODE('t46c003')],
    ]);
  });

  it('uses the current annual base salary and its chamber citation on every district', async () => {
    const districts = refs
      .filter((r) => r.office_type_id === 'state-house' || r.office_type_id === 'state-senate')
      .map((r) => district('SC', r.district_key, r.district_key));
    const known = buildKnownBodies(
      await knownInput({
        state: 'SC',
        stateFips: '45',
        stateName: 'South Carolina',
        today: TODAY,
        now: NOW,
        districts,
        template: merged.template,
        rules: scRules,
      }),
    );
    for (const [type, count, quote] of [
      ['state-senate', 46, 'SENATORS @ $10,400'],
      ['state-house', 124, 'REPRESENTATIVES @ $10,400'],
    ] as const) {
      const offices = known.offices.filter((o) => o.office_type_id === type);
      expect(offices).toHaveLength(count);
      const chamberRefs = known.officeRefs.filter((r) => r.office_type_id === type);
      expect(chamberRefs).toHaveLength(count);
      expect(chamberRefs.every((r) => r.pay_annual_cents === null)).toBe(true);
      for (const office of offices) {
        expect(office, office.district_key).toMatchObject({
          pay_kind: 'salary',
          pay_period: 'year',
          pay_amount_cents: 1_040_000,
          pay_annual_cents: 1_040_000,
          field_meta: {
            pay_annual_cents: {
              source_url: 'https://www.scstatehouse.gov/sess126_2025-2026/appropriations2026/tap1a',
              quote,
            },
          },
        });
      }
    }
  });

  it("legislators carry the constitution's qualifications", () => {
    // Art. III, sec. 7 (a qualified elector of the district, the age, residence in the district at
    // filing, the felony and election-offence bar), art. II, sec. 4 (the elector's citizenship) and
    // art. III, sec. 24 (no other office of profit or trust).
    for (const [type, age] of [
      ['state-senate', '25'],
      ['state-house', '21'],
    ] as const) {
      expect(
        chamberEligibility(merged.template, type, `state:SC|${type}`)?.map((e) => [
          e.kind,
          e.value,
          e.source_url,
        ]),
        type,
      ).toEqual([
        ['min_age', age, CONST('A03')],
        ['residency', 'legal resident of the district when filing for the office', CONST('A03')],
        [
          'registered_voter',
          'qualified elector in the district at the time of the election',
          CONST('A03'),
        ],
        [
          'outside_employment_ban',
          'may not hold an office or position of profit or trust under South Carolina, the United States or any other power, other than in the militia, a fire department, as a constable or as a notary public',
          CONST('A03'),
        ],
        [
          'other',
          'citizen of the United States and of South Carolina (a qualified elector)',
          CONST('A02'),
        ],
        [
          'other',
          'not convicted of, and no plea of guilty or nolo contendere to, a felony or an election offense the section lists, unless pardoned or filing fifteen years or more after the sentence, probation and parole end',
          CONST('A03'),
        ],
      ]);
    }
  });

  it('terms start as the law says', () => {
    // Art. III, sec. 10: the Monday after the general election, which falls on the first Tuesday
    // after the first Monday in November (art. III, sec. 8; 7-13-10), so always the second Monday
    // of November of the election year.
    const { template } = merged.template;
    for (const chamber of template.legislature) {
      expect(chamber.term_start?.value, chamber.office_type).toEqual({
        month: 11,
        day: null,
        nth_weekday: { n: 2, weekday: 'mon' },
        year_offset: 0,
      });
      expect(chamber.term_start?.citation).toBe('S.C. Const. art. III, § 10');
      const rule = chamber.term_start?.value;
      expect(
        rule === undefined ? null : [termStartDate(rule, 2026), termStartDate(rule, 2028)],
      ).toEqual(['2026-11-09', '2028-11-13']);
    }
    for (const entry of template.statewide) {
      if (entry.key === 'governor') {
        expect(entry.term_start?.value, entry.key).toEqual({
          kind: 'on_or_after',
          month: 1,
          from_day: 9,
          weekday: 'wed',
          year_offset: 1,
        });
        expect(entry.term_start === null ? null : termStartDate(entry.term_start.value, 2026)).toBe(
          '2027-01-13',
        );
        expect(entry.roster_url).toBe('https://governor.sc.gov/');
      } else {
        expect(entry.term_start, entry.key).toBeNull();
      }
    }
  });
});

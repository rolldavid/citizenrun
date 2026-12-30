// Maine's municipal family (D-950): the fragment `data/templates/me/municipal.yaml` checked alone
// and expanded with `fragmentTemplateForTest` and the family's rules part over saved units of Knox
// County (23013): Rockland city, Appleton town and Matinicus Isle plantation. Every expected value
// below is written by hand from the fragment, its cited sections and the capture's listing rows,
// never computed by the code under test. Only this family's offices (the city and town government
// types) are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { meRules } from '@citizenrun/rules/states/me';
import { meMunicipalPart } from '@citizenrun/rules/states/me/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'me', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'me', 'municipal');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');

const ROCKLAND_CITY = 'census:166165'; // population 7,060
const APPLETON_TOWN = 'census:166239'; // population 1,452
const MATINICUS_ISLE_PLANTATION = 'census:166242'; // population 50

/**
 * The sections `fragmentTemplateForTest` takes from the fixture template (the legislature, the
 * federal block and the party block) name the fixture's ids under the state's prefix. They are other
 * families' sections, so their ids answer nothing here.
 */
const STUBBED_SECTIONS: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['me_state_general', 'me_state_primary'],
  trackSets: ['me_partisan', 'me_nonpartisan', 'me_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'me-municipal-'));
  const templatePath = join(dir, 'me.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules: composeStateRules({
      state: 'ME',
      // The family test runs on the federal list; the state's holidays are the statewide family's.
      holidays: (year) => ({ state: 'ME', year, holidays: federalHolidays(year) }),
      parts: [STUBBED_SECTIONS, meMunicipalPart],
    }),
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

type Row = readonly [
  title: string,
  type: string,
  seats: number,
  termYears: number | null,
  placeholder: boolean,
];

function rows(key: string): Row[] {
  return officesOf(run, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.term_years, o.placeholder])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function officeTitled(key: string, title: string) {
  const found = officesOf(run, key).find((o) => o.title === title);
  expect(found, title).toBeDefined();
  return found;
}

describe('Maine municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'ME' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("each of the part's ids is named by an entry of the fragment", () => {
    expect(fragment.template.government_types.map((t) => [t.key, t.kind])).toEqual([
      ['city', 'city'],
      ['town', 'township'],
    ]);
    const named = fragment.template.government_types.flatMap((t) => t.offices);
    expect([...new Set(named.map((o) => o.schedule))]).toEqual(meMunicipalPart.schedules);
    expect([...new Set(named.map((o) => o.track_set))]).toEqual(meMunicipalPart.trackSets);
  });

  it('each saved unit expands to its offices', () => {
    // A city: the council its charter sizes (30-A M.R.S. 2555 defers to the charter), as the
    // council's placeholder office.
    expect(rows(ROCKLAND_CITY)).toEqual([
      ['Rockland city City Council', 'city-council', 1, null, true],
    ]);
    // A town: the select board of three for one year when the town has fixed neither (2526(4)(A)),
    // and the moderator of its meeting (2524(2), 2525(1)).
    expect(rows(APPLETON_TOWN)).toEqual([
      ['Appleton town Moderator', 'township-officer', 1, null, false],
      ['Appleton town Select Board', 'township-board', 3, 1, false],
    ]);
  });

  it('a town gets its select board', () => {
    const board = officeTitled(APPLETON_TOWN, 'Appleton town Select Board');
    expect([board?.body_size, board?.term_years, board?.partisan]).toEqual([3, 1, false]);
    // 2526(3): resident of the State, 18, a citizen; 2526(3)(A): a voter in the town.
    expect((board?.eligibility ?? []).map((e) => e.kind).sort()).toEqual([
      'min_age',
      'other',
      'registered_voter',
      'residency',
    ]);
  });

  it('a plantation gets its assessors', () => {
    // 30-A M.R.S. 7004: a clerk, 3 assessors, a treasurer and a collector of taxes, each for one
    // year (2526(5)(A)(2) by 7004(1); 2601(2) by 7006(1)(B)); the moderator by 7006(1)(A).
    expect(rows(MATINICUS_ISLE_PLANTATION)).toEqual([
      ['Matinicus Isle plantation Assessors', 'township-board', 3, 1, false],
      ['Matinicus Isle plantation Clerk', 'township-officer', 1, 1, false],
      ['Matinicus Isle plantation Collector of Taxes', 'township-officer', 1, 1, false],
      ['Matinicus Isle plantation Moderator', 'township-officer', 1, null, false],
      ['Matinicus Isle plantation Treasurer', 'township-officer', 1, 1, false],
    ]);
    // A plantation has no select board: its assessors serve as one (7007).
    expect(rows(MATINICUS_ISLE_PLANTATION).some((r) => r[0].endsWith('Select Board'))).toBe(false);
  });

  it('elections follow the schedules', () => {
    // Each town designates the day of its election (2528(3)(A)) and each city's charter its own:
    // no election is computed for any office of the family (D-330).
    for (const key of [ROCKLAND_CITY, APPLETON_TOWN, MATINICUS_ISLE_PLANTATION]) {
      for (const office of officesOf(run, key)) {
        expect(electionsOf(run, office.slug), office.title).toEqual([]);
      }
    }
  });

  it('no unit of the family is left without an office', () => {
    for (const key of [ROCKLAND_CITY, APPLETON_TOWN, MATINICUS_ISLE_PLANTATION]) {
      expect(officesOf(run, key).length, key).toBeGreaterThan(0);
    }
    // Only the city's council is a placeholder: towns and plantations take statutory offices.
    const placeholders = [ROCKLAND_CITY, APPLETON_TOWN, MATINICUS_ISLE_PLANTATION].flatMap((key) =>
      officesOf(run, key)
        .filter((o) => o.placeholder)
        .map((o) => o.title),
    );
    expect(placeholders).toEqual(['Rockland city City Council']);
  });
});

// The statute pass (D-942): the select board and the plantation assessors (whom 30-A M.R.S. 7007
// makes the plantation's select board) carry the powers Titles 21-A, 23, 30-A and 36 grant the
// municipal officers and the assessors, each with its granting sentence; the plantation clerk and
// treasurer carry their own. The moderator supervises voting under 2524(3).
// No section read fixes the day a town or plantation officer's term begins. Run on the merged
// template with the registered module, over this family's saved units. Expected values are written
// by hand from the fragment and its cited sections.
type PowerRow = [power: string, relevance: number];

const STATUTES = 'https://legislature.maine.gov/statutes/';
const MERGED = join(repoRoot(), 'data', 'templates', 'me');

const STATUTE_POWERS: Readonly<Record<string, readonly PowerRow[]>> = {
  'city-council': [
    ['zoning-land-use', 2],
    ['property-tax-levy', 2],
    ['police-jail-budget', 2],
    ['public-employee-bargaining', 2],
    ['poll-worker-appointments', 3],
    ['election-administration', 2],
    ['public-fund-investment', 2],
  ],
  'town-meeting-moderator': [['election-administration', 1]],
  'town-select-board': [
    ['zoning-land-use', 2],
    ['property-assessment', 2],
    ['assessment-appeals', 2],
    ['police-jail-budget', 2],
    ['public-employee-bargaining', 2],
    ['local-transport-funding', 2],
    ['poll-worker-appointments', 3],
    ['election-administration', 2],
    ['public-fund-investment', 2],
  ],
  // The select board's list, with the assessors' own valuation (36 M.R.S. 708) at 3 and their
  // commitment of the tax (709).
  'plantation-assessors': [
    ['zoning-land-use', 2],
    ['property-assessment', 3],
    ['assessment-appeals', 2],
    ['property-tax-levy', 2],
    ['police-jail-budget', 2],
    ['public-employee-bargaining', 2],
    ['local-transport-funding', 2],
    ['poll-worker-appointments', 3],
    ['election-administration', 2],
    ['public-fund-investment', 2],
  ],
  // 21-A M.R.S. 505: "The clerk of the municipality is the supervisor of all elections".
  'plantation-clerk': [['election-administration', 2]],
  'plantation-tax-collector': [['public-fund-investment', 1]],
  // 30-A M.R.S. 5603(2)(C): the treasurer banks the receipts; 5706: invests as the officers direct.
  'plantation-treasurer': [['public-fund-investment', 2]],
};

/** Rows sorted by their first item, the power id. */
function byPower<T extends readonly [string, ...unknown[]]>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

describe('Maine statute pass, municipal', () => {
  let merged: PilotRun;
  let template: StateTemplate;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: meRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
    template = merged.template.template;
  }, 120_000);

  function entry(key: string): OfficeEntry {
    const found = template.government_types.flatMap((t) => t.offices).filter((o) => o.key === key);
    expect(found, key).toHaveLength(1);
    const [only] = found;
    if (only === undefined) throw new Error(key);
    return only;
  }

  function mergedOffice(jurisdictionKey: string, title: string) {
    const found = officesOf(merged, jurisdictionKey).filter((o) => o.title === title);
    expect(found, title).toHaveLength(1);
    const [only] = found;
    if (only === undefined) throw new Error(title);
    return only;
  }

  /** An office's power rows by power id, as the expansion writes them. */
  function powerRows(jurisdictionKey: string, title: string) {
    const slug = mergedOffice(jurisdictionKey, title).slug;
    return byPower(
      merged.expand.officePowers
        .filter((p) => p.office_key === slug)
        .map((p) => [p.power_id, p.relevance, p.quote, p.source_url] as const),
    );
  }

  /** The rows the entry's list gives, in the expansion's shape. */
  function entryRows(key: string) {
    return byPower(
      entry(key).powers.map((p) => [p.power, p.relevance, p.quote, p.source_url] as const),
    );
  }

  it('statute powers carry their quotes', () => {
    const own = new Set(
      fragment.template.government_types.flatMap((t) => t.offices.map((o) => o.key)),
    );
    const found: Record<string, PowerRow[]> = {};
    for (const type of template.government_types) {
      for (const o of type.offices) {
        if (!own.has(o.key) || o.powers.length === 0) continue;
        found[o.key] = o.powers.map((p): PowerRow => [p.power, p.relevance]);
        for (const p of o.powers) {
          expect(p.quote.trim(), `${o.key} ${p.power}`).not.toBe('');
          expect(p.citation.trim(), `${o.key} ${p.power}`).not.toBe('');
          expect(p.source_url.startsWith(STATUTES), p.source_url).toBe(true);
        }
      }
    }
    expect(found).toEqual(STATUTE_POWERS);
    // The plantation tax collector carries its statutory collection power, and the city-council
    // placeholder entry carries its statutory powers in the template while expanding to no rows.
    expect(entry('plantation-tax-collector').powers.map((p) => [p.power, p.relevance])).toEqual(
      STATUTE_POWERS['plantation-tax-collector'],
    );
    expect(entry('city-council').powers.map((p) => [p.power, p.relevance])).toEqual(
      STATUTE_POWERS['city-council'],
    );
    expect(powerRows(ROCKLAND_CITY, 'Rockland city City Council')).toEqual([]);

    const cases: [string, string, string][] = [
      [APPLETON_TOWN, 'Appleton town Select Board', 'town-select-board'],
      [APPLETON_TOWN, 'Appleton town Moderator', 'town-meeting-moderator'],
      [MATINICUS_ISLE_PLANTATION, 'Matinicus Isle plantation Moderator', 'town-meeting-moderator'],
      [MATINICUS_ISLE_PLANTATION, 'Matinicus Isle plantation Assessors', 'plantation-assessors'],
      [MATINICUS_ISLE_PLANTATION, 'Matinicus Isle plantation Clerk', 'plantation-clerk'],
      [MATINICUS_ISLE_PLANTATION, 'Matinicus Isle plantation Treasurer', 'plantation-treasurer'],
    ];
    for (const [jurisdiction, title, key] of cases) {
      expect(powerRows(jurisdiction, title), title).toEqual(entryRows(key));
      expect(
        powerRows(jurisdiction, title).map(([power, relevance]) => [power, relevance]),
        title,
      ).toEqual(byPower([...(STATUTE_POWERS[key] ?? [])]));
    }
    // The quotes the expansion carries are the statutes' own words.
    expect(
      powerRows(APPLETON_TOWN, 'Appleton town Select Board').find(
        ([power]) => power === 'poll-worker-appointments',
      ),
    ).toEqual([
      'poll-worker-appointments',
      3,
      'The municipal officers shall appoint election clerks by May 1st of each general election year to serve at each voting place during the time the polls are open and as counters after the polls close.',
      `${STATUTES}21-A/title21-Asec503-A.html`,
    ]);
    expect(
      powerRows(MATINICUS_ISLE_PLANTATION, 'Matinicus Isle plantation Assessors').find(
        ([power]) => power === 'property-assessment',
      ),
    ).toEqual([
      'property-assessment',
      3,
      'The assessors and the chief assessor of a primary assessing area shall ascertain as nearly as may be the nature, amount and value as of the first day of each April of the real estate and personal property subject to be taxed',
      `${STATUTES}36/title36sec708.html`,
    ]);
    // The moderator supervises meeting votes. No statewide poll or regular poll-worker duties.
    expect(powerRows(APPLETON_TOWN, 'Appleton town Moderator')).toEqual([
      [
        'election-administration',
        1,
        'As soon as the moderator has been elected and sworn, the moderator shall preside over and supervise the voting at the meeting and may appoint a deputy moderator to assist the moderator.',
        `${STATUTES}30-A/title30-Asec2524.html`,
      ],
    ]);
    expect(
      powerRows(MATINICUS_ISLE_PLANTATION, 'Matinicus Isle plantation Collector of Taxes'),
    ).toEqual(entryRows('plantation-tax-collector'));
    expect(powerRows(ROCKLAND_CITY, 'Rockland city City Council')).toEqual([]);
  });

  it('terms start as the law says: town and plantation officers take office on oath within 7 days', () => {
    // 30-A M.R.S. 2526(9), 7001-7004: town and plantation officers qualify by oath within 7 days
    // of the meeting; charter cities and meeting-only moderators stay null.
    const oathWindow = {
      kind: 'window',
      not_before: { kind: 'days_after_election', days: 0 },
      not_after: { kind: 'days_after_election', days: 7 },
    };
    const datedKeys = new Set([
      'town-select-board',
      'plantation-assessors',
      'plantation-clerk',
      'plantation-treasurer',
      'plantation-tax-collector',
    ]);
    for (const key of fragment.template.government_types.flatMap((t) =>
      t.offices.map((o) => o.key),
    )) {
      if (datedKeys.has(key)) {
        expect(entry(key).term_start?.value, key).toEqual(oathWindow);
      } else {
        expect(entry(key).term_start, key).toBeNull();
      }
    }
  });

  it('elected superintendents, regents and township officers: the township officers', () => {
    for (const key of [
      'town-meeting-moderator',
      'plantation-clerk',
      'plantation-treasurer',
      'plantation-tax-collector',
    ]) {
      const e = entry(key);
      expect([e.office_type, e.schedule, e.track_set], key).toEqual([
        'township-officer',
        'me_muni_local_date',
        'me_muni_local_filing',
      ]);
    }
    expect(
      officesOf(merged, MATINICUS_ISLE_PLANTATION)
        .filter((o) => o.office_type_id === 'township-officer')
        .map((o) => [o.title, o.seats, o.placeholder])
        .sort(),
    ).toEqual([
      ['Matinicus Isle plantation Clerk', 1, false],
      ['Matinicus Isle plantation Collector of Taxes', 1, false],
      ['Matinicus Isle plantation Moderator', 1, false],
      ['Matinicus Isle plantation Treasurer', 1, false],
    ]);
    expect(
      officesOf(merged, APPLETON_TOWN)
        .filter((o) => o.office_type_id === 'township-officer')
        .map((o) => o.title),
    ).toEqual(['Appleton town Moderator']);
    // The clerk's pay is set by the municipal officers (21-A M.R.S. 505) and the collector's by
    // agreement with the plantation (36 M.R.S. 756), with no cap: no amount and no maximum.
    for (const key of ['plantation-clerk', 'plantation-tax-collector']) {
      expect([entry(key).pay, entry(key).pay_range], key).toEqual([{ local: true }, null]);
    }
    for (const title of [
      'Matinicus Isle plantation Clerk',
      'Matinicus Isle plantation Collector of Taxes',
    ]) {
      const o = mergedOffice(MATINICUS_ISLE_PLANTATION, title);
      expect([o.pay_kind, o.pay_amount_cents, o.pay_max_cents], title).toEqual([null, null, null]);
    }
  });
});

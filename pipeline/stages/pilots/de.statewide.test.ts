// Delaware's statewide family (D-950): its fragment checked alone, the fragment expanded over the
// saved state unit and stage 2's office refs with the family's rules part on Delaware's legal
// holidays, and stage 2's Senate and House offices over every saved legislative district. Every
// expected value below is written by hand from the fragment, the saved units and the cited sections
// (Del. Const. art. II, §§ 2 and 3, art. III, §§ 2, 19 and 21; 15 Del. C. §§ 3002, 3101 and 3402;
// 18 Del. C. § 301; 29 Del. C. §§ 801, 802 and 806), never computed by the code under test. The
// test asserts only on this family's offices.
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BDistrictSchema } from '@citizenrun/shared';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { deRules } from '@citizenrun/rules/states/de';
import { deHolidays } from '@citizenrun/rules/states/de/holidays';
import { deStatewidePart } from '@citizenrun/rules/states/de/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { OfficeEntry, PowerEntry } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { chamberEligibility } from '../expand/eligibility.ts';
import { buildKnownBodies } from '../s02-known.ts';
import { knownInput } from '../s02-known.fixtures.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'de', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'de', 'statewide');
const LEGISLATIVE_DISTRICTS = join(UNITS, 'legislative-districts.ndjson');
const RULES_FIXTURES = join(
  repoRoot(),
  'packages',
  'rules',
  'src',
  '__fixtures__',
  'de',
  'statewide',
);
const TODAY = '2026-12-15';
const NOW = new Date('2026-12-15T12:00:00.000Z');
const STATE = 'state:DE';
const STATE_DISTRICT = 'tiger:state:10';

/** The ids the stubbed sections name, answered with no contest and no track. */
function stubSections(ids: { schedules: string[]; trackSets: string[] }): StateRulesPart {
  return {
    family: 'stubbed-sections',
    schedules: ids.schedules,
    trackSets: ids.trackSets,
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

/** Every schedule and track-set id the merged template names that this family's part does not. */
function stubbedIds(fragment: FragmentTemplate): { schedules: string[]; trackSets: string[] } {
  const schedules = new Set<string>();
  const trackSets = new Set<string>();
  for (const match of fragment.text.matchAll(/^\s*schedule: '?([a-z0-9_]+)'?$/gm)) {
    schedules.add(match[1] ?? '');
  }
  for (const match of fragment.text.matchAll(/^\s*track_set: '?([a-z0-9_]+)'?$/gm)) {
    trackSets.add(match[1] ?? '');
  }
  return {
    schedules: [...schedules].filter((id) => !deStatewidePart.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !deStatewidePart.trackSets.includes(id)),
  };
}

let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let units: PilotUnits;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'DE',
    holidays: deHolidays,
    parts: [deStatewidePart, stubSections(stubbedIds(fragment))],
  });
  dir = await mkdtemp(join(tmpdir(), 'de-statewide-'));
  const templatePath = join(dir, 'de.yaml');
  await writeFile(templatePath, fragment.text);
  units = await loadPilotUnits(UNITS);
  run = await runPilotExpansion({ templatePath, rules, units, today: TODAY, now: NOW });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function ownFragment(): Promise<Record<string, unknown>> {
  return parseYaml(await readFile(FRAGMENT, 'utf8'), 'statewide.yaml') as Record<string, unknown>;
}

function stateOffice(title: string) {
  const found = officesOf(run, STATE).filter((o) => o.title === title);
  expect(found, title).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error(`no ${title}`);
  }
  return only;
}

const dates = (slug: string): readonly string[] =>
  electionsOf(run, slug).map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );

describe('DE statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'DE' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'DE',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    for (const key of ['statewide', 'legislature', 'federal', 'calendar_pages']) {
      expect(fragment.stubbed, key).not.toContain(key);
    }
    const own = await ownFragment();
    expect(own['government_types']).toBeUndefined();
    const statewide = StateTemplateSchema.shape.statewide.parse(own['statewide']);
    expect(
      statewide.map((entry) => [entry.key, entry.office_type, entry.wikidata_position]),
    ).toEqual([
      ['governor', 'governor', 'Q20801656'],
      ['lieutenant-governor', 'statewide-executive-other', 'Q17031696'],
      ['insurance-commissioner', 'insurance-commissioner', 'Q104164726'],
      ['attorney-general', 'attorney-general', 'Q5253226'],
      ['state-treasurer', 'state-treasurer', 'Q104164282'],
      ['auditor-of-accounts', 'statewide-executive-other', 'Q104164477'],
    ]);
    expect(
      StateTemplateSchema.shape.parties_with_primaries.parse(own['parties_with_primaries']),
    ).toEqual(['democratic', 'republican']);
  });

  it('ids carry the family prefix and each is named by the fragment', async () => {
    const own = await ownFragment();
    const legislature = StateTemplateSchema.shape.legislature.parse(own['legislature']);
    const federal = StateTemplateSchema.shape.federal.parse(own['federal']);
    const statewide = StateTemplateSchema.shape.statewide.parse(own['statewide']);
    const entries = [...statewide, ...legislature, federal.us_house, federal.us_senate];
    expect(new Set(entries.map((e) => e.schedule))).toEqual(new Set(deStatewidePart.schedules));
    expect(new Set(entries.map((e) => e.track_set))).toEqual(new Set(deStatewidePart.trackSets));
    for (const id of [...deStatewidePart.schedules, ...deStatewidePart.trackSets]) {
      expect(id).toMatch(/^de_/);
    }
  });

  it('each saved unit expands to its offices', () => {
    // The state unit: the Governor and Lieutenant Governor (Del. Const. art. III, §§ 2 and 19), the
    // Insurance Commissioner (18 Del. C. § 301) and the three officers of art. III, § 21. No
    // pension trustee is elected (29 Del. C. § 8308(e)).
    const own = officesOf(run, STATE)
      .filter(
        (o) => !['us-senate', 'us-house', 'state-senate', 'state-house'].includes(o.office_type_id),
      )
      .map((o) => [o.title, o.office_type_id, o.district_key, o.seats])
      .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
    expect(own).toEqual([
      ['Attorney General of Delaware', 'attorney-general', STATE_DISTRICT, 1],
      ['Auditor of Accounts of Delaware', 'statewide-executive-other', STATE_DISTRICT, 1],
      ['Governor of Delaware', 'governor', STATE_DISTRICT, 1],
      ['Insurance Commissioner of Delaware', 'insurance-commissioner', STATE_DISTRICT, 1],
      ['Lieutenant Governor of Delaware', 'statewide-executive-other', STATE_DISTRICT, 1],
      ['State Treasurer of Delaware', 'state-treasurer', STATE_DISTRICT, 1],
    ]);
    // FY 2027 Budget Act (85 Del. Laws ch. 324 § 10) sets the Governor's salary at $185,096.
    expect(stateOffice('Governor of Delaware').pay_annual_cents).toBe(18_509_600);
    // Stage 2's offices: one per SLDU and SLDL district, the at-large House seat and two Senate seats.
    const count = (type: string) =>
      units.knownRefs.filter((ref) => ref.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([21, 41, 1, 2]);
  });

  it('legislative offices take their chamber eligibility', () => {
    expect(
      chamberEligibility(run.template, 'state-senate', `${STATE}|state-senate`)?.map((e) => [
        e.kind,
        e.value,
      ]),
    ).toEqual([
      ['min_age', '27'],
      [
        'residency',
        'a citizen and inhabitant of Delaware for the 3 years before the election, and an inhabitant of the senatorial district for the last year of that time',
      ],
      ['residency', 'resides in the senatorial district throughout the term'],
      [
        'outside_employment_ban',
        'may not, while a member, be a member of Congress or hold an office under the State or the United States, other than an officer appointed by the courts, an attorney-at-law or a militia officer, nor be concerned in an army or navy contract',
      ],
      [
        'outside_employment_ban',
        'may not, during the term, be appointed to a civil office of the State created, or whose pay was increased, during that term',
      ],
      [
        'other',
        'not convicted of embezzlement of public money, bribery, perjury or another infamous crime',
      ],
    ]);
  });

  it('elections follow the schedules', () => {
    // The window runs from 400 days before 15 December 2026 to 1,095 days after it. The Governor,
    // the Lieutenant Governor and the Insurance Commissioner are elected in 2024 and 2028, so 2028
    // is in it: the primaries on the second Tuesday after the first Monday in September (12
    // September, 15 Del. C. § 3101(3)), one per major party, and the election on 7 November.
    for (const title of [
      'Governor of Delaware',
      'Lieutenant Governor of Delaware',
      'Insurance Commissioner of Delaware',
    ]) {
      expect(dates(stateOffice(title).slug), title).toEqual([
        '2028-09-12 primary democratic',
        '2028-09-12 primary republican',
        '2028-11-07 general',
      ]);
    }
    // The three officers of art. III, § 21 are elected in 2022, 2026 and 2030: 2026 is in it.
    for (const title of [
      'Attorney General of Delaware',
      'State Treasurer of Delaware',
      'Auditor of Accounts of Delaware',
    ]) {
      expect(dates(stateOffice(title).slug), title).toEqual([
        '2026-09-15 primary democratic',
        '2026-09-15 primary republican',
        '2026-11-03 general',
        '2030-09-10 primary democratic',
        '2030-09-10 primary republican',
        '2030-11-05 general',
      ]);
    }
    // The saved stage 2 refs of the chambers were built before Delaware had a template, so they
    // name no schedule and get no election here; the merged template's stage 2 run gives them
    // this fragment's schedules.
    const chambers = units.knownRefs.filter((ref) => ref.office_type_id.startsWith('state-'));
    expect(chambers).toHaveLength(62);
    expect(chambers.every((ref) => ref.schedule === null)).toBe(true);
  });

  it('the general carries the unaffiliated petition and the write-in', () => {
    // 2026: petitions circulated from 1 January, the declaration and petitions due on 1 September,
    // a Tuesday, at no hour the section names (15 Del. C. § 3002); the write-in declaration by
    // 4:30 p.m. on 20 September, a Sunday, so Monday 21 September (§ 3402(c)).
    const election = electionsOf(run, stateOffice('Attorney General of Delaware').slug).find(
      (e) => e.kind === 'general' && e.election_date === '2026-11-03',
    );
    const tracks = tracksOf(run, election?.source_key ?? '');
    expect(
      tracks.map((t) => [t.track, t.petition_opens, t.petition_due, t.closes_on, t.closes_time]),
    ).toEqual([
      ['independent', '2026-01-01', '2026-09-01', '2026-09-01', null],
      ['write_in', null, null, '2026-09-21', '16:30'],
    ]);
  });

  it('a primary carries the notification of candidacy', () => {
    // 2028: notification by 12 noon on the second Tuesday in July, 11 July (§ 3101(1)), to the
    // chair of the party's state committee (§ 3106(a)(1)).
    const election = electionsOf(run, stateOffice('Governor of Delaware').slug).find(
      (e) => e.kind === 'primary' && e.party === 'republican' && e.election_date === '2028-09-12',
    );
    const tracks = tracksOf(run, election?.source_key ?? '');
    expect(tracks.map((t) => [t.track, t.closes_on, t.closes_time, t.where_to_file])).toEqual([
      [
        'party_primary',
        '2028-07-11',
        '12:00',
        'The chair of the state committee of the candidate’s party, with the filing fee to the State Election Commissioner',
      ],
    ]);
  });

  it('chamber seats follow the apportionment', async () => {
    const text = await readFile(LEGISLATIVE_DISTRICTS, 'utf8');
    const districts = text
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => BDistrictSchema.parse(JSON.parse(line)));
    expect([
      districts.filter((d) => d.source_key.startsWith('tiger:sldu:')).length,
      districts.filter((d) => d.source_key.startsWith('tiger:sldl:')).length,
    ]).toEqual([21, 41]);
    const known = buildKnownBodies(
      await knownInput({
        state: 'DE',
        stateFips: '10',
        stateName: 'Delaware',
        today: '2026-06-01',
        now: new Date('2026-06-01T12:00:00.000Z'),
        districts,
        template: run.template,
        rules,
        openStates: [],
        legislators: [],
      }),
    );
    const seatsOf = (key: string) =>
      known.offices.filter((o) => o.district_key === key).reduce((sum, o) => sum + o.seats, 0);
    // 29 Del. C. §§ 801 and 802: each district elects one member.
    expect(seatsOf('tiger:sldu:10001')).toBe(1);
    expect(seatsOf('tiger:sldl:10041')).toBe(1);
    expect(known.offices.find((o) => o.district_key === 'tiger:sldl:10041')?.title).toBe(
      'State Representative, District 41',
    );
    expect(known.offices.find((o) => o.district_key === 'tiger:sldu:10021')?.title).toBe(
      'State Senator, District 21',
    );
    // 21 Senators and 41 Representatives (§§ 801 and 802).
    const total = (type: string) =>
      known.offices.filter((o) => o.office_type_id === type).reduce((sum, o) => sum + o.seats, 0);
    expect([total('state-senate'), total('state-house')]).toEqual([21, 41]);
    const refs = known.officeRefs.filter((r) => r.office_type_id.startsWith('state-'));
    expect(refs).toHaveLength(62);
    const ref = (district: string) => refs.find((r) => r.district_key === district);
    // 29 Del. C. § 806: districts 1 and 20 in group A, 2 and 21 in group B.
    expect(
      ['tiger:sldu:10001', 'tiger:sldu:10020', 'tiger:sldu:10002', 'tiger:sldu:10021'].map((d) => [
        ref(d)?.schedule,
        ref(d)?.stagger_group,
      ]),
    ).toEqual([
      ['de_senate', 'A'],
      ['de_senate', 'A'],
      ['de_senate', 'B'],
      ['de_senate', 'B'],
    ]);
    expect(ref('tiger:sldl:10007')?.schedule).toBe('de_house');
  });

  it('no computed date in a rules fixture', async () => {
    // The first 2028 window date of data/wave-dates.yaml is computed from 15 Del. C. § 3002(d).
    const files = (await readdir(RULES_FIXTURES)).filter((name) => name.endsWith('.fixtures.ts'));
    expect(files.sort()).toEqual([
      '2022-general.fixtures.ts',
      '2022-primary.fixtures.ts',
      '2024-general.fixtures.ts',
      '2024-primary.fixtures.ts',
      '2026-general.fixtures.ts',
      '2026-primary.fixtures.ts',
    ]);
    for (const name of files) {
      const text = await readFile(join(RULES_FIXTURES, name), 'utf8');
      expect(text, name).not.toContain('2028-01-01');
      expect(text, name).not.toMatch(/2028-\d\d-\d\d/);
    }
  });
});

describe('Delaware statute pass, statewide', () => {
  const FOLDER = join(repoRoot(), 'data', 'templates', 'de');
  const CONST = (article: string) =>
    `https://delcode.delaware.gov/constitution/constitution-${article}.shtml`;
  const CODE = (path: string) => `https://delcode.delaware.gov/${path}/index.html`;

  let merged: PilotRun;

  beforeAll(async () => {
    // The merged folder with the registered module, over this family's saved units.
    merged = await runPilotExpansion({
      templatePath: FOLDER,
      rules: deRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function mergedEntry(key: string): OfficeEntry {
    const found = merged.template.template.statewide.find((e) => e.key === key);
    if (found === undefined) {
      throw new Error(`no statewide entry ${key}`);
    }
    return found;
  }

  function chamber(type: 'state-senate' | 'state-house') {
    const found = merged.template.template.legislature.find((c) => c.office_type === type);
    if (found === undefined) {
      throw new Error(`no chamber ${type}`);
    }
    return found;
  }

  /** The expansion's rows of the one office the entry gives, sorted by power id. */
  function powerRows(key: string): (readonly [string, number, string | null, string | null])[] {
    const title = mergedEntry(key).title;
    const found = officesOf(merged, STATE).filter((o) => o.title === title);
    const [only] = found;
    if (only === undefined || found.length !== 1) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    return merged.expand.officePowers
      .filter((p) => p.office_key === only.slug)
      .map((p) => [p.power_id, p.relevance, p.source_url, p.quote] as const)
      .sort((a, b) => a[0].localeCompare(b[0]));
  }

  const summary = (key: string) => powerRows(key).map((r) => [r[0], r[1], r[2]]);

  /** An entry's powers as rows, sorted by power id. */
  const asRows = (powers: readonly PowerEntry[]) =>
    powers
      .map((p) => [p.power, p.relevance, p.source_url, p.quote] as const)
      .sort((a, b) => a[0].localeCompare(b[0]));

  it('the merged folder carries this fragment', () => {
    for (const entry of fragment.template.statewide) {
      expect(mergedEntry(entry.key), entry.key).toEqual(entry);
    }
    expect(merged.template.template.legislature).toEqual(fragment.template.legislature);
  });

  it('statute powers carry their quotes', () => {
    // The Governor returns bills with objections (Del. Const. art. III, § 18(a)) and appoints the
    // judges with the Senate's consent (art. IV, § 3(a)), the Public Service Commission (26 Del. C.
    // § 103(a)), the State Board of Education's voting members (14 Del. C. § 104(a)(1)), five of
    // the nine members of the Cash Management Policy Board (29 Del. C. § 2716(b)) and four of the
    // seven pension trustees (§ 8308(e)(2)).
    expect(summary('governor')).toEqual([
      ['bail-and-sentencing', 1, CONST('05')],
      ['pension-investment', 1, CODE('title29/c083/sc01')],
      ['public-fund-investment', 1, CODE('title29/c027')],
      ['state-education-policy', 1, CODE('title14/c001/sc01')],
      ['state-legislation', 2, CONST('04')],
      ['utility-rates', 1, CODE('title26/c001/sc01')],
    ]);
    expect(powerRows('governor').find((r) => r[0] === 'state-legislation')?.[3]).toBe(
      'Every bill which shall have passed both Houses of the General Assembly shall, before it becomes law, be presented to the Governor; if the Governor approves, the Governor shall sign it; but if the Governor shall not approve, the Governor shall return it, with objections, to the House in which it shall have originated, which House shall enter the objections at large on the journal and proceed to reconsider it.',
    );
    // The Lieutenant Governor presides over the Senate and votes only on a tie (art. III, § 19(a)).
    expect(summary('lieutenant-governor')).toEqual([['state-legislation', 2, CONST('04')]]);
    // The Insurance Commissioner disapproves a rate filing that fails the chapter (18 Del. C.
    // § 2507), health insurance included (§ 2502(a)(4)).
    expect(summary('insurance-commissioner')).toEqual([
      ['insurance-rate-review', 3, CODE('title18/c025')],
    ]);
    // The State Prosecutor answers to the Attorney General for every criminal matter (29 Del. C.
    // § 2505(c)); the Department of Labor sends wage-theft findings to the Department of Justice
    // for prosecution (19 Del. C. § 1102A(l)).
    expect(summary('attorney-general')).toEqual([
      ['charging-decisions', 3, CODE('title29/c025/sc01')],
      ['labor-law-enforcement', 2, CODE('title19/c011')],
    ]);
    // The State Treasurer invests the State's money under the Cash Management Policy Board's
    // policies (29 Del. C. § 2716(e)(1)).
    expect(summary('state-treasurer')).toEqual([
      ['public-fund-investment', 2, CODE('title29/c027')],
    ]);
    // Every row of every entry carries its entry's quote and page.
    const withPowers = fragment.template.statewide.filter((e) => e.powers.length > 0);
    for (const entry of withPowers) {
      expect(powerRows(entry.key), entry.key).toEqual(asRows(entry.powers));
      for (const power of entry.powers) {
        expect(power.quote.length, `${entry.key} ${power.power}`).toBeGreaterThan(0);
      }
    }
    expect(withPowers.map((e) => e.key)).toEqual([
      'governor',
      'lieutenant-governor',
      'insurance-commissioner',
      'attorney-general',
      'state-treasurer',
      'auditor-of-accounts',
    ]);
    // One body's quote is never another body's.
    const quoteOwners = new Map<string, Set<string>>();
    const bodies = [
      ...fragment.template.statewide.map((e) => [e.key, e.powers] as const),
      ...fragment.template.legislature.map((c) => [c.office_type, c.powers] as const),
    ];
    for (const [key, powers] of bodies) {
      for (const power of powers) {
        quoteOwners.set(power.quote, (quoteOwners.get(power.quote) ?? new Set()).add(key));
      }
    }
    for (const [quote, owners] of quoteOwners) {
      const list = [...owners];
      const bothChambers =
        list.length === 2 && list.includes('state-senate') && list.includes('state-house');
      expect(list.length === 1 || bothChambers, quote).toBe(true);
    }
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    // The Treasurer's pension default is not carried: the Treasurer invests no pension money (29
    // Del. C. § 2716(e)(1) excepts it) and is not a pension trustee (§ 8308(e)).
    expect([...(defaults.get('state-treasurer') ?? [])]).toEqual([
      ['public-fund-investment', 3],
      ['pension-investment', 2],
    ]);
    expect(summary('state-treasurer').map((r) => r[0])).toEqual(['public-fund-investment']);
    // The Attorney General's default is carried with its quote.
    expect([...(defaults.get('attorney-general') ?? [])]).toEqual([['labor-law-enforcement', 2]]);
    expect(powerRows('attorney-general').every((r) => r[2] !== null && r[3] !== null)).toBe(true);
    // The Auditor of Accounts' type has no national default, so it carries only its 29 Del. C.
    // § 2906(a) audit power row.
    const AUDITOR_QUOTE =
      'The Auditor shall conduct audits of all the financial transactions of all state agencies. To the extent possible, the Auditor shall conduct the audits at least once every 2 years.';
    expect(defaults.get('statewide-executive-other')).toBeUndefined();
    expect(
      mergedEntry('auditor-of-accounts').powers.map((p) => [
        p.power,
        p.relevance,
        p.citation,
        p.source_url,
        p.quote,
      ]),
    ).toEqual([
      ['public-fund-investment', 2, '29 Del. C. § 2906(a)', CODE('title29/c029'), AUDITOR_QUOTE],
    ]);
    expect(powerRows('auditor-of-accounts')).toEqual([
      ['public-fund-investment', 2, CODE('title29/c029'), AUDITOR_QUOTE],
    ]);
    // The Senate carries both national defaults, quoted from the vesting clause, and the
    // confirmation of the judges the Governor appoints (art. IV, § 3(a)). The House has no power
    // beyond lawmaking that an id names, so it keeps its defaults.
    for (const type of ['state-senate', 'state-house'] as const) {
      expect([...(defaults.get(type) ?? [])], type).toEqual([
        ['state-legislation', 3],
        ['state-health-law', 2],
      ]);
    }
    expect(
      chamber('state-senate').powers.map((p) => [p.power, p.relevance, p.source_url, p.citation]),
    ).toEqual([
      ['state-legislation', 2, CONST('03'), 'Del. Const. art. II, § 1'],
      ['state-health-law', 2, CONST('03'), 'Del. Const. art. II, § 1'],
      ['bail-and-sentencing', 1, CONST('05'), 'Del. Const. art. IV, § 3(a)'],
    ]);
    expect(
      chamber('state-house').powers.map((p) => [p.power, p.relevance, p.source_url, p.citation]),
    ).toEqual([
      ['state-legislation', 2, CONST('03'), 'Del. Const. art. II, § 1'],
      ['state-health-law', 2, CONST('03'), 'Del. Const. art. II, § 1'],
    ]);
  });

  it("legislators carry the constitution's qualifications", () => {
    // Art. II, § 3(a), (b): age, three years a citizen and inhabitant of the State, the last in the
    // district, and residence in the district through the term; § 21: no conviction of an
    // infamous crime; § 14: the incompatible offices.
    for (const [type, age, district] of [
      ['state-senate', '27', 'senatorial'],
      ['state-house', '24', 'representative'],
    ] as const) {
      const shape = chamberEligibility(merged.template, type, `${STATE}|${type}`)?.map((e) => [
        e.kind,
        e.value,
        e.source_url,
      ]);
      expect(shape, type).toEqual([
        ['min_age', age, CONST('03')],
        [
          'residency',
          `a citizen and inhabitant of Delaware for the 3 years before the election, and an inhabitant of the ${district} district for the last year of that time`,
          CONST('03'),
        ],
        ['residency', `resides in the ${district} district throughout the term`, CONST('03')],
        [
          'outside_employment_ban',
          'may not, while a member, be a member of Congress or hold an office under the State or the United States, other than an officer appointed by the courts, an attorney-at-law or a militia officer, nor be concerned in an army or navy contract',
          CONST('03'),
        ],
        [
          'outside_employment_ban',
          'may not, during the term, be appointed to a civil office of the State created, or whose pay was increased, during that term',
          CONST('03'),
        ],
        [
          'other',
          'not convicted of embezzlement of public money, bribery, perjury or another infamous crime',
          CONST('03'),
        ],
      ]);
      expect(
        chamber(type).eligibility.map((e) => e.citation),
        type,
      ).toEqual([
        'Del. Const. art. II, § 3(a)',
        'Del. Const. art. II, § 3(a)',
        'Del. Const. art. II, § 3(b)',
        'Del. Const. art. II, § 21',
      ]);
    }
  });

  it('terms start as the law says', () => {
    // Art. II, § 3(e): "The terms of Senators and Representatives begin on the day next after
    // their election", the Wednesday after the general election: 4 November 2026 (the first
    // Wednesday of November) and 8 November 2028 (the second). No rule of the template's form
    // states it, so the chambers carry none.
    const wed = (n: number) => ({
      month: 11,
      day: null,
      nth_weekday: { n, weekday: 'wed' as const },
      year_offset: 0,
    });
    expect([termStartDate(wed(1), 2026), termStartDate(wed(1), 2028)]).toEqual([
      '2026-11-04',
      '2028-11-01',
    ]);
    expect([termStartDate(wed(2), 2026), termStartDate(wed(2), 2028)]).toEqual([
      '2026-11-11',
      '2028-11-08',
    ]);
    // Del. Const. art. II, sec. 3(e): legislative terms begin on the day next after election.
    const nextDay = { kind: 'days_after_election', days: 1, nth_weekday: null };
    expect([
      chamber('state-senate').term_start?.value,
      chamber('state-house').term_start?.value,
    ]).toEqual([nextDay, nextDay]);
    // Art. III, § 5: the Governor serves from "the third Tuesday in January next ensuing" the
    // election (21 January 2025); art. III, § 24: the officers the Constitution makes elective
    // begin "on the first Tuesday in January next after their election" (5 January 2027 for the
    // Attorney General elected in 2026).
    const governor = mergedEntry('governor').term_start;
    expect(governor?.citation).toBe('Del. Const. art. III, § 5');
    expect(governor ? termStartDate(governor.value, 2024) : null).toBe('2025-01-21');
    const attorneyGeneral = mergedEntry('attorney-general').term_start;
    expect(attorneyGeneral?.source_url).toBe(CONST('04'));
    expect(attorneyGeneral?.citation).toBe('Del. Const. art. III, § 24');
    expect(attorneyGeneral ? termStartDate(attorneyGeneral.value, 2026) : null).toBe('2027-01-05');
    // 18 Del. C. § 301(c): the Insurance Commissioner assumes office "on the 1st Tuesday of January
    // after election" (7 January 2025).
    const commissioner = mergedEntry('insurance-commissioner').term_start;
    expect(commissioner ? termStartDate(commissioner.value, 2024) : null).toBe('2025-01-07');
    expect(fragment.template.statewide.every((e) => e.term_start !== null)).toBe(true);
  });
});

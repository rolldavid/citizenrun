// Oregon's courts family (D-950): its fragment checked alone and validated, merged with the fixture
// template's other sections, against the family's rules part, and expanded over the captured county
// units of Baker (41001, the 8th judicial district), Gilliam (41021, the 7th) and Multnomah (41051,
// the 4th). Every expected value is written by hand from data/templates/or/courts.yaml and the
// sections it cites.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { orCourtsPart } from '@citizenrun/rules/states/or/courts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries, validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'or', 'courts');
const TODAY = '2026-12-09';
const NOW = new Date('2026-12-09T12:00:00.000Z');

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'or', 'courts.yaml');

/** Oregon's 36 counties by GEOID, each a county government of the Census listing. */
const COUNTY_GEOIDS = [
  '41001', '41003', '41005', '41007', '41009', '41011', '41013', '41015', '41017', '41019',
  '41021', '41023', '41025', '41027', '41029', '41031', '41033', '41035', '41037', '41039',
  '41041', '41043', '41045', '41047', '41049', '41051', '41053', '41055', '41057', '41059',
  '41061', '41063', '41065', '41067', '41069', '41071',
]; // prettier-ignore

/** ORS 3.012(1): each judicial district's number of counties and of circuit judges. */
const DISTRICTS: readonly { counties: number; judges: number; title: string }[] = [
  { counties: 1, judges: 11, title: 'First' },
  { counties: 1, judges: 17, title: 'Second' },
  { counties: 1, judges: 15, title: 'Third' },
  { counties: 1, judges: 38, title: 'Fourth' },
  { counties: 1, judges: 13, title: 'Fifth' },
  { counties: 2, judges: 5, title: 'Sixth' },
  { counties: 5, judges: 4, title: 'Seventh' },
  { counties: 1, judges: 1, title: 'Eighth' },
  { counties: 1, judges: 2, title: 'Ninth' },
  { counties: 2, judges: 2, title: 'Tenth' },
  { counties: 1, judges: 9, title: 'Eleventh' },
  { counties: 1, judges: 3, title: 'Twelfth' },
  { counties: 1, judges: 5, title: 'Thirteenth' },
  { counties: 1, judges: 5, title: 'Fourteenth' },
  { counties: 2, judges: 6, title: 'Fifteenth' },
  { counties: 1, judges: 6, title: 'Sixteenth' },
  { counties: 1, judges: 3, title: 'Seventeenth' },
  { counties: 1, judges: 3, title: 'Eighteenth' },
  { counties: 1, judges: 3, title: 'Nineteenth' },
  { counties: 1, judges: 16, title: 'Twentieth' },
  { counties: 1, judges: 3, title: 'Twenty-First' },
  { counties: 2, judges: 3, title: 'Twenty-Second' },
  { counties: 1, judges: 5, title: 'Twenty-Third' },
  { counties: 2, judges: 1, title: 'Twenty-Fourth' },
  { counties: 1, judges: 4, title: 'Twenty-Fifth' },
  { counties: 1, judges: 1, title: 'Twenty-Sixth' },
  { counties: 1, judges: 2, title: 'Twenty-Seventh' },
];

/** The part with the federal holidays, as the family's rules test runs it. */
const PART_RULES: StateRules = composeStateRules({
  state: 'OR',
  holidays: (year) => ({ state: 'OR', year, holidays: federalHolidays(year) }),
  parts: [orCourtsPart],
});

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which the courts
 * part does not export: a stand-in part gives them no contest and no track, so the merged fragment
 * validates with the part.
 */
function stubPart(fragment: FragmentTemplate, module: StateRules): StateRulesPart {
  const { legislature, federal } = fragment.template;
  const entries = [
    ...legislature,
    federal.us_house,
    federal.us_senate,
    ...templateOfficeEntries(fragment.template).map(({ entry }) => entry),
  ];
  const missing = (ids: readonly string[], known: readonly string[]) => [
    ...new Set(ids.filter((id) => !known.includes(id))),
  ];
  return {
    family: 'fixture-sections',
    schedules: missing(
      entries.map((e) => e.schedule),
      module.schedules,
    ),
    trackSets: missing(
      entries.map((e) => e.track_set),
      module.trackSets,
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

const COURT_TYPES: ReadonlySet<string> = new Set(FAMILY_OFFICE_TYPES.courts);

let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'OR',
    holidays: (year) => ({ state: 'OR', year, holidays: federalHolidays(year) }),
    parts: [orCourtsPart, stubPart(fragment, PART_RULES)],
  });
  tmp = await mkdtemp(join(tmpdir(), 'or-courts-'));
  const templatePath = join(tmp, 'or.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(UNITS),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

function courtOffices(key: string) {
  return officesOf(run, key)
    .filter((o) => COURT_TYPES.has(o.office_type_id))
    .map((o) => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
    .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
}

function datesOf(title: string) {
  const [office] = officesOf(run, 'state:OR').filter((o) => o.title === title);
  if (office === undefined) {
    throw new Error(`no office ${title}`);
  }
  return electionsOf(run, office.slug).map((e) => [
    e.election_date,
    e.kind,
    e.party,
    ...tracksOf(run, e.source_key).map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time]),
  ]);
}

function courtEntries() {
  return templateOfficeEntries(fragment.template)
    .map(({ entry }) => entry)
    .filter((e) => COURT_TYPES.has(e.office_type));
}

describe('Oregon courts family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'courts', { officeTypeIds }, { state: 'OR' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'OR',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
    expect([...fragment.stubbed].sort()).toEqual(
      [
        'calendar_pages',
        'county_pay',
        'eligibility_common',
        'federal',
        'government_types',
        'legislature',
        'parties_with_primaries',
        'party_committee',
        'special_districts',
      ].sort(),
    );
  });

  it('every schedule and track set of the fragment is the part own, and each is named', () => {
    const entries = courtEntries();
    expect(entries.map((e) => e.key)).toEqual([
      'supreme-court-justice',
      'court-of-appeals-judge',
      'tax-court-judge',
      ...DISTRICTS.map((_, i) => `circuit-judge-${String(i + 1)}`),
    ]);
    const named = new Set(entries.flatMap((e) => [e.schedule, e.track_set]));
    expect([...named].sort()).toEqual(
      [...new Set([...orCourtsPart.schedules, ...orCourtsPart.trackSets])].sort(),
    );
    // Every judge is a nonpartisan office (ORS 249.002(7)) with a six-year term.
    expect(entries.every((e) => e.partisan?.value === false && e.term_years?.value === 6)).toBe(
      true,
    );
  });

  it('the statewide courts are elected statewide, a body in part at every even-year election', () => {
    const statewide = fragment.template.statewide.filter((e) => e.district === null);
    expect(
      statewide.map((e) => [
        e.key,
        e.office_type,
        e.seats.count?.value,
        e.schedule,
        e.elected_in_part?.citation ?? null,
        e.wikidata_position,
        e.roster_url,
      ]),
    ).toEqual([
      [
        'supreme-court-justice',
        'state-appellate-judge',
        7,
        'or_court_judicial',
        'ORS 254.056(1)',
        'Q123706389',
        'https://www.courts.oregon.gov/courts/appellate/supreme/pages/justices.aspx',
      ],
      [
        'court-of-appeals-judge',
        'state-appellate-judge',
        13,
        'or_court_judicial',
        'ORS 254.056(1)',
        null,
        'https://www.courts.oregon.gov/courts/appellate/coa/pages/judges.aspx',
      ],
      [
        'tax-court-judge',
        'trial-judge',
        1,
        'or_court_position',
        null,
        null,
        'https://sos.oregon.gov/blue-book/government/pages/tax.aspx',
      ],
    ]);
  });

  it('circuit judges sit on their county unions', () => {
    const sets = fragment.template.county_sets;
    expect(sets.map((s) => [s.id, s.counties.length])).toEqual(
      DISTRICTS.map((d, i) => [`court-district-${String(i + 1)}`, d.counties]),
    );
    // Every county is in exactly one judicial district (the family's share of the full-state check).
    const members = sets.flatMap((s) => s.counties);
    expect([...members].sort()).toEqual(COUNTY_GEOIDS);
    expect(sets.find((s) => s.id === 'court-district-7')?.counties).toEqual([
      '41021',
      '41027',
      '41055',
      '41065',
      '41069',
    ]);
    const judges = fragment.template.statewide.filter((e) => e.district !== null);
    expect(
      judges.map((e) => [
        e.key,
        e.title,
        e.seats.count?.value,
        e.district?.county_union,
        e.schedule,
        e.elected_in_part?.citation ?? null,
      ]),
    ).toEqual(
      DISTRICTS.map((d, i) => [
        `circuit-judge-${String(i + 1)}`,
        `Judge of the Circuit Court, ${d.title} Judicial District`,
        d.judges,
        `court-district-${String(i + 1)}`,
        d.judges > 1 ? 'or_court_judicial' : 'or_court_position',
        d.judges > 1 ? 'ORS 3.030' : null,
      ]),
    );
    expect(DISTRICTS.reduce((sum, d) => sum + d.judges, 0)).toBe(186);
  });

  it('each saved unit expands to its offices', () => {
    // The statewide courts on the state's district; the circuit courts of the captured counties on
    // their unions (the 4th narrowed to Multnomah, the 7th to Gilliam, the 8th to Baker). No court
    // office stands on a county.
    expect(courtOffices('state:OR')).toEqual([
      ['Judge of the Circuit Court, Eighth Judicial District', 'trial-judge', 1, false, 'county_union:OR:court-district-8'],
      ['Judge of the Circuit Court, Fourth Judicial District', 'trial-judge', 38, false, 'county_union:OR:court-district-4'],
      ['Judge of the Circuit Court, Seventh Judicial District', 'trial-judge', 4, false, 'county_union:OR:court-district-7'],
      ['Judge of the Oregon Court of Appeals', 'state-appellate-judge', 13, false, 'tiger:state:41'],
      ['Judge of the Oregon Tax Court', 'trial-judge', 1, false, 'tiger:state:41'],
      ['Justice of the Oregon Supreme Court', 'state-appellate-judge', 7, false, 'tiger:state:41'],
    ]); // prettier-ignore
    for (const county of ['census:183793', 'census:111584', 'census:173621']) {
      expect(courtOffices(county)).toEqual([]);
    }
  });

  it('elections follow the schedules', () => {
    // The window runs from 2025-11-04 to 2029-12-08. The 2026 nominating election is the primary of
    // 19 May (ORS 254.056(2)); the period opens on the 250th day before it and closes on the 70th
    // (ORS 249.037(1)), at 5 p.m. (ORS 246.021(1)), and an incumbent closes seven days earlier
    // (ORS 260.034). The general of 3 November takes the two highest when no one had a majority
    // (ORS 249.088(1)(a)), with no paper filed for it; 2028 repeats the pair.
    const elected = [
      [
        '2026-05-19',
        'primary',
        null,
        ['incumbent', '2025-09-11', '2026-03-03', '17:00'],
        ['nonpartisan', '2025-09-11', '2026-03-10', '17:00'],
      ],
      ['2026-11-03', 'general', null],
    ];
    for (const title of [
      'Justice of the Oregon Supreme Court',
      'Judge of the Oregon Court of Appeals',
      'Judge of the Circuit Court, Fourth Judicial District',
      'Judge of the Circuit Court, Seventh Judicial District',
    ]) {
      const dates = datesOf(title);
      expect(dates.slice(0, 2)).toEqual(elected);
      expect(dates.slice(2).map((e) => [e[0], e[1]])).toEqual([
        ['2028-05-16', 'primary'],
        ['2028-11-07', 'general'],
      ]);
    }
    // A single judgeship's year is its own: with no derived cycle it has no election.
    expect(datesOf('Judge of the Oregon Tax Court')).toEqual([]);
    expect(datesOf('Judge of the Circuit Court, Eighth Judicial District')).toEqual([]);
  });
});

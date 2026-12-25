// Vermont's courts fragment, alone (D-950): checked as a fragment and expanded with the courts part
// on the federal holiday list over the captured rows of Chittenden County (50007) and Essex County
// (50009) and eight of their towns and cities, one or more of each justice of the peace population
// class. Every expected value is written by hand from data/templates/vt/courts.yaml, the sections it
// cites and the capture's rows; only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { vtRules } from '@citizenrun/rules/states/vt';
import {
  VT_COURT_FOUR_YEAR,
  VT_COURT_JP,
  VT_COURT_PARTISAN,
  vtCourtsPart,
} from '@citizenrun/rules/states/vt/courts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appliesTo } from '../expand/offices.ts';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries, validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-15';
const NOW = new Date('2026-12-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'vt', 'courts.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'vt', 'courts');
/** The towns' full entry is the municipal fragment's `town`, of the township kind. */
const STUB_KINDS = { town: 'township' } as const;

const CHITTENDEN = 'census:135927';
const ESSEX = 'census:114394';
const BURLINGTON = 'census:176546';
const WINOOSKI = 'census:176548';
const BOLTON = 'census:176589';
const WESTFORD = 'census:114416';
const UNDERHILL = 'census:209678';
const COLCHESTER = 'census:187832';
const BRUNSWICK = 'census:176594';
const CANAAN = 'census:194166';

/** The federal holidays, as a family other than the statewide one is run (D-950). */
const holidays = (year: number) => ({ state: 'VT', year, holidays: federalHolidays(year) });

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which the part
 * does not export: a stand-in part gives them no contest and no track, so the merged fragment
 * validates and expands with the part.
 */
function stubPart(fragment: FragmentTemplate): StateRulesPart {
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
      vtCourtsPart.schedules,
    ),
    trackSets: missing(
      entries.map((e) => e.track_set),
      vtCourtsPart.trackSets,
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let scratch: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT, { stubKinds: STUB_KINDS });
  rules = composeStateRules({ state: 'VT', holidays, parts: [vtCourtsPart, stubPart(fragment)] });
  scratch = await mkdtemp(join(tmpdir(), 'vt-courts-'));
  const templatePath = join(scratch, 'vt.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

function only<T>(items: readonly T[]): T {
  const [item] = items;
  if (item === undefined || items.length !== 1) {
    throw new Error(`expected one item, got ${String(items.length)}`);
  }
  return item;
}

/** The fragment's court entries of the government type `key`. */
function courtEntries(key: string): readonly OfficeEntry[] {
  return only(fragment.template.government_types.filter((t) => t.key === key)).offices.filter((e) =>
    FAMILY_OFFICE_TYPES.courts.includes(e.office_type),
  );
}

type Row = [string, string, number, boolean, string | null, number | null];

/** The unit's court offices as [title, type, seats, placeholder, district, term], by title. */
function view(key: string): Row[] {
  return officesOf(run, key)
    .filter((o) => o.office_type_id === 'trial-judge')
    .map((o): Row => [
      o.title,
      o.office_type_id,
      o.seats,
      o.placeholder,
      o.district_key,
      o.term_years,
    ])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function officeByTitle(key: string, title: string) {
  return only(officesOf(run, key).filter((o) => o.title === title));
}

function electionView(key: string, title: string): [string, string, string | null][] {
  return electionsOf(run, officeByTitle(key, title).slug).map((e) => [
    e.election_date,
    e.kind,
    e.party,
  ]);
}

function tracksView(key: string, title: string, date: string, kind: string, party: string | null) {
  const election = only(
    electionsOf(run, officeByTitle(key, title).slug).filter(
      (e) => e.election_date === date && e.kind === kind && e.party === party,
    ),
  );
  return tracksOf(run, election.source_key).map((t) => [
    t.track,
    t.opens_on,
    t.closes_on,
    t.where_to_file,
  ]);
}

const jp = (name: string) => `Justice of the peace, ${name}`;

describe('Vermont courts fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'courts', { officeTypeIds }, { state: 'VT' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'VT',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
    // Only the fixture's sections were stubbed, and the three government types the entries extend.
    expect([...fragment.stubbed].sort()).toEqual(
      [
        'county_pay',
        'county_sets',
        'eligibility_common',
        'federal',
        'government_types:city',
        'government_types:county',
        'government_types:town',
        'legislature',
        'parties_with_primaries',
        'party_committee',
        'special_districts',
        'statewide',
      ].sort(),
    );
  });

  it("the fragment names every id of the part, and only the part's", () => {
    const entries = [...courtEntries('county'), ...courtEntries('town'), ...courtEntries('city')];
    expect(entries.map((e) => e.key)).toEqual([
      'assistant-judges',
      'probate-judge',
      'justices-of-the-peace-town-1000',
      'justices-of-the-peace-town-2000',
      'justices-of-the-peace-town-3000',
      'justices-of-the-peace-town-5000',
      'justices-of-the-peace-town-by-vote',
      'justices-of-the-peace-city-1000',
      'justices-of-the-peace-city-2000',
      'justices-of-the-peace-city-3000',
      'justices-of-the-peace-city-5000',
    ]);
    expect([...new Set(entries.map((e) => e.schedule))].sort()).toEqual(
      [...vtCourtsPart.schedules].sort(),
    );
    expect([...new Set(entries.map((e) => e.track_set))].sort()).toEqual(
      [...vtCourtsPart.trackSets].sort(),
    );
    expect(courtEntries('county').map((e) => [e.schedule, e.track_set])).toEqual([
      [VT_COURT_FOUR_YEAR, VT_COURT_PARTISAN],
      [VT_COURT_FOUR_YEAR, VT_COURT_PARTISAN],
    ]);
    for (const entry of [...courtEntries('town'), ...courtEntries('city')]) {
      expect([entry.schedule, entry.track_set], entry.key).toEqual([VT_COURT_JP, VT_COURT_JP]);
    }
    // No court sits on the state or on a union of counties: the voters elect no appellate judge
    // and retain none (Vt. Const. ch. II, §§ 32 to 34).
    expect(fragment.template.statewide.filter((e) => e.office_type.endsWith('judge'))).toEqual([]);
    expect(entries.every((e) => e.district === null && e.retention === null)).toBe(true);
  });

  it('each saved unit expands to its offices', () => {
    // The county judges: two assistant judges and one probate judge in each county, four years.
    expect(view(CHITTENDEN)).toEqual([
      ['Chittenden County Assistant Judge', 'trial-judge', 2, false, 'tiger:county:50007', 4],
      ['Chittenden County Probate Judge', 'trial-judge', 1, false, 'tiger:county:50007', 4],
    ]);
    expect(view(ESSEX)).toEqual([
      ['Essex County Assistant Judge', 'trial-judge', 2, false, 'tiger:county:50009', 4],
      ['Essex County Probate Judge', 'trial-judge', 1, false, 'tiger:county:50009', 4],
    ]);
    expect(view('state:VT')).toEqual([]);
  });

  it('justices of the peace by population class', () => {
    // Vt. Const. ch. II, § 52, by the listing's population: Bolton 1,292 (seven), Westford 2,109
    // (ten), Underhill 3,123 (twelve), Colchester 17,807 and the cities of Burlington 44,432 and
    // Winooski 8,370 (fifteen).
    const office = (name: string, seats: number, district: string): Row[] => [
      [jp(name), 'trial-judge', seats, false, district, 2],
    ];
    expect(view(BOLTON)).toEqual(office('Bolton town', 7, 'tiger:cousub:5000706550'));
    expect(view(WESTFORD)).toEqual(office('Westford town', 10, 'tiger:cousub:5000780350'));
    expect(view(UNDERHILL)).toEqual(office('Underhill town', 12, 'tiger:cousub:5000773975'));
    expect(view(COLCHESTER)).toEqual(office('Colchester town', 15, 'tiger:cousub:5000714875'));
    expect(view(BURLINGTON)).toEqual(office('Burlington city', 15, 'tiger:place:5010675'));
    expect(view(WINOOSKI)).toEqual(office('Winooski city', 15, 'tiger:place:5085150'));
  });

  it("a town under one thousand gets the placeholder entry's office", () => {
    // Brunswick (86) and Canaan (896) "may elect any number not exceeding five": no count, so the
    // `placeholder: true` entry's office, with one seat, no term (its act-on fields are null) and
    // the justices' elections.
    expect(view(BRUNSWICK)).toEqual([
      [jp('Brunswick town'), 'trial-judge', 1, true, 'tiger:cousub:5000910075', null],
    ]);
    expect(view(CANAAN)).toEqual([
      [jp('Canaan town'), 'trial-judge', 1, true, 'tiger:cousub:5000911800', null],
    ]);
    expect(electionView(BRUNSWICK, jp('Brunswick town'))).toEqual([
      ['2026-11-03', 'general', null],
      ['2028-11-07', 'general', null],
    ]);
  });

  it('elections follow the schedules', () => {
    // The window from 400 days before 15 December 2026 to 1,095 days after it: the county judges'
    // 2026 cycle (the next, 2030, is past it); the justices of the peace in 2026 and 2028, at the
    // general election only (17 V.S.A. § 2351).
    expect(electionView(CHITTENDEN, 'Chittenden County Probate Judge')).toEqual([
      ['2026-08-11', 'primary', 'democratic'],
      ['2026-08-11', 'primary', 'progressive'],
      ['2026-08-11', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
      ['2030-08-13', 'primary', 'democratic'],
      ['2030-08-13', 'primary', 'progressive'],
      ['2030-08-13', 'primary', 'republican'],
      ['2030-11-05', 'general', null],
    ]);
    expect(electionView(ESSEX, 'Essex County Assistant Judge')).toEqual([
      ['2026-08-11', 'primary', 'democratic'],
      ['2026-08-11', 'primary', 'progressive'],
      ['2026-08-11', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
      ['2030-08-13', 'primary', 'democratic'],
      ['2030-08-13', 'primary', 'progressive'],
      ['2030-08-13', 'primary', 'republican'],
      ['2030-11-05', 'general', null],
    ]);
    expect(electionView(WESTFORD, jp('Westford town'))).toEqual([
      ['2026-11-03', 'general', null],
      ['2028-11-07', 'general', null],
    ]);
  });

  it('filers have their own deadlines', () => {
    const judge = 'Chittenden County Probate Judge';
    expect(tracksView(CHITTENDEN, judge, '2026-08-11', 'primary', 'republican')).toEqual([
      ['party_primary', '2026-04-27', '2026-05-28', 'the county clerk'],
    ]);
    expect(tracksView(CHITTENDEN, judge, '2026-11-03', 'general', null)).toEqual([
      ['independent', '2026-04-27', '2026-08-06', 'the Secretary of State'],
    ]);
    // A justice of the peace: the independent's statement with the town clerk, by the third Monday
    // in July (20 July 2026, 17 July 2028); the party's nominees come from its caucus.
    const justice = jp('Burlington city');
    expect(tracksView(BURLINGTON, justice, '2026-11-03', 'general', null)).toEqual([
      ['independent', '2026-04-27', '2026-07-20', 'the town clerk'],
    ]);
    expect(tracksView(BURLINGTON, justice, '2028-11-07', 'general', null)).toEqual([
      ['independent', '2028-04-24', '2028-07-17', 'the town clerk'],
    ]);
  });

  it('terms start on the first of February', () => {
    const entries = [...courtEntries('county'), ...courtEntries('town'), ...courtEntries('city')];
    for (const entry of entries) {
      const rule = entry.term_start?.value;
      expect(rule === undefined ? null : termStartDate(rule, 2026), entry.key).toBe('2027-02-01');
    }
  });

  it("the family's share of the full-state check: every town and city gets a justice office", async () => {
    type Unit = {
      readonly key: string;
      readonly kind: string;
      readonly name: string;
      readonly POPULATION: number | null;
    };
    const units = JSON.parse(await readFile(join(FIXTURE, 'units.json'), 'utf8')) as Unit[];
    const counts = new Map<string, number>();
    for (const unit of units) {
      const key = unit.kind === 'township' ? 'town' : 'city';
      const entries = courtEntries(key);
      const applying = entries.filter(
        (e, i) =>
          e.placeholder !== true &&
          appliesTo(e, `offices.${String(i)}`, unit.name, unit.POPULATION),
      );
      expect(applying.length, unit.name).toBeLessThanOrEqual(1);
      const placeholder = entries.find((e) => e.placeholder === true);
      const got = applying[0]?.key ?? (placeholder === undefined ? 'none' : placeholder.key);
      counts.set(got, (counts.get(got) ?? 0) + 1);
      if (unit.name.endsWith(' village')) {
        // An incorporated village elects no justice of the peace of its own.
        expect(got, unit.name).toBe('none');
      } else {
        expect(got, unit.name).not.toBe('none');
      }
    }
    expect(Object.fromEntries([...counts].sort())).toEqual({
      'justices-of-the-peace-city-2000': 1,
      'justices-of-the-peace-city-3000': 1,
      'justices-of-the-peace-city-5000': 8,
      'justices-of-the-peace-town-1000': 76,
      'justices-of-the-peace-town-2000': 36,
      'justices-of-the-peace-town-3000': 23,
      'justices-of-the-peace-town-5000': 21,
      'justices-of-the-peace-town-by-vote': 81,
      none: 29,
    });
    // Every county: both county entries apply to every county unit.
    expect(courtEntries('county').every((e) => e.applies_to === null)).toBe(true);
  });
});

// The statute pass (D-941, D-942) on the merged folder (data/templates/vt/, every family's fragment)
// with the registered module, over the same saved units. Vermont's voters elect no court on a union
// of counties (each probate district is one county, 4 V.S.A. § 272(a)) and retain no judge (Vt.
// Const. ch. II, §§ 32 to 34), so the county union and retention cases have no subject, and the
// courts part is unchanged.
const STATE_TEMPLATE = join(repoRoot(), 'data', 'templates', 'vt');

describe('Vermont statute pass, court', () => {
  const SECTION = 'https://legislature.vermont.gov/statutes/section';
  const CONSTITUTION =
    'https://legislature.vermont.gov/statutes/constitution-of-the-state-of-vermont/';
  // 24 V.S.A. § 133(d): the assistant judges order the county tax, within the five-cent cap.
  const COUNTY_TAX = {
    power_id: 'property-tax-levy',
    relevance: 3,
    quote:
      'the assistant judges shall review the proposed budget of the county in light of any discussion thereon at the county meeting and, if deemed expedient, make and deliver to the county treasurer a written order directing the treasurer to issue, on or before March 1 following, the statements required by 32 V.S.A. § 4965, and warrants to the several treasurers of the towns for the collection of a tax sufficient to pay such indebtedness and estimated expense, but the whole amount of such tax shall not exceed in one year five cents on a dollar of the equalized grand list of such county.',
    source_url: `${SECTION}/24/005/00133`,
  };
  // 17 V.S.A. § 2538(a)(2): justices in pairs deliver the early voter absentee ballots.
  const BALLOT_DELIVERY = {
    power_id: 'election-administration',
    relevance: 2,
    quote:
      'Not later than three days prior to the election, the board of civil authority or, upon request of the board, the town clerk, shall designate in pairs justices of the peace in numbers sufficient to deliver early voter absentee ballots to the applicants for early voter absentee ballots who have stated in their applications that they are unable to vote in person at the polling place due to illness, injury, or disability.',
    source_url: `${SECTION}/17/051/02538`,
  };
  // 17 V.S.A. § 2454(a): the board of civil authority, of which a town's justices are members
  // (§ 2103(5)), appoints the assistant election officers.
  const ELECTION_OFFICERS = {
    power_id: 'poll-worker-appointments',
    relevance: 3,
    quote:
      'Prior to the day of the election, the board of civil authority shall appoint a sufficient number of voters from each municipality to serve as assistant election officers.',
    source_url: `${SECTION}/17/051/02454`,
  };
  // 32 V.S.A. § 4404(a): the board hears appeals from the listers' grand list.
  const GRAND_LIST_APPEALS = {
    power_id: 'assessment-appeals',
    relevance: 2,
    quote:
      'Within 14 days after the date of notice thereof, a person aggrieved by the final decision of the listers under the provisions of section 4221 of this title may appeal in writing therefrom to the board of civil authority by lodging his or her appeal with the town clerk, who shall record the same in the book containing the abstract of individual lists.',
    source_url: `${SECTION}/32/131/04404`,
  };
  const FEBRUARY_FIRST = { month: 2, day: 1, nth_weekday: null, year_offset: 1 };

  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: STATE_TEMPLATE,
      rules: vtRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function mergedOffice(unit: string, title: string) {
    return only(officesOf(merged, unit).filter((o) => o.title === title));
  }

  function mergedEntry(typeKey: string, key: string): OfficeEntry {
    return only(
      merged.template.template.government_types
        .filter((t) => t.key === typeKey)
        .flatMap((t) => t.offices)
        .filter((e) => e.key === key),
    );
  }

  function powersOf(slug: string) {
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p) => ({
        power_id: p.power_id,
        relevance: p.relevance,
        quote: p.quote,
        source_url: p.source_url,
      }));
  }

  it('courts of one county are county offices', () => {
    // Vt. Const. ch. II, §§ 50, 51: the assistant judges and the probate judge are elected by the
    // voters of their districts, which are the counties (4 V.S.A. § 272(a)).
    const row = (unit: string, title: string) => {
      const o = mergedOffice(unit, title);
      return [o.title, o.jurisdiction_key, o.district_key, o.seats, o.term_years, o.partisan];
    };
    expect(row(CHITTENDEN, 'Chittenden County Assistant Judge')).toEqual([
      'Chittenden County Assistant Judge',
      CHITTENDEN,
      'tiger:county:50007',
      2,
      4,
      true,
    ]);
    expect(row(ESSEX, 'Essex County Probate Judge')).toEqual([
      'Essex County Probate Judge',
      ESSEX,
      'tiger:county:50009',
      1,
      4,
      true,
    ]);
    // No judge sits on the state or on a union of counties.
    const judges = merged.expand.offices.filter(
      (o) => o.office_type_id === 'trial-judge' || o.office_type_id === 'state-appellate-judge',
    );
    expect(judges.filter((o) => o.district_key.startsWith('county_union:'))).toEqual([]);
    expect(judges.filter((o) => o.jurisdiction_key === 'state:VT')).toEqual([]);
    expect(merged.template.template.county_sets).toEqual([]);
  });

  it('statute powers carry their quotes', () => {
    expect(powersOf(mergedOffice(CHITTENDEN, 'Chittenden County Assistant Judge').slug)).toEqual([
      COUNTY_TAX,
    ]);
    expect(powersOf(mergedOffice(ESSEX, 'Essex County Assistant Judge').slug)).toEqual([
      COUNTY_TAX,
    ]);
    // A town's justices, in each population class: the ballot delivery and the board's duties
    // (the rows by power id).
    for (const [unit, name] of [
      [BOLTON, 'Bolton town'],
      [WESTFORD, 'Westford town'],
      [UNDERHILL, 'Underhill town'],
      [COLCHESTER, 'Colchester town'],
    ] as const) {
      expect(powersOf(mergedOffice(unit, jp(name)).slug), name).toEqual([
        GRAND_LIST_APPEALS,
        BALLOT_DELIVERY,
        ELECTION_OFFICERS,
      ]);
    }
    // A city's justices: only the ballot delivery, since a charter may constitute the city's board
    // without them (Burlington's: the City Council with the Mayor).
    for (const [unit, name] of [
      [BURLINGTON, 'Burlington city'],
      [WINOOSKI, 'Winooski city'],
    ] as const) {
      expect(powersOf(mergedOffice(unit, jp(name)).slug), name).toEqual([BALLOT_DELIVERY]);
    }
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The quoted lists replace the type's defaults: no assistant judge sits in a criminal case
    // (4 V.S.A. § 36(a)(3)) and the justices hold no judicial power (Vt. Const. ch. II, § 52).
    const listed = [
      mergedOffice(CHITTENDEN, 'Chittenden County Assistant Judge'),
      mergedOffice(WESTFORD, jp('Westford town')),
      mergedOffice(BURLINGTON, jp('Burlington city')),
    ];
    for (const office of listed) {
      expect(
        powersOf(office.slug).filter(
          (p) => p.power_id === 'bail-and-sentencing' || p.power_id === 'housing-court',
        ),
        office.title,
      ).toEqual([]);
    }
    // No power id names the probate jurisdiction (4 V.S.A. § 35), so the probate judge's entry has
    // no list and the national defaults of the type apply, at low with no quote.
    expect(mergedEntry('county', 'probate-judge').powers).toEqual([]);
    const probate = mergedOffice(CHITTENDEN, 'Chittenden County Probate Judge').slug;
    expect(
      merged.expand.officePowers
        .filter((p) => p.office_key === probate)
        .map((p) => [p.power_id, p.relevance, p.quote, p.source_url, p.confidence]),
    ).toEqual([
      ['bail-and-sentencing', 3, null, null, 'low'],
      ['housing-court', 2, null, null, 'low'],
    ]);
    // A town under one thousand takes the placeholder office, which carries no power at all.
    expect(powersOf(mergedOffice(BRUNSWICK, jp('Brunswick town')).slug)).toEqual([]);
  });

  it('terms start as the law says', () => {
    // Vt. Const. ch. II, § 50: the assistant judges' term "shall commence on the first day of
    // February next after their election"; § 51 the same for the probate judge; 4 V.S.A. § 491 for
    // the justices.
    expect(mergedEntry('county', 'assistant-judges').term_start).toEqual({
      value: FEBRUARY_FIRST,
      source_url: CONSTITUTION,
      quote:
        'The Assistant Judges shall be elected by the voters of their respective districts as established by law. Their judicial functions shall be established by law. Their term of office shall be four years and shall commence on the first day of February next after their election.',
      citation: 'Vt. Const. ch. II, § 50',
    });
    expect(mergedEntry('county', 'probate-judge').term_start?.citation).toBe(
      'Vt. Const. ch. II, § 51',
    );
    expect(mergedEntry('town', 'justices-of-the-peace-town-2000').term_start?.citation).toBe(
      '4 V.S.A. § 491',
    );
    // Judges elected on 3 November 2026 take office on 1 February 2027; those of 2030 on
    // 1 February 2031.
    expect(termStartDate(FEBRUARY_FIRST, 2026)).toBe('2027-02-01');
    expect(termStartDate(FEBRUARY_FIRST, 2030)).toBe('2031-02-01');
  });
});

// Texas's courts fragment, alone (D-950, D-951): checked as a fragment, composed with the base
// module (whose state general schedule the appellate entries name) and the courts part (whose
// track set they name), and expanded over three saved county units: Travis and Hays, of the Third
// Court of Appeals District, and Loving, of the Eighth, which has no statutory county court. Every
// expected value is written by hand from the fragment, the sections it cites (Tex. Const. art. 5,
// §§ 2, 4 and 6; Gov't Code §§ 22.201 and 22.216), the saved units and the part; only this
// family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { txBaseRules } from '@citizenrun/rules/states/tx/base';
import { TX_COURT_PARTISAN, txCourtsPart } from '@citizenrun/rules/states/tx/courts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadStatutePayFile } from '../../pay/data-files.ts';
import { StatutePayRowSchema } from '../../pay/schema.ts';
import { statewideOffices } from '../expand/statewide.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { parseYaml } from '../../lib/yaml.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries, validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'tx', 'courts.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'tx', 'courts');
// The window runs from 400 days before (4 November 2025) to 1,095 days after (8 December 2029):
// the 2026 and 2028 primaries, runoffs and generals, and none of 2024.
const TODAY = '2026-12-09';
const NOW = new Date('2026-12-09T12:00:00.000Z');
const STATE = 'state:TX';
const TRAVIS = 'census:191593';
const HAYS = 'census:175894';
const LOVING = 'census:175917';
const FAMILY_TYPES = new Set(['state-appellate-judge', 'trial-judge']);

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids that neither the
 * base nor the courts part exports. A test-only part declares those ids, and only those, with no
 * contests, so the merged template validates while every id of this fragment is the base's or the
 * part's.
 */
function withStubbedIds(template: StateTemplate): StateRules {
  const known = [...txBaseRules.schedules, ...txCourtsPart.schedules];
  const knownSets = [...txBaseRules.trackSets, ...txCourtsPart.trackSets];
  const offices: { schedule: string; track_set: string }[] = [
    ...template.legislature,
    ...Object.values(template.federal),
    ...templateOfficeEntries(template).map(({ entry }) => entry),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed sections',
    schedules: [...new Set(offices.map((o) => o.schedule))].filter((id) => !known.includes(id)),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !knownSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({
    state: 'TX',
    holidays: (year) => txBaseRules.holidays(year),
    base: txBaseRules,
    parts: [txCourtsPart, stubs],
  });
}

let fragmentText: string;
let fragment: StateTemplate;
let whole: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  fragment = parseYaml(fragmentText, 'courts.yaml') as StateTemplate;
  whole = await fragmentTemplateForTest(FRAGMENT);
  rules = withStubbedIds(whole.template);
  dir = await mkdtemp(join(tmpdir(), 'tx-courts-'));
  const templatePath = join(dir, 'tx.yaml');
  await writeFile(templatePath, whole.text);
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

function only<T>(items: readonly T[]): T {
  const [item] = items;
  if (item === undefined || items.length !== 1) {
    throw new Error(`expected one item, got ${String(items.length)}`);
  }
  return item;
}

/** The fragment's own office entries: the statewide entries and the county extension. */
function familyEntries(): readonly OfficeEntry[] {
  return [...fragment.statewide, ...fragment.government_types.flatMap((type) => type.offices)];
}

const familyOffices = (unit: string) =>
  officesOf(run, unit)
    .filter((o) => FAMILY_TYPES.has(o.office_type_id))
    .map((o) => [o.title, o.office_type_id, o.seats, o.term_years, o.placeholder, o.district_key])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));

function officeSlug(jurisdiction: string, title: string): string {
  return only(officesOf(run, jurisdiction).filter((o) => o.title === title)).slug;
}

const datesOf = (jurisdiction: string, title: string) =>
  electionsOf(run, officeSlug(jurisdiction, title)).map((e) => [e.election_date, e.kind, e.party]);

/** The even-year cycle of the base's state general schedule (Elec. Code §§ 41.002, 41.007). */
const cycle = (year: 2026 | 2028) =>
  year === 2026
    ? [
        ['2026-03-03', 'primary', 'democratic'],
        ['2026-03-03', 'primary', 'republican'],
        ['2026-05-26', 'primary_runoff', 'democratic'],
        ['2026-05-26', 'primary_runoff', 'republican'],
        ['2026-11-03', 'general', null],
      ]
    : [
        ['2028-03-07', 'primary', 'democratic'],
        ['2028-03-07', 'primary', 'republican'],
        ['2028-05-23', 'primary_runoff', 'democratic'],
        ['2028-05-23', 'primary_runoff', 'republican'],
        ['2028-11-07', 'general', null],
      ];

describe('Texas courts family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'courts', { officeTypeIds }, { state: 'TX' })).toEqual({
      ok: true,
    });
    const validated = validateTemplateText(whole.text, {
      state: 'TX',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
    expect([...whole.stubbed].sort()).toEqual(
      [
        'calendar_pages',
        'county_pay',
        'eligibility_common',
        'federal',
        'government_types:county',
        'legislature',
        'parties_with_primaries',
        'party_committee',
        'special_districts',
      ].sort(),
    );
    // The fragment carries only its family's keys.
    expect(Object.keys(fragment).sort()).toEqual(
      ['county_sets', 'government_types', 'schema_version', 'state', 'statewide'].sort(),
    );
  });

  it('ids carry the family prefix and each is named by the fragment', () => {
    const entries = familyEntries();
    expect(txCourtsPart.schedules).toEqual([]);
    expect(txCourtsPart.trackSets).toEqual([TX_COURT_PARTISAN]);
    for (const id of [...txCourtsPart.schedules, ...txCourtsPart.trackSets]) {
      expect(id.startsWith('tx_court_')).toBe(true);
      expect(entries.some((e) => e.schedule === id || e.track_set === id)).toBe(true);
    }
    // Every id an entry names is the base's or the part's.
    for (const entry of entries) {
      expect([...txBaseRules.schedules, ...txCourtsPart.schedules]).toContain(entry.schedule);
      expect([...txBaseRules.trackSets, ...txCourtsPart.trackSets]).toContain(entry.track_set);
    }
    // Every appellate entry, and only those, files on the part's track set.
    for (const entry of entries) {
      expect(entry.track_set === TX_COURT_PARTISAN, entry.key).toBe(
        entry.office_type === 'state-appellate-judge',
      );
    }
    // 9 Supreme Court and 9 Court of Criminal Appeals places (art. 5, §§ 2(a), 4(a)); the
    // fifteen courts of appeals of Gov't Code § 22.216: 9, 7, 6, 7, 13, 3, 4, 3, 4, 3, 3, 3, 6, 9
    // and 3 places (the Fifteenth's first three years, § 22.216(n-2)), 83 in all.
    const count = (type: string) => entries.filter((e) => e.office_type === type).length;
    expect([count('state-appellate-judge'), count('trial-judge')]).toEqual([101, 631]);
    const places = (court: number) =>
      entries.filter((e) => e.key.startsWith(`court-of-appeals-${String(court)}-`)).length;
    expect(Array.from({ length: 15 }, (_, i) => places(i + 1))).toEqual([
      9, 7, 6, 7, 13, 3, 4, 3, 4, 3, 3, 3, 6, 9, 3,
    ]);
    // Each place has one seat and one stagger group of six years (art. 5, §§ 2(c), 4(a), 6(b)).
    for (const entry of entries.filter((e) => e.office_type === 'state-appellate-judge')) {
      expect([entry.seats.count?.value, entry.body_size?.value, entry.term_years?.value]).toEqual([
        1, 1, 6,
      ]);
      expect(entry.stagger.map((g) => [g.seats, g.every])).toEqual([[1, 6]]);
    }
  });

  it('the courts of appeals sit on their districts', () => {
    const sets = new Map(fragment.county_sets.map((s) => [s.id, s]));
    // Gov't Code § 22.201(d): the Third District's 24 counties, Hays and Travis among them;
    // § 22.201(i): the Eighth's 17, Loving among them; (b) and (o) give the First and Fourteenth
    // the same ten counties, so their courts share one set.
    expect(sets.get('court-of-appeals-district-3')?.counties).toHaveLength(24);
    expect(sets.get('court-of-appeals-district-3')?.counties).toEqual(
      expect.arrayContaining(['48209', '48453']),
    );
    expect(sets.get('court-of-appeals-district-8')?.counties).toHaveLength(17);
    expect(sets.get('court-of-appeals-district-8')?.counties).toContain('48301');
    expect(sets.get('court-of-appeals-districts-1-and-14')?.counties).toHaveLength(10);
    // The Supreme Court, the Court of Criminal Appeals and the Fifteenth District (all counties,
    // § 22.201(p)) sit on the state.
    for (const entry of familyEntries().filter((e) => e.office_type === 'state-appellate-judge')) {
      const onState =
        entry.key.startsWith('supreme-court-') ||
        entry.key.startsWith('court-of-criminal-appeals-') ||
        entry.key.startsWith('court-of-appeals-15-');
      expect(entry.district === null, entry.key).toBe(onState);
    }
    expect(
      run.expand.districts
        .filter((d) => d.source_key.startsWith('county_union:'))
        .map((d) => [d.source_key, d.name])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    ).toEqual([
      ['county_union:TX:court-of-appeals-district-3', 'Third Court of Appeals District'],
      ['county_union:TX:court-of-appeals-district-8', 'Eighth Court of Appeals District'],
      ['county_union:TX:hays-county', 'Hays County'],
      ['county_union:TX:judicial-district-143', 'Loving, Reeves and Ward counties'],
      ['county_union:TX:judicial-district-22', 'Caldwell, Comal and Hays counties'],
      ['county_union:TX:judicial-district-274', 'Comal and Hays counties'],
      ['county_union:TX:travis-county', 'Travis County'],
    ]);
  });

  it('matches district judges and appellate places to the correct state base', async () => {
    const file = await loadStatutePayFile('TX');
    if (file === null) throw new Error('missing Texas schedules');
    const statute = file.entries
      .filter((entry) => entry.applies_to.jurisdiction_kind === 'state')
      .map((entry) =>
        StatutePayRowSchema.parse({
          ...entry,
          state: 'TX',
          grounded: { pay: { grounded: true, checked_at: NOW.toISOString(), reason: 'grounded' } },
        }),
      );
    const { drafts } = statewideOffices({
      stateFips: '48',
      stateName: 'Texas',
      statePopulation: null,
      template: whole.template,
      ctx: {
        state: 'TX',
        today: TODAY,
        now: NOW,
        rules,
        out: { ...run.template, template: whole.template },
        newestRetrievedOn: null,
        relevanceDefaults: new Map(),
        districtKeys: new Set(),
        unionPopulations: new Map(),
        pay: { register: [], statute },
      },
    });
    const paid = drafts.filter((d) => d.office.pay_annual_cents !== null);
    // October 2026 court structure, including 13 criminal district courts.
    const district = paid.filter((d) => d.office.title.startsWith('District Judge, '));
    expect(district).toHaveLength(519);
    expect(paid.filter((d) => d.office.title.includes('Criminal Judicial District'))).toHaveLength(
      13,
    );
    const appellate = paid.filter((d) => d.office.office_type_id === 'state-appellate-judge');
    expect(appellate).toHaveLength(84);
    expect(paid).toHaveLength(603);
    for (const { office, ref } of paid) {
      expect(office.title).not.toMatch(/Chief|Presiding/);
      const amount = office.title.startsWith('District Judge, ')
        ? 17_500_000
        : /Supreme Court|Court of Criminal Appeals/.test(office.title)
          ? 21_000_000
          : office.title.includes('Fifteenth Court of Appeals')
            ? 20_500_000
            : 19_250_000;
      expect(office.pay_annual_cents, office.title).toBe(amount);
      expect(office.field_meta['pay_annual_cents']?.rule_citation).toContain('state base only');
      expect(office.field_meta['pay_annual_cents']?.source_url).toBe(
        'https://www.txcourts.gov/media/1460947/judicial-salaries-effective-september-2025-updated-7-24-25.pdf',
      );
      expect(ref.pay_annual_cents).toBeNull();
    }
  });

  it('each saved unit expands to its offices', () => {
    const state = familyOffices(STATE);
    const appellate = state.filter((o) => o[1] === 'state-appellate-judge');
    const onDistrict = (key: string) => `county_union:TX:${key}`;
    expect(appellate.map((o) => [o[0], o[5]])).toEqual([
      ['Chief Justice, Eighth Court of Appeals', onDistrict('court-of-appeals-district-8')],
      ['Chief Justice, Fifteenth Court of Appeals', 'tiger:state:48'],
      ['Chief Justice, Supreme Court', 'tiger:state:48'],
      ['Chief Justice, Third Court of Appeals', onDistrict('court-of-appeals-district-3')],
      ['Judge, Court of Criminal Appeals, Place 2', 'tiger:state:48'],
      ['Judge, Court of Criminal Appeals, Place 3', 'tiger:state:48'],
      ['Judge, Court of Criminal Appeals, Place 4', 'tiger:state:48'],
      ['Judge, Court of Criminal Appeals, Place 5', 'tiger:state:48'],
      ['Judge, Court of Criminal Appeals, Place 6', 'tiger:state:48'],
      ['Judge, Court of Criminal Appeals, Place 7', 'tiger:state:48'],
      ['Judge, Court of Criminal Appeals, Place 8', 'tiger:state:48'],
      ['Judge, Court of Criminal Appeals, Place 9', 'tiger:state:48'],
      ['Justice, Eighth Court of Appeals, Place 2', onDistrict('court-of-appeals-district-8')],
      ['Justice, Eighth Court of Appeals, Place 3', onDistrict('court-of-appeals-district-8')],
      ['Justice, Fifteenth Court of Appeals, Place 2', 'tiger:state:48'],
      ['Justice, Fifteenth Court of Appeals, Place 3', 'tiger:state:48'],
      ['Justice, Supreme Court, Place 2', 'tiger:state:48'],
      ['Justice, Supreme Court, Place 3', 'tiger:state:48'],
      ['Justice, Supreme Court, Place 4', 'tiger:state:48'],
      ['Justice, Supreme Court, Place 5', 'tiger:state:48'],
      ['Justice, Supreme Court, Place 6', 'tiger:state:48'],
      ['Justice, Supreme Court, Place 7', 'tiger:state:48'],
      ['Justice, Supreme Court, Place 8', 'tiger:state:48'],
      ['Justice, Supreme Court, Place 9', 'tiger:state:48'],
      ['Justice, Third Court of Appeals, Place 2', onDistrict('court-of-appeals-district-3')],
      ['Justice, Third Court of Appeals, Place 3', onDistrict('court-of-appeals-district-3')],
      ['Justice, Third Court of Appeals, Place 4', onDistrict('court-of-appeals-district-3')],
      ['Justice, Third Court of Appeals, Place 5', onDistrict('court-of-appeals-district-3')],
      ['Justice, Third Court of Appeals, Place 6', onDistrict('court-of-appeals-district-3')],
      ['Presiding Judge, Court of Criminal Appeals', 'tiger:state:48'],
    ]);
    for (const office of appellate) {
      expect([office[2], office[3], office[4]]).toEqual([1, 6, false]);
    }
    // The district courts of the saved counties (Gov't Code ch. 24), one judge each: 21 on Travis
    // County alone, 3 on Hays County alone, and the 22nd and 274th (Hays with its neighbours) and
    // the 143rd (Loving, Reeves and Ward). The statutory county and probate courts (Gov't Code
    // ch. 25) stand on their county's own union (D-1009): Travis's nine courts at law and two
    // probate courts, Hays's three courts at law.
    const countyCourts = [
      ['Hays County Court at Law Judge', 'trial-judge', 3, 4, false, onDistrict('hays-county')],
      ['Travis County Court at Law Judge', 'trial-judge', 9, 4, false, onDistrict('travis-county')],
      [
        'Travis County Probate Court Judge',
        'trial-judge',
        2,
        4,
        false,
        onDistrict('travis-county'),
      ],
    ];
    const isCountyCourt = (o: readonly unknown[]) => countyCourts.some((c) => c[0] === o[0]);
    expect(state.filter(isCountyCourt).sort()).toEqual(countyCourts);
    const district = state.filter((o) => o[1] === 'trial-judge' && !isCountyCourt(o));
    const byUnion = new Map<unknown, number>();
    for (const office of district) {
      expect([office[2], office[3], office[4]]).toEqual([1, 4, false]);
      byUnion.set(office[5], (byUnion.get(office[5]) ?? 0) + 1);
    }
    expect(Object.fromEntries(byUnion)).toEqual({
      [onDistrict('travis-county')]: 21,
      [onDistrict('hays-county')]: 3,
      [onDistrict('judicial-district-22')]: 2,
      [onDistrict('judicial-district-274')]: 1,
      [onDistrict('judicial-district-143')]: 1,
    });
    expect(state).toHaveLength(61);
    // The county extension holds the justice of the peace placeholder alone, so every county gets
    // it: no other trial-judge entry of the county type applies (PIPE-expand step 2).
    expect(familyOffices(TRAVIS)).toEqual([
      ['Travis County Justice of the Peace', 'trial-judge', 1, null, true, 'tiger:county:48453'],
    ]);
    expect(familyOffices(HAYS)).toEqual([
      ['Hays County Justice of the Peace', 'trial-judge', 1, null, true, 'tiger:county:48209'],
    ]);
    expect(familyOffices(LOVING)).toEqual([
      ['Loving County Justice of the Peace', 'trial-judge', 1, null, true, 'tiger:county:48301'],
    ]);
  });

  it('elections follow the schedules', () => {
    // The 2026 ballot: Chief Justice and Places 7 and 8 of the Supreme Court, Places 3, 4 and 9 of
    // the Court of Criminal Appeals, the chief justices of the Third and Eighth courts and the
    // first election of the Fifteenth's three places; 2028: Supreme Court Places 3, 5 and 9, Court
    // of Criminal Appeals Places 2, 5 and 6, and the Third's Place 4.
    const in2026 = [
      'Chief Justice, Supreme Court',
      'Justice, Supreme Court, Place 7',
      'Justice, Supreme Court, Place 8',
      'Judge, Court of Criminal Appeals, Place 3',
      'Judge, Court of Criminal Appeals, Place 4',
      'Judge, Court of Criminal Appeals, Place 9',
      'Chief Justice, Third Court of Appeals',
      'Chief Justice, Eighth Court of Appeals',
      'Chief Justice, Fifteenth Court of Appeals',
      'Justice, Fifteenth Court of Appeals, Place 2',
      'Justice, Fifteenth Court of Appeals, Place 3',
    ];
    const in2028 = [
      'Justice, Supreme Court, Place 3',
      'Justice, Supreme Court, Place 5',
      'Justice, Supreme Court, Place 9',
      'Judge, Court of Criminal Appeals, Place 2',
      'Judge, Court of Criminal Appeals, Place 5',
      'Judge, Court of Criminal Appeals, Place 6',
      'Justice, Third Court of Appeals, Place 4',
    ];
    for (const { title, kind } of familyOffices(STATE).map((o) => ({
      title: String(o[0]),
      kind: o[1],
    }))) {
      const expected =
        kind === 'trial-judge'
          ? [] // the district courts stay on the base's no-election schedule
          : in2026.includes(title)
            ? cycle(2026)
            : in2028.includes(title)
              ? cycle(2028)
              : [];
      expect(datesOf(STATE, title), title).toEqual(expected);
    }
    expect(datesOf(STATE, 'Travis County Court at Law Judge')).toEqual([]);
    expect(datesOf(LOVING, 'Loving County Justice of the Peace')).toEqual([]);
  });

  it('appellate candidates file on the part track set', () => {
    const elections = electionsOf(run, officeSlug(STATE, 'Chief Justice, Supreme Court'));
    const rows = (date: string, party: string | null) =>
      tracksOf(
        run,
        only(elections.filter((e) => e.election_date === date && e.party === party)).source_key,
      ).map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.petition_opens,
        t.petition_due,
        t.fee_cents,
        t.signatures,
        t.where_to_file,
      ]);
    // § 172.023: the 30th day before the second Monday in December 2025 (8 December), to 6 p.m.;
    // § 172.024(a)(2): $3,750; § 172.021(g): 750 signatures beside the fee.
    expect(rows('2026-03-03', 'republican')).toEqual([
      [
        'party_primary',
        '2025-11-08',
        '2025-12-08',
        '18:00',
        null,
        null,
        375_000,
        750,
        'the state chair',
      ],
    ]);
    // Ch. 142: the declaration in the same window, the petition from the day after the primary to
    // the 30th day after the runoff primary (26 May + 30 = 25 June 2026).
    expect(rows('2026-11-03', null)).toEqual([
      [
        'independent',
        '2025-11-08',
        '2025-12-08',
        '18:00',
        '2026-03-04',
        '2026-06-25',
        0,
        null,
        'the secretary of state',
      ],
    ]);
    expect(rows('2026-05-26', 'democratic')).toEqual([]);
    // The Third District holds Travis County (more than 1.2 million): § 172.024(a)(8)'s $2,500 and
    // § 172.021(e)'s 250 signatures; the 2028 window is 13 November to 13 December 2027.
    const third = electionsOf(run, officeSlug(STATE, 'Justice, Third Court of Appeals, Place 4'));
    expect(
      tracksOf(
        run,
        only(third.filter((e) => e.election_date === '2028-03-07' && e.party === 'democratic'))
          .source_key,
      ).map((t) => [t.track, t.opens_on, t.closes_on, t.fee_cents, t.signatures]),
    ).toEqual([['party_primary', '2027-11-13', '2027-12-13', 250_000, 250]]);
  });
});

// Rhode Island's party family (each party's ward and town committee members) checked as its own
// fragment, before the state's folder has state.yaml, over the captured tiger:county districts of
// Newport County (44005) and Providence County (44007): Rhode Island has no county government, and
// its five TIGER counties are the areas the party jurisdictions stand on (PIPE-expand step 6). The
// party part is composed alone on Rhode Island's legal holidays. Every expected value is written by
// hand from data/templates/ri/party.yaml, R.I. Gen. Laws §§ 17-12-6, 17-12-8, 17-14-1, 17-14-7,
// 17-14-11, 17-14-13, 17-15-1 and 17-15-7 and the family's part.
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { riRules } from '@citizenrun/rules/states/ri';
import { riHolidays } from '@citizenrun/rules/states/ri/holidays';
import { riPartyPart } from '@citizenrun/rules/states/ri/party';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { PartyCommittee, StateTemplate } from '../../templates/schema.ts';
import { asWritten, fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-16';
const NOW = new Date('2026-12-16T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ri', 'party.yaml');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'ri');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ri', 'party');
const RULES_FIXTURES = join(repoRoot(), 'packages', 'rules', 'src', '__fixtures__', 'ri', 'party');
const STATUTES = 'https://webserver.rilegislature.gov/Statutes/TITLE17';

/** The two counties of the capture, with stage 1's names. */
const COUNTIES = [
  ['44005', 'Newport County'],
  ['44007', 'Providence County'],
] as const;
const PARTIES = [
  ['democratic', 'Democratic'],
  ['republican', 'Republican'],
] as const;
const KEY = 'ward-town-committee-member';
const LOCAL_BOARD =
  'The local board of canvassers of the city or town where the candidate is registered to vote';

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which no Rhode
 * Island part of this family exports: a stand-in part gives them no contest and no track, so the
 * merged fragment validates and expands with the family's part.
 */
function stubPart(fragment: FragmentTemplate): StateRulesPart {
  const t = fragment.template;
  const entries = [
    ...t.legislature,
    t.federal.us_house,
    t.federal.us_senate,
    ...t.statewide,
    ...t.government_types.flatMap((g) => g.offices),
    ...t.special_districts.flatMap((s) => s.offices),
  ];
  const own = (id: string) => id.startsWith('ri_party_');
  return {
    family: 'fixture-sections',
    schedules: [...new Set(entries.map((e) => e.schedule).filter((id) => !own(id)))],
    trackSets: [...new Set(entries.map((e) => e.track_set).filter((id) => !own(id)))],
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

let fragmentText: string;
let committee: PartyCommittee;
let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let scratch: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  committee = (parseYaml(fragmentText, 'party.yaml') as { party_committee: PartyCommittee })
    .party_committee;
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'RI',
    holidays: riHolidays,
    parts: [riPartyPart, stubPart(fragment)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'ri-party-'));
  const templatePath = join(scratch, 'ri.yaml');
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
  await rm(scratch, { recursive: true, force: true });
});

describe('Rhode Island party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'RI' })).toEqual({
      ok: true,
    });
    // Merged with the fixture sections, it validates with the family's part.
    const validated = validateTemplateText(fragment.text, {
      state: 'RI',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
    // No county government type: the fragment writes the party block only.
    expect(fragmentText).not.toMatch(/kind: '?county'?/);
  });

  it('every id of the part is named by the fragment', () => {
    const named = committee.offices.flatMap((o) => [o.schedule, o.track_set]);
    for (const id of [...riPartyPart.schedules, ...riPartyPart.trackSets]) {
      expect(named).toContain(id);
    }
    for (const id of named) {
      expect(id.startsWith('ri_party_')).toBe(true);
    }
  });

  it('ward and town committees follow chapters 12 and 15', () => {
    // Elected at the primary (§ 17-15-7(b)), by ward in the cities and by town in the towns
    // (§ 17-12-6); the code fixes no number of members, so the entry carries no count; no single
    // term in years (Providence's ward committees are elected every fourth year).
    expect(committee.selection).toMatchObject({
      value: 'primary_ballot',
      source_url: `${STATUTES}/17-15/17-15-7.htm`,
      citation: 'R.I. Gen. Laws § 17-15-7(b)',
    });
    expect(committee.unit).toBe('ward');
    expect(committee.seats_rule.citation).toBe('R.I. Gen. Laws § 17-12-6');
    expect(committee.seats_rule.quote).toContain(
      'provided, that the ward committees in the city of Providence shall be elected quadrennially',
    );
    expect(committee.term_years).toBeNull();
    expect(committee.parties).toEqual(['democratic', 'republican']);
    expect(
      committee.offices.map((o) => [
        o.key,
        o.office_type,
        o.applies_to,
        o.seats.count,
        o.term_years,
        o.term_start,
        o.schedule,
        o.track_set,
        o.partisan?.citation ?? null,
        o.placeholder ?? false,
      ]),
    ).toEqual([
      [
        KEY,
        'party-precinct-committee',
        null,
        null,
        null,
        null,
        'ri_party_committee',
        'ri_party_committee',
        'R.I. Gen. Laws § 17-12-6',
        true,
      ],
    ]);
    expect(committee.offices.map((o) => o.eligibility.map((e) => [e.kind, e.citation]))).toEqual([
      [
        ['residency', 'R.I. Gen. Laws § 17-12-8(a)'],
        ['registered_voter', 'R.I. Gen. Laws § 17-14-2(a)'],
        ['party_member', 'R.I. Gen. Laws § 17-14-1.1'],
      ],
    ]);
    // The state committee and the senatorial and representative district committees are elected
    // by legislative district, which no party committee entry places: no party-committee entry.
    expect(committee.offices.some((o) => o.office_type === 'party-committee')).toBe(false);
    for (const key of [
      'state-committee-member',
      'senatorial-district-committee-member',
      'representative-district-committee-member',
    ]) {
      expect(fragmentText).not.toMatch(new RegExp(`key: '?${key}'?$`, 'm'));
    }
    // The dates are on the statewide fragment's calendar page.
    expect(fragmentText).not.toMatch(/^calendar_pages:/m);
  });

  it('each saved unit expands to its offices', () => {
    // One party jurisdiction per county and party, each with one ward and town committee office.
    const parties = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => [j.source_key, j.name]);
    expect(parties).toEqual([
      ...COUNTIES.flatMap(([geoid, county]) =>
        PARTIES.map(([key, label]) => [`party:RI:${geoid}:${key}`, `${county} ${label} Party`]),
      ),
      ...PARTIES.map(([key, label]) => [`party:RI:state:${key}`, `Rhode Island ${label} Party`]),
    ]);
    for (const [geoid, county] of COUNTIES) {
      for (const [key, label] of PARTIES) {
        const jurisdiction = `party:RI:${geoid}:${key}`;
        expect(
          officesOf(run, jurisdiction).map((o) => [
            o.title,
            o.office_type_id,
            o.seats,
            o.term_years,
            o.party_selection,
            o.district_key,
            o.placeholder,
          ]),
          jurisdiction,
        ).toEqual([
          [
            `${county} ${label} Party Ward and Town Committee Member`,
            'party-precinct-committee',
            1,
            null,
            'primary_ballot',
            `county_approx:${jurisdiction}`,
            true,
          ],
        ]);
      }
    }
    // The family's county-party offices only, one per county party jurisdiction.
    const refs = run.expand.officeRefs
      .filter((r) => r.jurisdiction_kind === 'party' && !r.jurisdiction_key.includes(':state:'))
      .map((r) => [r.party, r.template_key]);
    expect(refs).toEqual([
      ['democratic', KEY],
      ['republican', KEY],
      ['democratic', KEY],
      ['republican', KEY],
    ]);
  });

  it('party seats where no county government exists', () => {
    // The saved units hold no county jurisdiction: Rhode Island's counties have no government.
    // Stage 1's county districts still carry one party jurisdiction per party, whose district
    // stands in through the county.
    expect(run.expand.jurisdictions.some((j) => j.kind === 'county')).toBe(false);
    for (const [key, label] of PARTIES) {
      const jurisdiction = `party:RI:44005:${key}`;
      const district = run.expand.districts.find(
        (d) => d.source_key === `county_approx:${jurisdiction}`,
      );
      expect([district?.jurisdiction_key, district?.level, district?.geometry_quality]).toEqual([
        jurisdiction,
        'special',
        'county_approx',
      ]);
      const fallback = run.expand.districtFallbacks.find(
        (f) => f.district_key === `county_approx:${jurisdiction}`,
      );
      expect(fallback?.via_district_key).toBe('tiger:county:44005');
      expect(officesOf(run, jurisdiction).map((o) => o.title)).toEqual([
        `Newport County ${label} Party Ward and Town Committee Member`,
      ]);
    }
  });

  it('elections follow the schedules', () => {
    // The window of 2026-12-16 reaches the primary of Wednesday 9 September 2026 (the eighth
    // Tuesday, 8 September, is the day after Labor Day) and that of Tuesday 12 September 2028
    // (7 November 2028 less 56 days), each in the primary of the office's own party.
    for (const [geoid] of COUNTIES) {
      for (const [party] of PARTIES) {
        const [office] = officesOf(run, `party:RI:${geoid}:${party}`);
        expect(
          electionsOf(run, office?.slug ?? '').map((e) => [e.election_date, e.kind, e.party]),
          `${geoid} ${party}`,
        ).toEqual([
          ['2026-09-09', 'primary', party],
          ['2028-09-12', 'primary', party],
        ]);
      }
    }
  });

  it('committee candidates declare in June and file papers with the local board', () => {
    // § 17-14-1: the last Monday, Tuesday and Wednesday in June, by 4 p.m. (22 to 24 June 2026;
    // 26 to 28 June 2028); § 17-14-11(a): papers on the sixtieth day before the eighth Tuesday
    // (Friday 10 July 2026, Friday 14 July 2028). No other track.
    for (const [geoid] of COUNTIES) {
      for (const [party] of PARTIES) {
        const [office] = officesOf(run, `party:RI:${geoid}:${party}`);
        const rows = electionsOf(run, office?.slug ?? '').flatMap((e) =>
          tracksOf(run, e.source_key).map((t) => [
            e.election_date,
            t.track,
            t.opens_on,
            t.closes_on,
            t.closes_time,
            t.petition_due,
            t.where_to_file,
          ]),
        );
        expect(rows, `${geoid} ${party}`).toEqual([
          [
            '2026-09-09',
            'party_primary',
            '2026-06-22',
            '2026-06-24',
            '16:00',
            '2026-07-10',
            LOCAL_BOARD,
          ],
          [
            '2028-09-12',
            'party_primary',
            '2028-06-26',
            '2028-06-28',
            '16:00',
            '2028-07-14',
            LOCAL_BOARD,
          ],
        ]);
      }
    }
  });

  it('every party jurisdiction gets the committee office', async () => {
    // The family's share of the full-state check: the entry applies to every party jurisdiction
    // (applies_to null), so each county district of the capture carries an office for each party.
    const units = await loadPilotUnits(UNITS);
    const counties = units.districts.filter((d) => d.source_key.startsWith('tiger:county:'));
    expect(counties.map((d) => d.source_key)).toEqual(['tiger:county:44005', 'tiger:county:44007']);
    for (const county of counties) {
      const geoid = county.source_key.slice('tiger:county:'.length);
      for (const [party] of PARTIES) {
        expect(officesOf(run, `party:RI:${geoid}:${party}`), `${geoid} ${party}`).toHaveLength(1);
      }
    }
  });

  it('no computed date in a rules fixture', async () => {
    // The RI row of data/wave-dates.yaml (2028-06-26) is computed from § 17-14-1 (D-380).
    const names = (await readdir(RULES_FIXTURES)).filter((name) => name.endsWith('.ts'));
    expect(names).toContain('2026-primary.fixtures.ts');
    for (const name of names) {
      const text = await readFile(join(RULES_FIXTURES, name), 'utf8');
      expect(text, name).not.toContain('2028-06-26');
      expect(text, name).not.toMatch(/2028-\d\d-\d\d/);
    }
  });
});

describe('Rhode Island statute pass, party', () => {
  // The merged folder (every family's fragment) validated and expanded with the registered module
  // over the family's saved units, Newport and Providence Counties. Every expected value is written
  // by hand from R.I. Gen. Laws §§ 17-12-8, 17-14-1.1 and 17-14-2 and R.I. Const. art. III, §§ 1
  // and 2 on the General Assembly's hosts.
  let merged: StateTemplate;
  let mergedRun: PilotRun;

  const CONSTITUTION = 'https://rilegislature.gov/riconstitution/Constitution/C03.aspx';
  /** The entry's three rows, then the two common `other` rows its kinds leave in place. */
  const ROWS = [
    [
      'residency',
      'a qualified elector of the ward or town',
      `${STATUTES}/17-12/17-12-8.htm`,
      'No member of a ward, town, or district committee shall hold or continue to hold membership on the ward, town, or district committee, unless that member is a qualified elector of the ward, town, or district.',
    ],
    [
      'registered_voter',
      'qualified to vote in the party primary within the ward or town when the declaration is filed',
      `${STATUTES}/17-14/17-14-2.htm`,
      'No person shall be eligible to file a declaration of candidacy, or be eligible to be a candidate or be eligible to be voted for or to be nominated or elected in a party primary unless the person, at the time of filing the declaration, is qualified to vote in a primary within the district for the office which he or she seeks.',
    ],
    [
      'party_member',
      'not a member of another political party within ninety days of filing the declaration of candidacy',
      `${STATUTES}/17-14/17-14-1.1.htm`,
      'Whenever any person seeks elective office, that person shall not have been a member of a political party other than the declared political party within ninety (90) days of the filing of their declaration of candidacy',
    ],
    [
      'other',
      'a qualified elector for the office',
      CONSTITUTION,
      'No person shall hold any civil office unless that person be a qualified elector for such office.',
    ],
    [
      'other',
      'not convicted of, and no plea of nolo contendere to, a felony, or a misdemeanor resulting in a jail sentence of six months or more',
      CONSTITUTION,
      'An elector shall be disqualified as a candidate for elective or appointive state or local office or from holding such office if such elector has been convicted of or plead nolo contendere to a felony or if such elector has been convicted or plead nolo contendere to a misdemeanor resulting in a jail sentence of six months or more, either suspended or to be served.',
    ],
  ] as const;

  beforeAll(async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const validated = validateTemplateText(await readTemplateFile(TEMPLATE), {
      state: 'RI',
      officeTypeIds,
      powerIds,
      rules: riRules,
      isFixture: false,
    });
    if (!validated.ok) {
      throw new Error(validated.errors.map((e) => `${e.path} ${e.message}`).join('; '));
    }
    merged = validated.template;
    mergedRun = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: riRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  it('party offices carry their statute fields', () => {
    // The merged folder carries the fragment's committee as the fragment writes it.
    expect(asWritten(merged.party_committee)).toEqual(asWritten(committee));
    expect(merged.party_committee.offices.map((o) => o.key)).toEqual([KEY]);

    // Written explicitly: members hold office "from the date of their election" (§ 17-12-8(b)),
    // the primary, whose day no month and day or nth weekday states (§ 17-15-1): no term start.
    const [written] = committee.offices;
    expect(written && 'term_start' in written).toBe(true);
    expect(written?.term_start).toBeNull();
    const [entry] = merged.party_committee.offices;
    expect(entry?.term_start).toBeNull();
    expect(entry?.term_years).toBeNull();
    expect(mergedRun.template.template.party_committee.offices[0]?.term_start).toBeNull();

    // The election code's qualifications, unchanged by the pass (chapters 12 and 14 read whole):
    // an elector of the ward or town, a qualified primary voter, ninety days in no other party.
    expect(
      entry?.eligibility.map((e) => [e.kind, e.value, e.source_url, e.quote, e.citation]),
    ).toEqual([
      [...ROWS[0], 'R.I. Gen. Laws § 17-12-8(a)'],
      [...ROWS[1], 'R.I. Gen. Laws § 17-14-2(a)'],
      [...ROWS[2], 'R.I. Gen. Laws § 17-14-1.1'],
    ]);
    expect(entry?.job_restrictions).toEqual([]);

    // Each party office of the two counties carries the entry's rows, then the statewide family's
    // two common `other` rows (art. III, §§ 1 and 2), a kind the entry does not set; the common
    // registered-voter row gives way to the entry's. The harness grounds nothing, so each row is
    // low.
    const rows = ROWS.map(([kind, value, sourceUrl, quote]) => ({
      kind,
      value,
      quote,
      source_url: sourceUrl,
      confidence: 'low',
    }));
    const partyKeys = mergedRun.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => j.source_key);
    expect(partyKeys).toHaveLength((COUNTIES.length + 1) * PARTIES.length);
    for (const [geoid, county] of COUNTIES) {
      for (const [party, label] of PARTIES) {
        const key = `party:RI:${geoid}:${party}`;
        const offices = officesOf(mergedRun, key);
        expect(
          offices.map((o) => [
            o.title,
            o.office_type_id,
            o.seats,
            o.term_years,
            o.party_selection,
            o.placeholder,
          ]),
          key,
        ).toEqual([
          [
            `${county} ${label} Party Ward and Town Committee Member`,
            'party-precinct-committee',
            1,
            null,
            'primary_ballot',
            true,
          ],
        ]);
        for (const office of offices) {
          expect(office.eligibility ?? [], office.title).toEqual(rows);
          expect(
            electionsOf(mergedRun, office.slug).map((e) => [e.election_date, e.kind, e.party]),
            office.title,
          ).toEqual([
            ['2026-09-09', 'primary', party],
            ['2028-09-12', 'primary', party],
          ]);
        }
      }
    }
  });
});

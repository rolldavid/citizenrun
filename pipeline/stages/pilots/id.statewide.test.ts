// Idaho's statewide family (D-950): its fragment checked alone, the fragment expanded over the saved
// state unit and stage 2's office refs with the family's part, and stage 2's House and Senate
// offices over two saved districts. Stage 2 ran before the state had a template, so its refs carry
// no schedule; the test gives three of them what stage 2 gives a ref from the fragment's legislature
// and federal entries, written by hand. Every expected value below is worked by hand from the
// fragment, the saved units and the cited sections, never computed by the code under test. The
// test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BDistrictSchema } from '@citizenrun/shared';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { idRules } from '@citizenrun/rules/states/id';
import { idHolidays } from '@citizenrun/rules/states/id/holidays';
import { idStatewidePart } from '@citizenrun/rules/states/id/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { chamberEligibility } from '../expand/eligibility.ts';
import { buildKnownBodies } from '../s02-known.ts';
import { GROUNDED, district, knownInput } from '../s02-known.fixtures.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'id', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'id', 'statewide');
const LEGISLATIVE_DISTRICTS = join(UNITS, 'legislative-districts.ndjson');
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');
const STATE = 'state:ID';

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template, answered with
 * no contest and no track: no assertion reads them.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['id_county_general', 'id_local_odd', 'id_state_primary', 'id_state_general'],
  trackSets: ['id_nonpartisan', 'id_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'ID',
  holidays: idHolidays,
  parts: [idStatewidePart, stubSections],
});

const EVERY_EVEN_YEAR = [{ group: 'A', seats: 1, every: 2, first: 2024 }];

/** What stage 2 gives a ref from the fragment (PIPE-known-bodies), by district, written by hand. */
const FROM_FRAGMENT: Readonly<Record<string, Partial<OfficeRefRow>>> = {
  'tiger:sldu:16019': {
    schedule: 'id_legislature',
    track_set: 'id_partisan',
    partisan: true,
    stagger: EVERY_EVEN_YEAR,
    stagger_group: 'A',
    term_years: 2,
  },
  'tiger:sldl:16019': {
    schedule: 'id_legislature',
    track_set: 'id_partisan',
    partisan: true,
    stagger: EVERY_EVEN_YEAR,
    stagger_group: 'A',
    term_years: 2,
  },
  'tiger:cd:1601': { schedule: 'id_federal', track_set: 'id_partisan', partisan: true },
};

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;
let refs: readonly OfficeRefRow[];

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'id-statewide-'));
  const templatePath = join(dir, 'id.yaml');
  await writeFile(templatePath, fragment.text);
  const units = await loadPilotUnits(UNITS);
  refs = units.knownRefs.map((ref) => {
    const own = FROM_FRAGMENT[ref.district_key];
    return own === undefined ? ref : { ...ref, ...own };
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

function entry(key: string) {
  const found = fragment.template.statewide.filter((e) => e.key === key);
  expect(found, key).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error(`no entry ${key}`);
  }
  return only;
}

const Y2026 = [
  '2026-05-19 primary constitution',
  '2026-05-19 primary democratic',
  '2026-05-19 primary libertarian',
  '2026-05-19 primary republican',
  '2026-11-03 general',
];
const Y2028 = [
  '2028-05-16 primary constitution',
  '2028-05-16 primary democratic',
  '2028-05-16 primary libertarian',
  '2028-05-16 primary republican',
  '2028-11-07 general',
];

const EXECUTIVES = [
  ['governor', 'governor', 'Governor of Idaho'],
  ['lieutenant-governor', 'statewide-executive-other', 'Lieutenant Governor of Idaho'],
  ['secretary-of-state', 'secretary-of-state', 'Idaho Secretary of State'],
  ['state-controller', 'state-treasurer', 'Idaho State Controller'],
  ['state-treasurer', 'state-treasurer', 'Idaho State Treasurer'],
  ['attorney-general', 'attorney-general', 'Attorney General of Idaho'],
] as const;

describe('ID statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'ID' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'ID',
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

  it('every id of the part is named by the fragment, and every id it names is the part’s', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const named = new Set(
      [...text.matchAll(/(?:schedule|track_set): '([a-z0-9_]+)'/g)].map((m) => m[1]),
    );
    expect([...named].sort()).toEqual(
      [...new Set([...idStatewidePart.schedules, ...idStatewidePart.trackSets])].sort(),
    );
  });

  it('the statewide offices', () => {
    // Idaho Const. art. IV, § 1; the superintendent of public instruction is the schools family's.
    expect(
      fragment.template.statewide.map((e) => [
        e.key,
        e.office_type,
        e.title,
        e.schedule,
        e.track_set,
      ]),
    ).toEqual(
      EXECUTIVES.map(([key, type, title]) => [key, type, title, 'id_executive', 'id_partisan']),
    );
    for (const [key] of EXECUTIVES) {
      // Four-year terms from the first Monday in January after the election; 1974 and every four
      // years (34-607 to 34-612), so 2026.
      expect(entry(key).stagger).toEqual([{ group: 'A', seats: 1, every: 4, first: 2026 }]);
      expect(entry(key).term_years?.value).toBe(4);
      expect(entry(key).term_limit_terms).toBeNull();
      expect(entry(key).term_start?.value).toEqual({
        month: 1,
        day: null,
        nth_weekday: { n: 1, weekday: 'mon' },
        year_offset: 1,
      });
    }
    // The Open States executives carry no Wikidata position; the controller carries its item, and
    // the treasurer, with no item, its own roster (D-965).
    expect(
      fragment.template.statewide
        .filter((e) => e.wikidata_position !== null || e.roster_url !== null)
        .map((e) => [e.key, e.wikidata_position, e.roster_url]),
    ).toEqual([
      ['state-controller', 'Q5987532', 'https://sco.idaho.gov/'],
      ['state-treasurer', null, 'https://sto.idaho.gov/'],
    ]);
    expect(entry('attorney-general').eligibility.map((e) => e.kind)).toEqual([
      'min_age',
      'residency',
      'other',
      'other',
    ]);
    expect(entry('state-treasurer').eligibility[0]?.value).toBe('25');
  });

  it('the House elects two lettered positions in every district', () => {
    const senate = fragment.template.legislature.find((c) => c.office_type === 'state-senate');
    const house = fragment.template.legislature.find((c) => c.office_type === 'state-house');
    expect(senate?.seats_per_district).toBeNull();
    expect(house?.seats_per_district?.count.value).toBe(2);
    expect(house?.seats_per_district?.arrangement).toBe('positions');
    // 34-614A (2): "Position A", "Position B": lettered, never numbered (08 section 5.6 rule 6).
    expect(house?.seats_per_district?.position_label_pattern).toBe('Position {letter}');
    expect(house?.seats_by_district).toBeUndefined();
    for (const chamber of [senate, house]) {
      expect(chamber?.district_groups).toEqual([
        { group: 'A', districts: 'all', every: 2, first: 2024 },
      ]);
      expect(chamber?.term_years?.value).toBe(2);
      expect(chamber?.term_start?.value).toEqual({
        month: 12,
        day: 1,
        nth_weekday: null,
        year_offset: 0,
      });
      expect(chamber?.pay).toMatchObject({
        kind: 'salary',
        amount_cents: 2_500_000,
        period: 'year',
      });
    }
  });

  it('parties, federal offices and the common eligibility', () => {
    expect(fragment.template.parties_with_primaries).toEqual([
      'constitution',
      'democratic',
      'libertarian',
      'republican',
    ]);
    expect(fragment.template.federal.us_house.schedule).toBe('id_federal');
    expect(fragment.template.federal.us_senate.track_set).toBe('id_partisan');
    expect(fragment.template.eligibility_common.map((e) => [e.kind, e.citation])).toEqual([
      ['other', 'Idaho Const. art. VI, § 3'],
    ]);
    expect(fragment.template.calendar_pages.map((p) => [p.url, p.scope])).toEqual([
      ['https://voteidaho.gov/calendar/', 'state'],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // The six executive offices on the state's own district.
    expect(
      officesOf(run, STATE)
        .map((o) => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    ).toEqual(
      EXECUTIVES.map(([, type, title]) => [title, type, 1, false, 'tiger:state:16']).sort((a, b) =>
        String(a[0]).localeCompare(String(b[0])),
      ),
    );
    expect(officesOf(run, STATE).every((o) => o.partisan === true)).toBe(true);
    // Stage 2's refs: 35 Senate districts, 35 House districts (one ref each before the template
    // existed), two congressional districts and the two U.S. Senate seats.
    const count = (type: string) => refs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([35, 35, 2, 2]);
  });

  it('elections follow the schedules', () => {
    // The window runs from 2025-11-02 to 2029-12-06. The executive officers are elected in 1974
    // and every four years (34-607 to 34-612): the four parties' primaries on the third Tuesday in
    // May 2026 and the general of 3 November 2026 (34-601); the next in 2030, outside the window.
    for (const [, , title] of EXECUTIVES) {
      expect(dates(stateOffice(title).slug), title).toEqual([
        ...Y2026,
        '2030-05-21 primary constitution',
        '2030-05-21 primary democratic',
        '2030-05-21 primary libertarian',
        '2030-05-21 primary republican',
        '2030-11-05 general',
      ]);
    }
    // The Legislature and the House of Representatives of Congress every even year; 2028's
    // primary is May 16, its general November 7.
    for (const key of ['tiger:sldu:16019', 'tiger:sldl:16019', 'tiger:cd:1601']) {
      expect(dates(refOf((r) => r.district_key === key).slug), key).toEqual([...Y2026, ...Y2028]);
    }
  });

  it('the 2028 filing tracks of a representative', () => {
    // 2028: the primary May 16; the thirteenth Monday before it is February 21 and the twelfth
    // Friday February 25 (34-704 (2)); the write-in by the eleventh Friday, March 3 (34-702A (2));
    // withdrawal by March 3 before the primary and September 8 before the general of November 7
    // (34-717 (2)). The independent files in the same window with its petition (34-708 (2)).
    const representative = refOf((r) => r.district_key === 'tiger:sldl:16019');
    const elections = electionsOf(run, representative.slug);
    const primary = elections.find(
      (e) => e.kind === 'primary' && e.party === 'republican' && e.election_date === '2028-05-16',
    );
    const general = elections.find((e) => e.kind === 'general' && e.election_date === '2028-11-07');
    const shape = (key: string | undefined) =>
      tracksOf(run, key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.petition_due,
      ]);
    expect(shape(primary?.source_key)).toEqual([
      ['party_primary', '2028-02-21', '2028-02-25', '17:00', null],
      ['write_in', null, '2028-03-03', '17:00', null],
    ]);
    expect(shape(general?.source_key)).toEqual([
      ['independent', '2028-02-21', '2028-02-25', '17:00', '2028-02-25'],
      ['write_in', null, '2028-03-03', '17:00', null],
    ]);
  });

  it('applies only the member salary to both House positions and each senator for the first year', async () => {
    const districts = refs
      .filter((r) => r.district_key.startsWith('tiger:sld'))
      .map((r) => district('ID', r.district_key, r.slug));
    const input = await knownInput({
      state: 'ID',
      stateFips: '16',
      stateName: 'Idaho',
      districts,
      rules,
    });
    const grounded = {
      ...run.template.grounded,
      'legislature.0.pay': GROUNDED,
      'legislature.1.pay': GROUNDED,
    };
    for (const [today, active] of [
      ['2026-11-30', false],
      ['2026-12-01', true],
      ['2027-11-30', true],
      ['2027-12-01', true],
    ] as const) {
      const known = buildKnownBodies({
        ...input,
        today,
        now: new Date(today),
        template: { ...run.template, grounded },
      });
      expect(known.offices.filter((o) => o.office_type_id === 'state-house')).toHaveLength(70);
      expect(known.offices.filter((o) => o.office_type_id === 'state-senate')).toHaveLength(35);
      for (const member of known.offices) {
        expect(member.pay_annual_cents, today).toBe(active ? 2_500_000 : null);
        expect(member.field_meta['pay_annual_cents']?.source_url, today).toBe(
          active ? 'https://legislature.idaho.gov/resources/citizenlegislature/' : undefined,
        );
      }
      expect(known.officeRefs.every((r) => r.pay_annual_cents === null)).toBe(true);
    }
  });

  it('House positions are two offices per district', async () => {
    const text = await readFile(LEGISLATIVE_DISTRICTS, 'utf8');
    const districts = text
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => BDistrictSchema.parse(JSON.parse(line)));
    expect(districts.map((d) => d.source_key)).toEqual(['tiger:sldl:16019', 'tiger:sldu:16019']);
    const known = buildKnownBodies(
      await knownInput({
        state: 'ID',
        stateFips: '16',
        stateName: 'Idaho',
        today: '2026-06-01',
        now: new Date('2026-06-01T12:00:00.000Z'),
        districts,
        template: run.template,
        rules,
        openStates: [],
        legislators: [],
      }),
    );
    // 34-614A (2): the secretary of state labels the positions "Position A" and "Position B".
    const house = known.offices.filter((o) => o.office_type_id === 'state-house');
    expect(house.map((o) => [o.district_key, o.title, o.seats]).sort()).toEqual([
      ['tiger:sldl:16019', 'State Representative, District 19, Position A', 1],
      ['tiger:sldl:16019', 'State Representative, District 19, Position B', 1],
    ]);
    const senate = known.offices.filter((o) => o.office_type_id === 'state-senate');
    expect(senate.map((o) => [o.district_key, o.title, o.seats])).toEqual([
      ['tiger:sldu:16019', 'State Senator, District 19', 1],
    ]);
    const houseRefs = known.officeRefs.filter((r) => r.office_type_id === 'state-house');
    expect(houseRefs.map((r) => [r.district_key, r.seats, r.schedule, r.track_set])).toEqual([
      ['tiger:sldl:16019', 1, 'id_legislature', 'id_partisan'],
      ['tiger:sldl:16019', 1, 'id_legislature', 'id_partisan'],
    ]);
  });
});

const MERGED = join(repoRoot(), 'data', 'templates', 'id');
const LEG = 'https://legislature.idaho.gov/statutesrules/';
const IDSTAT = `${LEG}idstat/`;
const ART_III_6 = `${LEG}idconst/ArtIII/Sect6/`;
const ART_IX_7 = `${LEG}idconst/ArtIX/Sect7/`;
const SECT_34_614 = `${IDSTAT}Title34/T34CH6/SECT34-614/`;

describe('Idaho statute pass, statewide', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    const units = await loadPilotUnits(UNITS);
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: idRules,
      units: { ...units, knownRefs: refs },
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

  function mergedEntry(key: string) {
    const found = merged.template.template.statewide.filter((e) => e.key === key);
    expect(found, key).toHaveLength(1);
    const [only] = found;
    if (only === undefined) {
      throw new Error(`no entry ${key}`);
    }
    return only;
  }

  function powersOf(title: string) {
    const slug = mergedOffice(title).slug;
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .sort((a, b) => a.power_id.localeCompare(b.power_id));
  }

  function summary(title: string) {
    return powersOf(title).map((p) => [p.power_id, p.relevance, p.source_url]);
  }

  it('statute powers carry their quotes', () => {
    // Idaho Const. art. IV, § 10 (the veto) and art. IX, § 7 (the land board); the boards and the
    // director the governor appoints: 41-202(2), 47-314(1), 59-1304(1), 33-102(1), 61-201.
    expect(summary('Governor of Idaho')).toEqual([
      ['insurance-rate-review', 1, `${IDSTAT}Title41/T41CH2/SECT41-202/`],
      ['oil-gas-permits', 1, `${IDSTAT}Title47/T47CH3/SECT47-314/`],
      ['pension-investment', 1, `${IDSTAT}Title59/T59CH13/SECT59-1304/`],
      ['state-education-policy', 1, `${IDSTAT}Title33/T33CH1/SECT33-102/`],
      ['state-land-leasing', 2, ART_IX_7],
      ['state-legislation', 2, `${LEG}idconst/ArtIV/Sect10/`],
      ['utility-rates', 1, `${IDSTAT}Title61/T61CH2/SECT61-201/`],
    ]);
    expect(powersOf('Governor of Idaho').find((p) => p.power_id === 'utility-rates')?.quote).toBe(
      'The commission shall be comprised of three (3) members appointed by the governor, with the approval of the senate.',
    );
    // Art. IV, § 13: the lieutenant governor votes in the senate only on a tie.
    expect(summary('Lieutenant Governor of Idaho')).toEqual([
      ['state-legislation', 1, `${LEG}idconst/ArtIV/Sect13/`],
    ]);
    // 34-201 (the chief election officer; the county clerks conduct elections, 34-206) and
    // 67-6623(1) (campaign finance, enforced with each county clerk).
    expect(summary('Idaho Secretary of State')).toEqual([
      ['election-administration', 2, `${IDSTAT}Title34/T34CH2/SECT34-201/`],
      ['election-rules-enforcement', 2, `${IDSTAT}Title67/T67CH66/SECT67-6623/`],
      ['state-land-leasing', 2, ART_IX_7],
    ]);
    expect(summary('Idaho State Controller')).toEqual([['state-land-leasing', 2, ART_IX_7]]);
    expect(
      powersOf('Idaho State Controller').find((p) => p.power_id === 'state-land-leasing')?.quote,
    ).toBe(
      'The governor, superintendent of public instruction, secretary of state, attorney general and state controller shall constitute the state board of land commissioners, who shall have the direction, control and disposition of the public lands of the state, under such regulations as may be prescribed by law.',
    );
    // 67-1210(1): the treasurer invests the idle moneys of the treasury.
    expect(summary('Idaho State Treasurer')).toEqual([
      ['public-fund-investment', 3, `${IDSTAT}Title67/T67CH12/SECT67-1210/`],
    ]);
    // 67-1401(14) (medicaid fraud, with the county prosecutors) and 67-6625(3) (campaign finance,
    // with the prosecuting attorneys).
    expect(summary('Attorney General of Idaho')).toEqual([
      ['charging-decisions', 2, `${IDSTAT}Title67/T67CH14/SECT67-1401/`],
      ['election-rules-enforcement', 2, `${IDSTAT}Title67/T67CH66/SECT67-6625/`],
      ['state-land-leasing', 2, ART_IX_7],
    ]);
    // Every row carries its entry's quote and page.
    for (const [key, , title] of EXECUTIVES) {
      const want = mergedEntry(key)
        .powers.map((p) => [p.power, p.relevance, p.quote, p.source_url])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
      expect(
        powersOf(title).map((p) => [p.power_id, p.relevance, p.quote, p.source_url]),
        key,
      ).toEqual(want);
    }
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    // A pass entry replaces its type's defaults: the Attorney General's labor-law-enforcement
    // (wage claims are the department of labor's, 45-616(1)) and the controller's investment
    // defaults (the treasurer invests, 67-1210; the retirement board, 59-1312) are not carried.
    expect([...(defaults.get('attorney-general') ?? [])]).toEqual([['labor-law-enforcement', 2]]);
    expect(summary('Attorney General of Idaho').map(([id]) => id)).not.toContain(
      'labor-law-enforcement',
    );
    expect([...(defaults.get('state-treasurer') ?? [])]).toEqual([
      ['public-fund-investment', 3],
      ['pension-investment', 2],
    ]);
    expect(summary('Idaho State Controller').map(([id]) => id)).toEqual(['state-land-leasing']);
    // Both chambers carry their constitutional lawmaking powers with quotes.
    for (const chamber of merged.template.template.legislature) {
      expect(
        chamber.powers.map((p) => [p.power, p.relevance]),
        chamber.office_type,
      ).toEqual([
        ['state-legislation', 2],
        ['state-health-law', 2],
      ]);
    }
    const text = await readFile(LEGISLATIVE_DISTRICTS, 'utf8');
    const districts = text
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => BDistrictSchema.parse(JSON.parse(line)));
    const known = buildKnownBodies(
      await knownInput({
        state: 'ID',
        stateFips: '16',
        stateName: 'Idaho',
        today: '2026-06-01',
        now: new Date('2026-06-01T12:00:00.000Z'),
        districts,
        template: merged.template,
        rules: idRules,
        openStates: [],
        legislators: [],
      }),
    );
    const senator = known.offices.find((o) => o.office_type_id === 'state-senate');
    expect(senator?.title).toBe('State Senator, District 19');
    expect(
      known.officePowers
        .filter((p) => p.office_key === senator?.slug)
        .map((p) => [p.power_id, p.relevance, p.quote, p.source_url])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    ).toEqual([
      [
        'state-health-law',
        2,
        'The legislative power of the state shall be vested in a senate and house of representatives.',
        'https://legislature.idaho.gov/statutesrules/idconst/ArtIII/Sect1/',
      ],
      [
        'state-legislation',
        2,
        'The legislative power of the state shall be vested in a senate and house of representatives.',
        'https://legislature.idaho.gov/statutesrules/idconst/ArtIII/Sect1/',
      ],
    ]);
  });

  it("legislators carry the constitution's qualifications", () => {
    // Art. III, § 6 (an elector of the state; a year an elector of the county or district) and
    // Idaho Code § 34-614(2) (age 21, citizenship, and from January 1, 2027 a year of fixed
    // habitation in the district). Article III has no incompatible-office clause.
    const expected = [
      ['min_age', '21', SECT_34_614],
      [
        'residency',
        'elector of the county or district for the year before the election',
        ART_III_6,
      ],
      [
        'residency',
        'fixed habitation in the legislative district for the year before filing the declaration of candidacy (from January 1, 2027)',
        SECT_34_614,
      ],
      ['registered_voter', 'elector of Idaho at the time of the election', ART_III_6],
      ['other', 'United States citizen', SECT_34_614],
      [
        'other',
        'not convicted of a felony without restoration of the rights of citizenship',
        'https://legislature.idaho.gov/statutesrules/idconst/ArtVI/Sect3/',
      ],
    ];
    for (const type of ['state-senate', 'state-house']) {
      expect(
        chamberEligibility(merged.template, type, `${STATE}|${type}`)?.map((e) => [
          e.kind,
          e.value,
          e.source_url,
        ]),
        type,
      ).toEqual(expected);
    }
    for (const chamber of merged.template.template.legislature) {
      expect(chamber.job_restrictions, chamber.office_type).toEqual([]);
    }
  });

  it('terms start as the law says', () => {
    // Art. III, § 3: legislators from the first day of December after the general election.
    // Art. IV, § 1: the executive officers on the first Monday in January after the election.
    const { template } = merged.template;
    const december = { month: 12, day: 1, nth_weekday: null, year_offset: 0 };
    expect(
      template.legislature.map((c) => [c.office_type, c.term_start?.value, c.term_start?.citation]),
    ).toEqual([
      ['state-senate', december, 'Idaho Const. art. III, § 3'],
      ['state-house', december, 'Idaho Const. art. III, § 3'],
    ]);
    const senate = template.legislature[0]?.term_start?.value;
    expect(senate === undefined ? null : termStartDate(senate, 2026)).toBe('2026-12-01');
    for (const [key] of EXECUTIVES) {
      const rule = mergedEntry(key).term_start;
      expect(rule?.value, key).toEqual({
        month: 1,
        day: null,
        nth_weekday: { n: 1, weekday: 'mon' },
        year_offset: 1,
      });
      expect(rule?.citation, key).toBe('Idaho Const. art. IV, § 1');
    }
    // A governor elected on 3 November 2026 takes office on Monday 4 January 2027; one elected in
    // 2030 on Monday 6 January 2031.
    const governor = mergedEntry('governor').term_start?.value;
    expect(
      governor === undefined
        ? null
        : [termStartDate(governor, 2026), termStartDate(governor, 2030)],
    ).toEqual(['2027-01-04', '2031-01-06']);
  });
});

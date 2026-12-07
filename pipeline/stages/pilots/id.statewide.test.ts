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
import { idHolidays } from '@citizenrun/rules/states/id/holidays';
import { idStatewidePart } from '@citizenrun/rules/states/id/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { buildKnownBodies } from '../s02-known.ts';
import { knownInput } from '../s02-known.fixtures.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { loadReferenceIds } from '../shared/reference.ts';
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
      expect(chamber?.pay).toBeNull();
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
      expect(dates(stateOffice(title).slug), title).toEqual(Y2026);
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

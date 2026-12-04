// California's statewide family (D-950, D-951): its fragment checked alone, the entries it moved from
// the single file compared with that file, and the fragment expanded over the saved state unit and
// stage 2's office refs with the registered module composed with the family's part. Every expected
// value below is written by hand from the fragment, the saved units and the cited sections, never
// computed by the code under test. The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { caRules } from '@citizenrun/rules/states/ca';
import { caBaseRules } from '@citizenrun/rules/states/ca/base';
import { caStatewidePart } from '@citizenrun/rules/states/ca/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import { asWritten, fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const SINGLE_FILE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'ca',
  'single-file',
  'zz-ca.yaml',
);
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ca', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ca', 'statewide');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');
const STATE = 'state:CA';

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (its party
 * committee), answered with no contest and no track: no assertion reads them.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['ca_state_primary'],
  trackSets: ['ca_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const holidays = (year: number) => caRules.holidays(year);
const rules: StateRules = composeStateRules({
  state: 'CA',
  holidays,
  parts: [caStatewidePart, stubSections],
  base: caBaseRules,
});

/** The keys this fragment added to the single file's statewide entries. */
const ADDED = [
  'insurance-commissioner',
  'board-of-equalization',
  'calpers-member-trustees',
  'calpers-state-member-trustee',
  'calpers-school-member-trustee',
  'calpers-public-agency-member-trustee',
  'calpers-retired-member-trustee',
  'calstrs-k12-member-trustees',
  'calstrs-community-college-member-trustee',
];

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'ca-statewide-'));
  const templatePath = join(dir, 'ca.yaml');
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

describe('CA statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'CA' })).toEqual({ ok: true });
  });

  it('the merged fragment validates with the composed module', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'CA',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    expect(fragment.stubbed).not.toContain('statewide');
    expect(fragment.stubbed).not.toContain('legislature');
  });

  it('the moved entries are unchanged', async () => {
    const single = asWritten(
      StateTemplateSchema.parse(parseYaml(await readFile(SINGLE_FILE, 'utf8'), 'ca.yaml')),
    );
    const own = parseYaml(await readFile(FRAGMENT, 'utf8'), 'statewide.yaml') as Record<
      string,
      unknown
    >;
    const statewide = asWritten(StateTemplateSchema.shape.statewide.parse(own['statewide']));
    // Every statewide entry of the single file, in its order, then the added offices.
    expect(statewide.slice(0, single.statewide.length)).toEqual(single.statewide);
    expect(statewide.slice(single.statewide.length).map((entry) => entry.key)).toEqual(ADDED);
    expect(own['legislature']).toEqual(single.legislature);
    expect(own['federal']).toEqual(single.federal);
    expect(own['parties_with_primaries']).toEqual(single.parties_with_primaries);
    expect(own['calendar_pages']).toEqual(single.calendar_pages);
    expect(own['eligibility_common']).toEqual(single.eligibility_common);
  });

  it('each saved unit expands to its offices', () => {
    const titles = new Set([
      'Governor',
      'Lieutenant Governor',
      'Attorney General',
      'Secretary of State',
      'Controller',
      'Treasurer',
      'Insurance Commissioner',
      ...[1, 2, 3, 4].map((n) => `Member, State Board of Equalization, District ${String(n)}`),
      "Public Employees' Retirement System Board of Administration, members elected by all members",
      "Public Employees' Retirement System Board of Administration, member elected by the active state members",
      "Public Employees' Retirement System Board of Administration, member elected by the active school members",
      "Public Employees' Retirement System Board of Administration, member elected by the active public agency members",
      "Public Employees' Retirement System Board of Administration, member elected by the retired members",
      "Teachers' Retirement Board, members elected by the active prekindergarten to grade 12 members",
      "Teachers' Retirement Board, member elected by the active community college members",
    ]);
    const own = officesOf(run, STATE).filter((o) => titles.has(o.title));
    expect(own).toHaveLength(titles.size);
    // The executive offices and the pension seats sit on the state's own district; the Board of
    // Equalization's four districts have no loaded layer, so each is a fallback on the state.
    expect(office('Insurance Commissioner').district_key).toBe('tiger:state:06');
    expect(office('Insurance Commissioner').office_type_id).toBe('insurance-commissioner');
    expect(office('Insurance Commissioner').seats).toBe(1);
    for (const n of [1, 2, 3, 4]) {
      const member = office(`Member, State Board of Equalization, District ${String(n)}`);
      expect([member.office_type_id, member.seats, member.district_key]).toEqual([
        'statewide-executive-other',
        1,
        `parent_fallback:${STATE}:district-${String(n)}`,
      ]);
    }
    const allMembers = office(
      "Public Employees' Retirement System Board of Administration, members elected by all members",
    );
    expect([allMembers.office_type_id, allMembers.seats, allMembers.district_key]).toEqual([
      'pension-board',
      2,
      'tiger:state:06',
    ]);
    expect(
      office(
        "Teachers' Retirement Board, members elected by the active prekindergarten to grade 12 members",
      ).seats,
    ).toBe(2);
  });

  it('elections follow the schedules', () => {
    // The window runs from 2025-10-27 to 2029-11-30. The Insurance Commissioner is elected with the
    // Governor (Ins. Code § 12900(a)); the Board's members at the gubernatorial elections (Cal.
    // Const. art. XIII, § 17): the top-two primary of 2 June 2026 and the general of 3 November.
    expect(dates('Insurance Commissioner')).toEqual(['2026-06-02 primary', '2026-11-03 general']);
    for (const n of [1, 2, 3, 4]) {
      expect(dates(`Member, State Board of Equalization, District ${String(n)}`)).toEqual([
        '2026-06-02 primary',
        '2026-11-03 general',
      ]);
    }
    // The retirement boards conduct their own elections: no state date (D-330).
    expect(
      dates(
        "Public Employees' Retirement System Board of Administration, member elected by the retired members",
      ),
    ).toEqual([]);
  });

  it('the Board of Equalization files on the voter-nominated tracks', () => {
    const member = office('Member, State Board of Equalization, District 3');
    const primary = electionsOf(run, member.slug).find((e) => e.kind === 'primary');
    const tracks = run.deadlines.tracks
      .filter((t) => t.election_key === primary?.source_key)
      .map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time]);
    // The 2026 primary calendar: 2/9/26 to 3/6/26 (E-113 to E-88), 5:00 p.m.; write-ins 4/6/26 to 5/19/26.
    expect(tracks).toEqual([
      ['nonpartisan', '2026-02-09', '2026-03-06', '17:00'],
      ['write_in', '2026-04-06', '2026-05-19', null],
    ]);
  });
});

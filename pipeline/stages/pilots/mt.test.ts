// Montana's merged template (D-950): the seven family fragments read as one template with the
// composed rules module, validated, and expanded over one saved unit of each family (each family's
// captured folder, by path), with `today` fixed. Every expected value is worked by hand from the
// fragments, the cited sections and the captured units.
import { join } from 'node:path';
import { mtRules } from '@citizenrun/rules/states/mt';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TEMPLATE = join(repoRoot(), 'data', 'templates', 'mt');
const FIXTURES = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'mt');
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');

const FOLDERS = {
  statewide: 'statewide',
  counties: 'counties',
  municipal: 'municipal',
  schools: 'schools',
  specialDistricts: join('special-districts', 'units'),
  courts: 'courts',
  party: 'party',
} as const;

const runs = new Map<keyof typeof FOLDERS, PilotRun>();

beforeAll(async () => {
  for (const [name, folder] of Object.entries(FOLDERS) as [keyof typeof FOLDERS, string][]) {
    runs.set(
      name,
      await runPilotExpansion({
        templatePath: TEMPLATE,
        rules: mtRules,
        units: await loadPilotUnits(join(FIXTURES, folder)),
        today: TODAY,
        now: NOW,
      }),
    );
  }
}, 240_000);

function runOf(name: keyof typeof FOLDERS): PilotRun {
  const run = runs.get(name);
  if (run === undefined) {
    throw new Error(`no run for ${name}`);
  }
  return run;
}

/** The unit's offices as [office type, seats, placeholder, title], sorted. */
function offices(name: keyof typeof FOLDERS, key: string) {
  return officesOf(runOf(name), key)
    .map((o) => [o.office_type_id, o.seats, o.placeholder, o.title])
    .sort((a, b) => (String(a[3]) < String(b[3]) ? -1 : String(a[3]) > String(b[3]) ? 1 : 0));
}

function datesOf(name: keyof typeof FOLDERS, key: string, title: string) {
  const run = runOf(name);
  const [office] = officesOf(run, key).filter((o) => o.title === title);
  if (office === undefined) {
    throw new Error(`no office ${title}`);
  }
  return electionsOf(run, office.slug).map((e) => [
    e.election_date,
    e.kind,
    e.party,
    ...tracksOf(run, e.source_key).map((t) => [t.track, t.opens_on, t.closes_on, t.petition_due]),
  ]);
}

/** The statewide entries every capture's state unit holds: executive, commission, schools, court. */
const STATE_OFFICES = [
  ['attorney-general', 1, false, 'Attorney General of Montana'],
  ['state-appellate-judge', 1, false, 'Chief Justice of the Montana Supreme Court'],
  ['statewide-executive-other', 1, false, 'Clerk of the Montana Supreme Court'],
  ['governor', 1, false, 'Governor of Montana'],
  ['statewide-executive-other', 1, false, 'Lieutenant Governor of Montana'],
  ...[1, 2, 3, 4, 5].map((n) => [
    'utility-commission',
    1,
    false,
    `Montana Public Service Commissioner, District ${String(n)}`,
  ]),
  ['secretary-of-state', 1, false, 'Montana Secretary of State'],
  ['statewide-executive-other', 1, false, 'Montana State Auditor'],
  ...[1, 2, 3, 4, 5, 6].map((n) => [
    'state-appellate-judge',
    1,
    false,
    `Montana Supreme Court Justice No. ${String(n)}`,
  ]),
  ['state-education-board', 1, false, 'Superintendent of Public Instruction'],
];

describe('MT merged template', () => {
  it('the template validates with the composed module', async () => {
    const text = await readTemplateFile(TEMPLATE);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'MT',
      officeTypeIds,
      powerIds,
      rules: mtRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('the merged template expands each family unit', () => {
    // Statewide: the state's own offices, no district judge (no county union captured).
    expect(offices('statewide', 'state:MT')).toEqual(STATE_OFFICES);
    // Counties: Yellowstone's officers with its auditor, the schools family's superintendent and
    // the courts family's justice of the peace placeholder; Butte-Silver Bow its chief executive
    // and twelve commissioners, and no city default.
    expect(offices('counties', 'census:169433').map((o) => o[3])).toEqual([
      'Yellowstone County Assessor',
      'Yellowstone County Auditor',
      'Yellowstone County Board of County Commissioners',
      'Yellowstone County Clerk and Recorder',
      'Yellowstone County Clerk of the District Court',
      'Yellowstone County Coroner',
      'Yellowstone County County Attorney',
      'Yellowstone County Justice of the Peace',
      'Yellowstone County Public Administrator',
      'Yellowstone County Sheriff',
      'Yellowstone County Superintendent of Schools',
      'Yellowstone County Surveyor',
      'Yellowstone County Treasurer',
    ]);
    expect(offices('counties', 'census:108124').map((o) => o[0])).toEqual([
      'county-executive',
      ...Array.from({ length: 12 }, () => 'county-commission'),
    ]);
    // Municipal: the mayor and the council placeholder.
    expect(offices('municipal', 'census:190755')).toEqual([
      ['city-council', 1, true, 'Kalispell city Council'],
      ['mayor', 1, false, 'Kalispell city Mayor'],
    ]);
    // Schools: the district placeholder board, the college's seven trustees.
    expect(offices('schools', 'census:139009')).toEqual([
      ['school-board', 1, true, 'Kalispell Public Schools Board of Trustees'],
    ]);
    expect(offices('schools', 'census:139011')).toEqual([
      ['community-college-board', 7, false, 'Flathead Valley Cmnty College Board of Trustees'],
    ]);
    // Special districts: a rural fire district's five trustees; irrigation, none.
    expect(offices('specialDistricts', 'census:219163')).toEqual([
      ['fire-district-board', 5, false, 'Amsterdam Rural Fire District Board of Trustees'],
    ]);
    expect(offices('specialDistricts', 'census:151084')).toEqual([]);
  });

  it('district judges sit on their county unions', () => {
    // The 13th district (Yellowstone) has ten departments and the 5th one (3-5-102), narrowed to
    // the captured counties: one trial-judge office each in state:MT on its union, none on a
    // county unit, which holds only its justice of the peace placeholder.
    const run = runOf('courts');
    const judges = officesOf(run, 'state:MT').filter((o) => o.office_type_id === 'trial-judge');
    expect(
      [...new Set(judges.map((o) => o.district_key))]
        .sort()
        .map((key) => [key, judges.filter((o) => o.district_key === key).length]),
    ).toEqual([
      ['county_union:MT:court-district-13', 10],
      ['county_union:MT:court-district-5', 1],
    ]);
    for (const county of ['census:169404', 'census:169433']) {
      expect(
        officesOf(run, county)
          .filter((o) => o.office_type_id === 'trial-judge')
          .map((o) => [o.placeholder, o.title.endsWith('Justice of the Peace')]),
      ).toEqual([[true, true]]);
    }
  });

  it("precinct committees per county and party with the skip rule in seats_rule's quote", async () => {
    const run = runOf('party');
    for (const key of [
      'party:MT:30029:democratic',
      'party:MT:30029:republican',
      'party:MT:30053:democratic',
      'party:MT:30053:republican',
    ]) {
      expect(
        officesOf(run, key).map((o) => [o.office_type_id, o.seats, o.party_selection]),
      ).toEqual([
        ['party-precinct-committee', 1, 'primary_ballot'],
        ['party-precinct-committee', 1, 'primary_ballot'],
      ]);
    }
    const text = await readTemplateFile(TEMPLATE);
    expect(text).toContain('the election administrator may give notice that a party');
  });

  it('elections follow the schedules', () => {
    // The window runs from 2025-11-02 to 2029-12-06.
    expect(datesOf('statewide', 'state:MT', 'Governor of Montana')).toEqual([
      ...['democratic', 'libertarian', 'republican'].map((party) => [
        '2028-06-06',
        'primary',
        party,
        ['party_primary', '2028-02-22', '2028-03-08', null],
        ['write_in', null, '2028-03-08', null],
      ]),
      [
        '2028-11-07',
        'general',
        null,
        ['independent', null, '2028-06-05', '2028-05-30'],
        ['write_in', null, '2028-08-09', null],
      ],
    ]);
    // The council of an odd-year municipal election; the May school election each year.
    expect(
      datesOf('municipal', 'census:190755', 'Kalispell city Council').map((e) => [e[0], e[1]]),
    ).toEqual([
      ['2025-11-04', 'general'],
      ['2027-09-14', 'primary'],
      ['2027-11-02', 'general'],
      ['2029-09-11', 'primary'],
      ['2029-11-06', 'general'],
    ]);
    expect(
      datesOf('schools', 'census:139009', 'Kalispell Public Schools Board of Trustees').map(
        (e) => e[0],
      ),
    ).toEqual(['2026-05-05', '2027-05-04', '2028-05-02', '2029-05-08']);
    // The precinct committees at each even-year primary of their party.
    expect(
      datesOf(
        'party',
        'party:MT:30029:republican',
        'Flathead County Republican Party Precinct Committee Representative (Male)',
      ).map((e) => [e[0], e[1], e[2]]),
    ).toEqual([
      ['2026-06-02', 'primary', 'republican'],
      ['2028-06-06', 'primary', 'republican'],
    ]);
  });
});

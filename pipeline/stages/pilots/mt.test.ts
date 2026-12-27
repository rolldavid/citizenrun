// Montana's merged template (D-950): the seven family fragments read as one template with the
// composed rules module, validated, and expanded over one saved unit of each family (each family's
// captured folder, by path), with `today` fixed. Every expected value is worked by hand from the
// fragments, the cited sections and the captured units.
import { join } from 'node:path';
import { mtRules } from '@citizenrun/rules/states/mt';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import { termStartDate } from '../../templates/term-start.ts';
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
      'Yellowstone County Justice of the Peace, Department 1',
      'Yellowstone County Justice of the Peace, Department 2',
      'Yellowstone County Public Administrator',
      'Yellowstone County Sheriff',
      'Yellowstone County Superintendent of Schools',
      'Yellowstone County Surveyor',
      'Yellowstone County Treasurer',
    ]);
    expect(offices('counties', 'census:108124').map((o) => o[0])).toEqual([
      'county-executive',
      ...Array.from({ length: 12 }, () => 'county-commission'),
      'trial-judge',
    ]);
    // Municipal: the mayor and the council placeholder.
    expect(offices('municipal', 'census:190755')).toEqual([
      ['city-council', 1, true, 'Kalispell city Council'],
      ['mayor', 1, false, 'Kalispell city Mayor'],
    ]);
    // Schools: the district placeholder board, the college's seven trustees.
    expect(offices('schools', 'census:139009')).toEqual([
      ['school-board', 1, false, 'Kalispell Public Schools Board of Trustees'],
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
    expect(
      officesOf(run, 'census:169404')
        .filter((o) => o.office_type_id === 'trial-judge')
        .map((o) => [o.placeholder, o.title]),
    ).toEqual([[false, 'Beaverhead County Justice of the Peace']]);
    expect(
      officesOf(run, 'census:169433')
        .filter((o) => o.office_type_id === 'trial-judge')
        .map((o) => [o.placeholder, o.title])
        .sort((a, b) => (String(a[1]) < String(b[1]) ? -1 : 1)),
    ).toEqual([
      [false, 'Yellowstone County Justice of the Peace, Department 1'],
      [false, 'Yellowstone County Justice of the Peace, Department 2'],
    ]);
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

// The statute pass on the merged template (D-942, D-950): one value each family wrote into its
// fragment, read on the merged expansion of the runs above. Every family changed its fragment.
describe('Montana statute pass, merged', () => {
  const MCA = 'https://mca.legmt.gov/bills/mca/';

  /** The office's power rows as [power, relevance, source_url, quote], by power id. */
  function powerRows(name: keyof typeof FOLDERS, key: string, title: string) {
    const run = runOf(name);
    const [office, ...more] = officesOf(run, key).filter((o) => o.title === title);
    expect(more).toEqual([]);
    if (office === undefined) {
      throw new Error(`no office ${title}`);
    }
    return run.expand.officePowers
      .filter((p) => p.office_key === office.slug)
      .map((p) => [p.power_id, p.relevance, p.source_url, p.quote])
      .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
  }

  it('statewide: a public service commissioner fixes rates and approves supply resources', () => {
    // MCA 69-3-330(1) and 69-8-421(6)(a): the commission decides both, so relevance 3.
    expect(
      powerRows('statewide', 'state:MT', 'Montana Public Service Commissioner, District 1'),
    ).toEqual([
      [
        'utility-rates',
        3,
        `${MCA}title_0690/chapter_0030/part_0030/section_0300/0690-0030-0030-0300.html`,
        'If, upon a hearing and due investigation, the rates, tolls, charges, schedules, or joint rates are found to be unjust, unreasonable, or unjustly discriminatory or to be preferential or otherwise in violation of the provisions of this chapter, the commission may fix and order substituted the rates, tolls, charges, or schedules as are just and reasonable.',
      ],
      [
        'utility-resource-plans',
        3,
        `${MCA}title_0690/chapter_0080/part_0040/section_0210/0690-0080-0040-0210.html`,
        'The commission may approve or deny, in whole or in part, an application for approval of an electricity supply resource.',
      ],
    ]);
  });

  it("counties: Yellowstone County's sheriff keeps the peace and arrests", () => {
    expect(powerRows('counties', 'census:169433', 'Yellowstone County Sheriff')).toEqual([
      [
        'jail-and-patrol',
        3,
        `${MCA}title_0070/chapter_0320/part_0210/section_0210/0070-0320-0210-0210.html`,
        'The sheriff shall: (1) preserve the peace; (2) arrest and take before the nearest magistrate for examination all persons who attempt to commit or have committed a public offense;',
      ],
    ]);
  });

  it("municipal: Kalispell's mayor shares zoning and police, and takes office on the first Monday of January", () => {
    expect(
      powerRows('municipal', 'census:190755', 'Kalispell city Mayor').map((row) => row.slice(0, 3)),
    ).toEqual([
      [
        'police-jail-budget',
        2,
        `${MCA}title_0070/chapter_0320/part_0410/section_0030/0070-0320-0410-0030.html`,
      ],
      [
        'zoning-land-use',
        2,
        `${MCA}title_0070/chapter_0050/part_0420/section_0060/0070-0050-0420-0060.html`,
      ],
    ]);
    // MCA 7-4-4107(1): a mayor elected in November 2027 takes office on Monday 3 January 2028.
    const mayor = runOf('municipal')
      .template.template.government_types.find((type) => type.key === 'municipality')
      ?.offices.find((o) => o.key === 'mayor');
    expect(mayor?.term_start?.citation).toBe('MCA 7-4-4107(1)');
    expect(mayor?.term_start && termStartDate(mayor.term_start.value, 2027)).toBe('2028-01-03');
  });

  it("schools: Flathead Valley's college trustees govern under the regents and hire", () => {
    expect(
      powerRows('schools', 'census:139011', 'Flathead Valley Cmnty College Board of Trustees').map(
        (row) => row.slice(0, 3),
      ),
    ).toEqual([
      [
        'public-employee-bargaining',
        2,
        `${MCA}title_0200/chapter_0150/part_0020/section_0250/0200-0150-0020-0250.html`,
      ],
      [
        'school-governance',
        2,
        `${MCA}title_0200/chapter_0150/part_0020/section_0250/0200-0150-0020-0250.html`,
      ],
    ]);
  });

  it("special districts: Amsterdam's fire trustees request the district's levies", () => {
    expect(
      powerRows(
        'specialDistricts',
        'census:219163',
        'Amsterdam Rural Fire District Board of Trustees',
      ),
    ).toEqual([
      [
        'property-tax-levy',
        2,
        `${MCA}title_0070/chapter_0330/part_0210/section_0050/0070-0330-0210-0050.html`,
        'shall prepare annual budgets and request special levies for the budgets.',
      ],
    ]);
  });

  it('courts: a district judge tries felonies and evictions, and no seat gets a retention contest', () => {
    expect(
      powerRows(
        'courts',
        'state:MT',
        'Montana District Court Judge, 13th Judicial District, Department 4',
      ).map((row) => row.slice(0, 3)),
    ).toEqual([
      [
        'bail-and-sentencing',
        3,
        `${MCA}title_0030/chapter_0050/part_0030/section_0020/0030-0050-0030-0020.html`,
      ],
      [
        'housing-court',
        2,
        `${MCA}title_0700/chapter_0270/part_0010/section_0010/0700-0270-0010-0010.html`,
      ],
    ]);
    // Mont. Const. art. VII, sec. 8(3) and MCA 13-14-212: the question depends on the filings.
    expect(runOf('courts').expand.elections.filter((e) => e.kind === 'retention')).toEqual([]);
  });

  it('party: a precinct committee representative is of one sex and one party, with no term start', () => {
    const run = runOf('party');
    for (const entry of run.template.template.party_committee.offices) {
      expect(entry.term_start, entry.key).toBeNull();
    }
    const [office] = officesOf(run, 'party:MT:30029:republican').filter(
      (o) =>
        o.title === 'Flathead County Republican Party Precinct Committee Representative (Male)',
    );
    expect((office?.eligibility ?? []).map((e) => [e.kind, e.value])).toEqual([
      ['residency', 'resident of the precinct'],
      ['registered_voter', 'registered voter of the precinct'],
      [
        'other',
        'male, as defined in MCA 1-1-209: each party has one committee representative of each sex per precinct',
      ],
      [
        'other',
        'not a committee representative of another political party in the same 2-year term',
      ],
    ]);
  });
});

// Louisiana's template expanded in process over East Baton Rouge and West Baton Rouge parishes
// (PIPE-state-pilots, PIPE-state-unit item 1). Expected values are written by hand from the
// template, the capture's listing rows and the published fixtures.
import { join } from 'node:path';
import { laRules } from '@citizenrun/rules/states/la';
import type { BElection, BOffice } from '@citizenrun/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { readYamlFile } from '../../lib/yaml.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { ChamberEntry, OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { buildKnownBodies } from '../s02-known.ts';
import { district, knownInput } from '../s02-known.fixtures.ts';
import { toRulesOfficeRef } from '../shared/office-ref.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import {
  electionsOf,
  loadPilotUnits,
  officesOf,
  placeholderCount,
  runPilotExpansion,
} from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const TEMPLATE = join(repoRoot(), 'data', 'templates', 'la.yaml');
const CAPTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'la');
const WEST_BATON_ROUGE_PARISH = 'census:166023';
// The listing has no county unit for East Baton Rouge Parish: its consolidated government is the
// municipal unit "City-Parish of Baton Rouge-East Baton Rouge", named Baton Rouge city.
const BATON_ROUGE_CITY_PARISH = 'census:166054';
const EBR_UNION = 'county_union:LA:east-baton-rouge-parish';

let units: PilotUnits;
let run: PilotRun;
let template: StateTemplate;

beforeAll(async () => {
  template = await readYamlFile(TEMPLATE, StateTemplateSchema);
  units = await loadPilotUnits(CAPTURE);
  run = await runPilotExpansion({
    templatePath: TEMPLATE,
    rules: laRules,
    units,
    today: '2026-11-16',
    now: new Date('2026-11-16T12:00:00.000Z'),
  });
}, 30_000);

function brief(offices: readonly BOffice[]) {
  return offices.map((office) => ({
    title: office.title,
    type: office.office_type_id,
    district: office.district_key,
    placeholder: office.placeholder,
  }));
}

function byTitle(jurisdictionKey: string, title: string): BOffice {
  const office = officesOf(run, jurisdictionKey).find((o) => o.title === title);
  if (office === undefined) {
    throw new Error(`no office titled ${title}`);
  }
  return office;
}

function dates(elections: readonly BElection[]) {
  return elections.map((e) => ({
    date: e.election_date,
    kind: e.kind,
    party: e.party,
    turnout: e.turnout_class,
  }));
}

describe('Louisiana pilot expansion', () => {
  it('the template validates with the state module', async () => {
    const text = await readTemplateFile(TEMPLATE);
    const ids = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'LA',
      ...ids,
      rules: laRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
  });

  it('both parishes get their constitutional officers and justice/constable wards', () => {
    const wbrOffices = brief(officesOf(run, WEST_BATON_ROUGE_PARISH));
    expect(
      wbrOffices.filter(
        (o) => !o.title.includes('Justice of the Peace') && !o.title.includes('Constable'),
      ),
    ).toEqual([
      {
        title: 'West Baton Rouge Parish Assessor',
        type: 'county-assessor',
        district: 'tiger:county:22121',
        placeholder: false,
      },
      {
        title: 'West Baton Rouge Parish Clerk of Court',
        type: 'county-clerk',
        district: 'tiger:county:22121',
        placeholder: false,
      },
      {
        title: 'West Baton Rouge Parish Coroner',
        type: 'county-row-other',
        district: 'tiger:county:22121',
        placeholder: false,
      },
      {
        title: 'West Baton Rouge Parish Governing Authority',
        type: 'county-commission',
        district: 'tiger:county:22121',
        placeholder: false,
      },
      {
        title: 'West Baton Rouge Parish President',
        type: 'county-executive',
        district: 'tiger:county:22121',
        placeholder: false,
      },
      {
        title: 'West Baton Rouge Parish Sheriff',
        type: 'sheriff',
        district: 'tiger:county:22121',
        placeholder: false,
      },
    ]);
    expect(wbrOffices.filter((o) => o.type === 'justice-of-the-peace').map((o) => o.title)).toEqual(
      [
        'West Baton Rouge Parish Justice of the Peace, Ward 1',
        'West Baton Rouge Parish Justice of the Peace, Ward 2',
        'West Baton Rouge Parish Justice of the Peace, Ward 4',
        'West Baton Rouge Parish Justice of the Peace, Ward 5',
        'West Baton Rouge Parish Justice of the Peace, Ward 6',
        'West Baton Rouge Parish Justice of the Peace, Ward 7',
      ],
    );
    expect(wbrOffices.filter((o) => o.title.includes('Constable')).map((o) => o.title)).toEqual([
      'West Baton Rouge Parish Constable, Ward 1',
      'West Baton Rouge Parish Constable, Ward 2',
      'West Baton Rouge Parish Constable, Ward 4',
      'West Baton Rouge Parish Constable, Ward 5',
      'West Baton Rouge Parish Constable, Ward 7',
    ]);
    const ebr = brief(officesOf(run, BATON_ROUGE_CITY_PARISH)).filter(
      (office) => office.district === EBR_UNION,
    );
    expect(ebr).toEqual([
      {
        title: 'East Baton Rouge Parish Assessor',
        type: 'county-assessor',
        district: EBR_UNION,
        placeholder: false,
      },
      {
        title: 'East Baton Rouge Parish Clerk of Court',
        type: 'county-clerk',
        district: EBR_UNION,
        placeholder: false,
      },
      {
        title: 'East Baton Rouge Parish Coroner',
        type: 'county-row-other',
        district: EBR_UNION,
        placeholder: false,
      },
      {
        title: 'East Baton Rouge Parish Sheriff',
        type: 'sheriff',
        district: EBR_UNION,
        placeholder: false,
      },
      {
        title: 'Mayor-President of the City of Baton Rouge and Parish of East Baton Rouge',
        type: 'mayor',
        district: EBR_UNION,
        placeholder: false,
      },
    ]);
    const ebrJps = officesOf(run, BATON_ROUGE_CITY_PARISH).filter(
      (o) => o.office_type_id === 'justice-of-the-peace',
    );
    expect(ebrJps.map((o) => o.title)).toEqual([
      'East Baton Rouge Parish Justice of the Peace, Ward 2, District 1',
      'East Baton Rouge Parish Justice of the Peace, Ward 2, District 2',
      'East Baton Rouge Parish Justice of the Peace, Ward 2, District 3',
      'East Baton Rouge Parish Justice of the Peace, Ward 3, District 1',
      'East Baton Rouge Parish Justice of the Peace, Ward 3, District 2',
      'East Baton Rouge Parish Justice of the Peace, Ward 3, District 3',
    ]);
    const union = run.expand.districts.find((district) => district.source_key === EBR_UNION);
    expect(union?.jurisdiction_key).toBe('state:LA');
  });

  it('the Metropolitan Council has twelve district seats over the parish', () => {
    const council = officesOf(run, BATON_ROUGE_CITY_PARISH).filter(
      (office) => office.office_type_id === 'city-council',
    );
    expect(council.map((office) => office.title).sort()).toEqual(
      Array.from(
        { length: 12 },
        (_, i) =>
          `Metropolitan Council of the Parish of East Baton Rouge and the City of Baton Rouge, District ${String(i + 1)}`,
      ).sort(),
    );
    expect(new Set(council.map((office) => office.district_key))).toEqual(
      new Set(
        Array.from(
          { length: 12 },
          (_, i) => `parent_fallback:${BATON_ROUGE_CITY_PARISH}:district-${String(i + 1)}`,
        ),
      ),
    );
    for (const office of council) {
      expect(office.pay_amount_cents).toBe(100000);
      expect(office.pay_period).toBe('month');
    }
  });

  it('the 2027 elections are a primary that elects outright and a general', () => {
    for (const [key, title] of [
      [WEST_BATON_ROUGE_PARISH, 'West Baton Rouge Parish Sheriff'],
      [BATON_ROUGE_CITY_PARISH, 'East Baton Rouge Parish Sheriff'],
    ] as const) {
      const sheriff = byTitle(key, title);
      expect(dates(electionsOf(run, sheriff.source_key))).toEqual([
        { date: '2027-10-09', kind: 'primary', party: null, turnout: 'odd_year_statewide' },
        { date: '2027-11-20', kind: 'general', party: null, turnout: 'standalone_local' },
      ]);
      const ref = run.expand.officeRefs.find((row) => row.slug === sheriff.slug);
      if (ref === undefined) {
        throw new Error('no office ref for the sheriff');
      }
      const contests = laRules.contests({ office: toRulesOfficeRef(ref, 'LA'), year: 2027 });
      expect(contests.map((c) => [c.date, c.kind, c.party, c.electsOutright])).toEqual([
        ['2027-10-09', 'primary', null, true],
        ['2027-11-20', 'general', null, false],
      ]);
    }
  });

  it('the Public Service Commission is elected by district', () => {
    const psc = officesOf(run, 'state:LA').filter(
      (office) => office.office_type_id === 'utility-commission',
    );
    expect(brief(psc)).toEqual(
      [1, 2, 3, 4, 5].map((n) => ({
        title: `Public Service Commission, District ${String(n)}`,
        type: 'utility-commission',
        district: `parent_fallback:state:LA:district-${String(n)}`,
        placeholder: false,
      })),
    );
    const made = new Set(run.expand.districts.map((district) => district.source_key));
    for (const office of psc) {
      expect(made.has(office.district_key)).toBe(true);
    }
  });

  it('every active unit of an elected type is an office holder or a placeholder', () => {
    // No listing row of the two parishes is inactive. Appointed crime prevention districts and the
    // East Baton Rouge Recreation and Park Commission get no office; every other unit has an office
    // or one placeholder.
    expect(units.listing.filter((row) => !row.active)).toEqual([]);
    const appointedSpecialDistricts = new Set([
      'census:214816',
      'census:251365',
      'census:251366',
      'census:251367',
      'census:251368',
      'census:251369',
      'census:251370',
      'census:251372',
      'census:251408',
      'census:251505',
      'census:251511',
      'census:252829',
    ]);
    for (const jurisdiction of units.jurisdictions) {
      if (!jurisdiction.source_key.startsWith('census:')) {
        continue;
      }
      const offices = officesOf(run, jurisdiction.source_key);
      if (appointedSpecialDistricts.has(jurisdiction.source_key)) {
        expect(offices, jurisdiction.name).toEqual([]);
        continue;
      }
      expect(offices.length, jurisdiction.name).toBeGreaterThan(0);
      if (jurisdiction.kind === 'school_district') {
        expect(offices, jurisdiction.name).toHaveLength(1);
        expect(offices[0]?.placeholder, jurisdiction.name).toBe(false);
        expect(offices[0]?.seat_count_known, jurisdiction.name).toBe(false);
      } else if (jurisdiction.kind === 'special_district') {
        expect(offices, jurisdiction.name).toHaveLength(1);
        expect(offices[0]?.placeholder, jurisdiction.name).toBe(true);
      } else if (
        jurisdiction.kind === 'city' &&
        jurisdiction.source_key !== BATON_ROUGE_CITY_PARISH
      ) {
        const expected: [string, boolean][] = [
          ['city-council', true],
          ['city-officer', false],
          ['mayor', true],
        ];
        if (['Baker city', 'Port Allen city', 'Zachary city'].includes(jurisdiction.name)) {
          expected.push(['trial-judge', false]);
        }
        if (jurisdiction.name === 'Port Allen city') {
          expected.push(['city-officer', false]);
        }
        expect(
          offices.map((office) => [office.office_type_id, office.placeholder]).sort(),
          jurisdiction.name,
        ).toEqual(expected.sort());
      }
    }
    // Special districts (5): the remaining unclassified districts (11 crime prevention / security
    // districts and the recreation and park commission are now classified as appointed).
    expect(placeholderCount(run, 'special_district')).toBe(5);
    // School districts (5) and parish governing authority (1) now expand as unsized statutory
    // boards (`seat_count_known: false`) carrying their 4-year terms and election cycles.
    expect(placeholderCount(run, 'school_district')).toBe(0);
    // Municipalities (7): Baker, Central, St. George and Zachary cities, Port Allen city, Addis and
    // Brusly towns each get a mayor placeholder and a governing-authority placeholder.
    expect(placeholderCount(run, 'city')).toBe(14);
    expect(placeholderCount(run, 'county')).toBe(0);
    // Plus 4 state party placeholder offices (2 parties × chair + member).
    expect(placeholderCount(run)).toBe(23);
  });

  it('the published 2026 qualifying dates', () => {
    // No source in the module gives the years of the Metropolitan Council District 1 or Public
    // Service Commission District 1 (D-923), so the stage gives them no 2026 contest; the module
    // still answers the published qualifying of a 2026 contest for the same offices.
    const refOf = (office: BOffice) => {
      const ref = run.expand.officeRefs.find((row) => row.slug === office.slug);
      if (ref === undefined) {
        throw new Error(`no office ref for ${office.title}`);
      }
      return toRulesOfficeRef(ref, 'LA');
    };
    // packages/rules/src/__fixtures__/la/2026-general-parish-qualifying.fixtures.ts: the 2026 fall
    // qualifying period, 5 to 7 August 2026, closing at 4:30 p.m.
    const council = byTitle(
      BATON_ROUGE_CITY_PARISH,
      'Metropolitan Council of the Parish of East Baton Rouge and the City of Baton Rouge, District 1',
    );
    expect(electionsOf(run, council.source_key)).toEqual([]);
    expect(
      laRules
        .filingTracks({
          office: refOf(council),
          contest: { date: '2026-11-03', kind: 'primary', party: null },
        })
        .map((t) => [t.track, t.opensOn?.value, t.closesOn.value, t.closesTime?.value]),
    ).toEqual([['nonpartisan', '2026-08-05', '2026-08-07', '16:30']]);
    // packages/rules/src/__fixtures__/la/2026-spring.fixtures.ts: party primary qualifying for the
    // 16 May 2026 primaries opened on 11 February 2026.
    const psc = byTitle('state:LA', 'Public Service Commission, District 1');
    expect(electionsOf(run, psc.source_key)).toEqual([]);
    for (const party of ['democratic', 'republican']) {
      expect(
        laRules
          .filingTracks({
            office: refOf(psc),
            contest: { date: '2026-05-16', kind: 'primary', party },
          })
          .map((t) => [t.track, t.opensOn?.value]),
      ).toEqual([['party_primary', '2026-02-11']]);
    }
  });

  it('offices whose election years no source gives have no contest and are counted (D-923)', () => {
    // Written by hand from the template: parish governing bodies outside Plaquemines Parish now
    // follow the gubernatorial cycle (9 October 2027), and municipalities with register-verified
    // future term ends (Addis, Baker, Brusly, and Port Allen mayor and their La. R.S. 33:381(B)
    // elected chiefs of police) carry their verified cycles; offices with expired 2026 terms
    // (Central, Zachary), mixed council ends (Port Allen council), or unanchored schedules remain
    // unknown.
    const unknown: Record<string, number> = {
      'ebr-mayor-president': 1,
      'ebr-metropolitan-council': 12,
      'municipal-mayor': 2,
      'municipal-governing-body': 3,
      'municipal-chief-of-police': 1,
      'public-service-commission': 5,
      'supreme-court': 7,
      'district-court-18': 1,
      'district-court-19-division-b': 1,
      'district-attorney-18': 1,
      'district-attorney-19': 1,
      'east-baton-rouge-family-court-judge': 4,
      'east-baton-rouge-juvenile-court-judge': 2,
      'baton-rouge-city-judge': 5,
      'baton-rouge-city-constable': 1,
      'baker-city-judge': 1,
      'port-allen-city-judge': 1,
      'zachary-city-judge': 1,
    };
    const byKey: Record<string, number> = {};
    for (const ref of run.expand.officeRefs) {
      const office = run.expand.offices.find((o) => o.slug === ref.slug);
      const key = ref.template_key ?? '';
      if (key in unknown && electionsOf(run, ref.slug).length === 0) {
        byKey[key] = (byKey[key] ?? 0) + 1;
        expect(office?.seats_up_next, office?.title).toBeNull();
      }
    }
    expect(byKey).toEqual(unknown);
    expect(run.expand.counts['election_years_unknown']).toBe(50);
    // West Baton Rouge Parish governing body and Parish President vote on 9 October 2027 (general 20 November) with 4-year terms.
    const wbrBoard = byTitle(
      WEST_BATON_ROUGE_PARISH,
      'West Baton Rouge Parish Governing Authority',
    );
    expect(wbrBoard.term_years).toBe(4);
    expect(electionsOf(run, wbrBoard.source_key).map((e) => [e.election_date, e.kind])).toEqual([
      ['2027-10-09', 'primary'],
      ['2027-11-20', 'general'],
    ]);
    const wbrPresident = byTitle(WEST_BATON_ROUGE_PARISH, 'West Baton Rouge Parish President');
    expect(wbrPresident.term_years).toBe(4);
    expect(electionsOf(run, wbrPresident.source_key).map((e) => [e.election_date, e.kind])).toEqual(
      [
        ['2027-10-09', 'primary'],
        ['2027-11-20', 'general'],
      ],
    );
    // Justices of the peace, constables, and statutory city marshals carry 6-year terms from Jan 1 on the 2026/2032 cycle.
    const wbrJp = byTitle(
      WEST_BATON_ROUGE_PARISH,
      'West Baton Rouge Parish Justice of the Peace, Ward 1',
    );
    expect(wbrJp.term_years).toBe(6);
    expect(electionsOf(run, wbrJp.source_key).map((e) => [e.election_date, e.kind])).toEqual([
      ['2026-11-03', 'primary'],
      ['2026-12-12', 'general'],
    ]);
    const portAllen = units.jurisdictions.find((j) => j.name === 'Port Allen city');
    expect(portAllen).toBeDefined();
    const portAllenMarshal = byTitle(portAllen?.source_key ?? '', 'Port Allen City Marshal');
    expect(portAllenMarshal.term_years).toBe(6);
    expect(
      electionsOf(run, portAllenMarshal.source_key).map((e) => [e.election_date, e.kind]),
    ).toEqual([
      ['2026-11-03', 'primary'],
      ['2026-12-12', 'general'],
    ]);
    // School boards carry 4-year terms starting Jan 1 on the 2026/2030 congressional cycle.
    const schoolOffices = run.expand.offices.filter((o) => o.office_type_id === 'school-board');
    expect(schoolOffices.length).toBeGreaterThanOrEqual(5);
    for (const board of schoolOffices) {
      expect(board.term_years).toBe(4);
      expect(electionsOf(run, board.source_key).map((e) => [e.election_date, e.kind])).toEqual([
        ['2026-11-03', 'primary'],
        ['2026-12-12', 'general'],
      ]);
    }
    // Register-verified municipalities get their verified dates (Baker spring 2028, Addis fall 2028).
    const bakerMayor = byTitle('census:166053', 'Baker city Mayor');
    expect(electionsOf(run, bakerMayor.source_key).map((e) => [e.election_date, e.kind])).toEqual([
      ['2028-03-25', 'primary'],
      ['2028-05-06', 'general'],
    ]);
    const addisMayor = byTitle('census:201860', 'Addis town Mayor');
    expect(electionsOf(run, addisMayor.source_key).map((e) => [e.election_date, e.kind])).toEqual([
      ['2028-11-07', 'primary'],
      ['2028-12-16', 'general'],
    ]);
    // The four-year parish and statewide offices of the gubernatorial cycle keep 2027 only.
    for (const office of officesOf(run, 'state:LA').filter(
      (o) => o.office_type_id === 'governor' || o.office_type_id === 'state-education-board',
    )) {
      expect(
        [...new Set(electionsOf(run, office.slug).map((e) => e.election_date.slice(0, 4)))],
        office.title,
      ).toEqual(['2027']);
    }
  });

  it('parish executive committee members stand on the presidential preference primary', () => {
    for (const parish of ['22033', '22121']) {
      for (const party of ['democratic', 'republican'] as const) {
        const offices = officesOf(run, `party:LA:${parish}:${party}`);
        expect(offices.map((office) => [office.office_type_id, office.seats])).toEqual([
          ['party-committee', 5],
        ]);
        const office = offices[0];
        if (office === undefined) {
          throw new Error('no committee office');
        }
        expect(
          dates(electionsOf(run, office.source_key)).map((e) => [e.date, e.kind, e.party]),
        ).toEqual([['2028-03-25', 'primary', party]]);
      }
    }
  });

  it('the rules are plausible', () => {
    const plausible = run.deadlines.checks.find((check) => check.name === 'rules_plausible');
    expect(plausible?.passed).toBe(true);
    const deadlines = run.deadlines.checks.find((check) => check.name === 'deadlines');
    expect(deadlines?.detail).toMatch(/\bref_missing=0\b/);
  });

  it('statute pay where the record has it', async () => {
    // Written by hand from the record of the pay sources read for this template.
    const salaries = 'https://legis.la.gov/legis/LawPrint.aspx?d=92688'; // R.S. 36:10
    const pscSalary = 'https://legis.la.gov/legis/LawPrint.aspx?d=99808'; // R.S. 45:1162
    const besePerDiem = 'https://legis.la.gov/legis/LawPrint.aspx?d=81127'; // R.S. 17:5
    const judicialPayAct = 'https://legis.la.gov/legis/ViewDocument.aspx?d=1481530'; // 2026 La. Acts No. 910
    const members = 'https://legis.la.gov/legis/LawPrint.aspx?d=84089'; // R.S. 24:31.1
    const supremeCitation =
      '2026 La. Acts No. 910 (HB 983) and R.S. 13:102 (FY 2026-27 Associate Justice rate $197,060; Chief Justice receives up to 5% differential)';
    const districtCitation =
      '2026 La. Acts No. 910 (HB 983) and R.S. 13:691 (FY 2026-27 uniform state district judge salary $177,064)';
    const beseCitation =
      'R.S. 17:5 and R.S. 24:31(A) (FY 2026 federal GSA per diem rate for Baton Rouge, $178 per day)';
    const statewide: Readonly<
      Record<
        string,
        readonly [
          kind: 'salary' | 'per_meeting',
          amount: number,
          period: 'year' | 'meeting',
          annual: number | null,
          citation: string,
          sourceUrl: string,
        ]
      >
    > = {
      Governor: ['salary', 13_000_000, 'year', 13_000_000, 'R.S. 36:10(A)', salaries],
      'Lieutenant Governor': ['salary', 11_500_000, 'year', 11_500_000, 'R.S. 36:10(B)', salaries],
      'Secretary of State': ['salary', 11_500_000, 'year', 11_500_000, 'R.S. 36:10(B)', salaries],
      'Attorney General': ['salary', 11_500_000, 'year', 11_500_000, 'R.S. 36:10(B)', salaries],
      'State Treasurer': ['salary', 11_500_000, 'year', 11_500_000, 'R.S. 36:10(B)', salaries],
      'Commissioner of Insurance': [
        'salary',
        11_500_000,
        'year',
        11_500_000,
        'R.S. 36:10(B)',
        salaries,
      ],
      'Public Service Commission, District 1': [
        'salary',
        4_500_000,
        'year',
        4_500_000,
        'R.S. 45:1162',
        pscSalary,
      ],
      'Public Service Commission, District 2': [
        'salary',
        4_500_000,
        'year',
        4_500_000,
        'R.S. 45:1162',
        pscSalary,
      ],
      'Public Service Commission, District 3': [
        'salary',
        4_500_000,
        'year',
        4_500_000,
        'R.S. 45:1162',
        pscSalary,
      ],
      'Public Service Commission, District 4': [
        'salary',
        4_500_000,
        'year',
        4_500_000,
        'R.S. 45:1162',
        pscSalary,
      ],
      'Public Service Commission, District 5': [
        'salary',
        4_500_000,
        'year',
        4_500_000,
        'R.S. 45:1162',
        pscSalary,
      ],
      ...Object.fromEntries(
        Array.from({ length: 8 }, (_, i) => [
          `State Board of Elementary and Secondary Education, District ${String(i + 1)}`,
          ['per_meeting', 17_800, 'meeting', null, beseCitation, besePerDiem] as const,
        ]),
      ),
      ...Object.fromEntries(
        Array.from({ length: 7 }, (_, i) => [
          `Justice of the Supreme Court, District ${String(i + 1)}`,
          ['salary', 19_706_000, 'year', 19_706_000, supremeCitation, judicialPayAct] as const,
        ]),
      ),
      'Judge, Eighteenth Judicial District Court': [
        'salary',
        17_706_400,
        'year',
        17_706_400,
        districtCitation,
        judicialPayAct,
      ],
      'Judge, Nineteenth Judicial District Court, Division B': [
        'salary',
        17_706_400,
        'year',
        17_706_400,
        districtCitation,
        judicialPayAct,
      ],
    };
    const offices = officesOf(run, 'state:LA').filter(
      (office) => office.office_type_id !== 'district-attorney',
    );
    for (const title of Object.keys(statewide)) {
      expect(offices.map((office) => office.title)).toContain(title);
    }
    for (const office of offices) {
      const expected = statewide[office.title];
      expect(expected, office.title).toBeDefined();
      if (expected === undefined) continue;
      const [kind, amount, period, annual, citation, sourceUrl] = expected;
      expect(
        [office.pay_kind, office.pay_amount_cents, office.pay_period, office.pay_annual_cents],
        office.title,
      ).toEqual([kind, amount, period, annual]);
      if (annual !== null) {
        expect(office.field_meta['pay_annual_cents'], office.title).toMatchObject({
          source_url: sourceUrl,
          rule_citation: citation,
        });
      } else {
        expect(office.field_meta['pay_amount_cents'], office.title).toMatchObject({
          source_url: sourceUrl,
          rule_citation: citation,
        });
      }
    }
    expect(offices.filter((office) => office.pay_kind === null)).toEqual([]);

    // Both chambers from stage 2 over the captured state's SLDU and SLDL districts.
    const districts = new Map(
      units.knownRefs
        .filter((ref) => /^tiger:sld[ul]:22\d{3}$/.test(ref.district_key))
        .map((ref) => [
          ref.district_key,
          district('LA', ref.district_key, ref.district_key, ref.population),
        ]),
    );
    const known = buildKnownBodies(
      await knownInput({
        state: 'LA',
        stateFips: '22',
        stateName: 'Louisiana',
        today: '2026-11-16',
        now: new Date('2026-11-16T12:00:00.000Z'),
        districts: [...districts.values()],
        template: run.template,
        rules: laRules,
      }),
    );
    expect(known.offices.filter((o) => o.office_type_id === 'state-senate')).toHaveLength(39);
    expect(known.offices.filter((o) => o.office_type_id === 'state-house')).toHaveLength(105);
    for (const office of known.offices) {
      expect(
        [office.pay_kind, office.pay_amount_cents, office.pay_period, office.pay_annual_cents],
        office.title,
      ).toEqual(['salary', 1_680_000, 'year', 1_680_000]);
      expect(office.field_meta['pay_annual_cents']).toMatchObject({
        source_url: members,
        rule_citation: 'R.S. 24:31.1(A)',
      });
    }
  });
});

/** Every office entry of the template with its key, wherever it is written. */
function entries(): Map<string, OfficeEntry> {
  return new Map(
    [
      ...template.statewide,
      ...template.government_types.flatMap((type) => type.offices),
      ...template.special_districts.flatMap((block) => block.offices),
    ].map((entry) => [entry.key, entry]),
  );
}

function chamber(officeType: 'state-senate' | 'state-house'): ChamberEntry {
  const found = template.legislature.find((c) => c.office_type === officeType);
  if (found === undefined) {
    throw new Error(`no ${officeType} entry`);
  }
  return found;
}

const LEGIS = /^https:\/\/legis\.la\.gov\/legis\/LawPrint\.aspx\?d=\d+$/;
const JUDGE_POWERS = ['bail-and-sentencing', 'housing-court'];

describe('Louisiana statute powers, eligibility and trial courts', () => {
  it('statute powers carry quotes', () => {
    // The record's core offices whose powers the Constitution or a Revised Statute grants, each
    // with its power ids in the order written.
    const expected: Record<string, readonly string[]> = {
      governor: ['state-legislation', 'state-education-policy'],
      'lieutenant-governor': ['state-legislation'],
      'secretary-of-state': ['election-administration'],
      'attorney-general': ['charging-decisions'],
      treasurer: ['public-fund-investment', 'pension-investment'],
      'commissioner-of-insurance': ['insurance-rate-review'],
      'public-service-commission': ['utility-rates'],
      'elementary-secondary-education-board': ['state-education-policy'],
      sheriff: ['jail-and-patrol'],
      'ebr-sheriff': ['jail-and-patrol'],
      'lafayette-sheriff': ['jail-and-patrol'],
      'clerk-of-court': ['election-administration', 'poll-worker-appointments'],
      'ebr-clerk-of-court': ['election-administration', 'poll-worker-appointments'],
      'lafayette-clerk-of-court': ['election-administration', 'poll-worker-appointments'],
      assessor: ['property-assessment'],
      'ebr-assessor': ['property-assessment'],
      'lafayette-assessor': ['property-assessment'],
      coroner: ['public-health-programs'],
      'ebr-coroner': ['public-health-programs'],
      'lafayette-coroner': ['public-health-programs'],
      'soil-water-supervisor': ['soil-water-conservation', 'public-employee-bargaining'],
      'district-court-21': JUDGE_POWERS,
      'district-court-19-division-b': JUDGE_POWERS,
      'district-court-14-magistrate': ['bail-and-sentencing'],
      'supreme-court': ['bail-and-sentencing'],
    };
    const byKey = entries();
    for (const [key, powers] of Object.entries(expected)) {
      const entry = byKey.get(key);
      expect(entry, key).toBeDefined();
      expect(
        entry?.powers.map((p) => p.power),
        key,
      ).toEqual(powers);
      for (const power of entry?.powers ?? []) {
        expect(power.quote.trim().length, `${key} ${power.power}`).toBeGreaterThan(0);
        expect(power.source_url, `${key} ${power.power}`).toMatch(LEGIS);
        expect(power.citation, `${key} ${power.power}`).not.toBe('');
      }
    }
    // East Baton Rouge Plan of Government powers (brla.gov).
    expect(byKey.get('ebr-mayor-president')?.powers.map((p) => p.power)).toEqual([
      'police-jail-budget',
    ]);
    expect(byKey.get('ebr-metropolitan-council')?.powers.map((p) => p.power)).toEqual([
      'local-transport-funding',
      'property-tax-levy',
      'utility-rates',
    ]);
    // Lieutenant Governor (La. Const. art. IV, § 19) and Coroner (R.S. 13:5713(A)) carry their
    // grounded constitutional and statutory powers.
    expect(byKey.get('lieutenant-governor')?.powers).toEqual([
      {
        power: 'state-legislation',
        relevance: 2,
        source_url: 'https://legis.la.gov/legis/LawPrint.aspx?d=206435',
        quote:
          'When the governor is temporarily absent from the state, the lieutenant governor shall act as governor.',
        citation: 'La. Const. art. IV, § 19',
      },
    ]);
    expect(byKey.get('coroner')?.powers).toEqual([
      {
        power: 'public-health-programs',
        relevance: 2,
        source_url: 'https://legis.la.gov/legis/LawPrint.aspx?d=763362',
        quote:
          'The coroner shall either view the body or make an investigation into the cause and manner of death in all cases involving the following: (1) Suspicious, unexpected, or unusual deaths. (2) Sudden or violent deaths.',
        citation: 'R.S. 13:5713(A)',
      },
    ]);
    for (const officeType of ['state-senate', 'state-house'] as const) {
      expect(
        chamber(officeType).powers.map((p) => [p.power, p.relevance, p.citation]),
        officeType,
      ).toEqual([
        ['state-legislation', 2, 'La. Const. art. III, §1(A)'],
        ['state-health-law', 2, 'La. Const. art. III, §1(A)'],
      ]);
    }
    // The expansion carries an entry's powers with their quotes in place of the national defaults.
    const sheriff = officesOf(run, WEST_BATON_ROUGE_PARISH).find(
      (o) => o.office_type_id === 'sheriff',
    );
    const powers = run.expand.officePowers.filter((p) => p.office_key === sheriff?.slug);
    expect(powers.map((p) => [p.power_id, p.relevance, p.source_url])).toEqual([
      ['jail-and-patrol', 3, 'https://legis.la.gov/legis/LawPrint.aspx?d=79301'],
    ]);
    expect(powers[0]?.quote).toBe(
      'Each sheriff shall be the keeper of the public jail of his parish, and shall by all lawful means preserve the peace and apprehend all disturbers thereof, and other public offenders.',
    );
  });

  it('chambers carry constitutional eligibility', () => {
    // La. Const. art. III, sec. 4(A): an elector of eighteen, two years in the state and one year
    // domiciled in the district, at qualifying.
    for (const officeType of ['state-senate', 'state-house'] as const) {
      const items = chamber(officeType).eligibility;
      expect(
        items.map((e) => [e.kind, e.value, e.citation]),
        officeType,
      ).toEqual(
        expect.arrayContaining([
          ['min_age', '18', 'La. Const. art. III, §4(A)'],
          [
            'residency',
            'resident of Louisiana for the two years, and domiciled in the district for the year, before qualifying',
            'La. Const. art. III, §4(A)',
          ],
          ['registered_voter', 'an elector', 'La. Const. art. III, §4(A)'],
        ]),
      );
      for (const item of items) {
        expect(item.quote.trim().length, `${officeType} ${item.kind}`).toBeGreaterThan(0);
        expect(item.source_url, `${officeType} ${item.kind}`).toMatch(LEGIS);
      }
    }
  });

  it('trial courts are offices on their districts', () => {
    // The record: 31 judicial districts of R.S. 13:477 whose judges are all elected district-wide,
    // the Nineteenth's Division B (elected at large) and the Fourteenth's magistrate judge; the
    // districts whose judges stand on election sections drawn from precincts are held.
    const courts = template.statewide.filter((e) => e.office_type === 'trial-judge');
    const districts = courts.filter((e) => /^district-court-\d+$/.test(e.key));
    expect([districts.length, courts.length]).toEqual([31, 33]);
    const sets = new Map(template.county_sets.map((set) => [set.id, set]));
    expect(template.county_sets.filter((set) => set.id.startsWith('district-court-'))).toHaveLength(
      41,
    );
    const prosecutors = template.statewide.filter((e) => e.office_type === 'district-attorney');
    expect(prosecutors).toHaveLength(42);
    for (const entry of prosecutors) {
      expect(sets.has(entry.district?.county_union ?? ''), entry.key).toBe(true);
    }
    for (const entry of courts) {
      const union = entry.district?.county_union ?? '';
      const set = sets.get(union);
      expect(set, entry.key).toBeDefined();
      expect(
        set?.counties.every((geoid) => /^22\d{3}$/.test(geoid)),
        entry.key,
      ).toBe(true);
      expect(set?.citation, entry.key).toMatch(/^R\.S\. 13:477\(\d+\)$/);
      expect(entry.schedule, entry.key).toBe('la_trial_court');
      expect(entry.track_set, entry.key).toBe('la_qualifying');
      expect(entry.term_years?.value, entry.key).toBe(6);
      expect(entry.seats.arrangement, entry.key).toBe('at_large');
      if (entry.key === 'district-court-14-magistrate') {
        expect(entry.pay, entry.key).toEqual({
          kind: 'salary',
          amount_cents: 15_935_760,
          period: 'year',
          source_url: 'https://legis.la.gov/legis/LawPrint.aspx?d=1147386',
          quote:
            'The salary of the magistrate judge of the Fourteenth Judicial District Court shall be ninety percent of the salary paid to judges of the Fourteenth Judicial District Court per annum',
          citation:
            'R.S. 13:589(C) (90% of $177,064 FY 2026-27 District Judge salary under 2026 La. Acts No. 910)',
        });
      } else {
        expect(entry.pay, entry.key).toEqual({
          kind: 'salary',
          amount_cents: 17_706_400,
          period: 'year',
          source_url: 'https://legis.la.gov/legis/ViewDocument.aspx?d=1481530',
          quote:
            'Salaries of two hundred twenty-one (221) District Judges as provided by R.S. 13:691 $ 35,543,471 $ 39,113,459',
          citation:
            '2026 La. Acts No. 910 (HB 983) and R.S. 13:691 (FY 2026-27 uniform state district judge salary $177,064)',
        });
      }
      expect(entry.wikidata_position, entry.key).toBeNull();
      expect(entry.roster_url, entry.key).toBeNull();
    }
    for (const entry of districts) {
      expect(entry.district?.county_union, entry.key).toBe(entry.key);
      expect(entry.seats.count?.value, entry.key).toBe(entry.body_size?.value);
    }
    // Seats as R.S. 13:621.x gives them, and parishes as R.S. 13:477 lists them.
    const byKey = entries();
    expect(byKey.get('district-court-21')?.seats.count?.value).toBe(10);
    expect(sets.get('district-court-21')?.counties).toEqual(['22063', '22091', '22105']);
    expect(byKey.get('district-court-22')?.seats.count?.value).toBe(12);
    expect(byKey.get('district-court-42')?.seats.count?.value).toBe(2);
    expect(sets.get('district-court-42')?.counties).toEqual(['22031']);
    expect(byKey.get('district-court-19-division-b')?.district?.county_union).toBe(
      'district-court-19',
    );
    expect(byKey.get('district-court-14-magistrate')?.district?.county_union).toBe(
      'district-court-14',
    );
    expect(sets.get('district-court-14')?.counties).toEqual(['22019']);
    // No district whose judges stand on election sections is written, nor the Twenty-Fifth,
    // whose count a session-law note qualifies.
    for (const held of [1, 4, 14, 15, 16, 19, 23, 24, 25, 27]) {
      expect(byKey.has(`district-court-${String(held)}`), String(held)).toBe(false);
    }

    // The capture holds East and West Baton Rouge: the harness keeps the sets that touch them.
    const stateJudges = run.expand.offices.filter(
      (o) => o.office_type_id === 'trial-judge' && o.jurisdiction_key === 'state:LA',
    );
    expect(
      stateJudges.map((o) => [o.title, o.district_key, o.seats, o.jurisdiction_key]).sort(),
    ).toEqual([
      [
        'Judge, Eighteenth Judicial District Court',
        'county_union:LA:district-court-18',
        4,
        'state:LA',
      ],
      [
        'Judge, Nineteenth Judicial District Court, Division B',
        'county_union:LA:district-court-19',
        1,
        'state:LA',
      ],
    ]);
    // Local city, juvenile, and family court trial judges also expand on East and West Baton Rouge units.
    const localJudges = run.expand.offices.filter(
      (o) => o.office_type_id === 'trial-judge' && o.jurisdiction_key !== 'state:LA',
    );
    expect(localJudges).toHaveLength(14);
    expect(localJudges.map((o) => o.title)).toContain(
      'East Baton Rouge Parish Family Court Judge, Election Section 3, Division D',
    );
    expect(localJudges.map((o) => o.title)).toContain('Port Allen City Judge');
    // No statute names the years of these courts' seats (D-923): no election.
    for (const judge of [...stateJudges, ...localJudges]) {
      expect(electionsOf(run, judge.slug), judge.slug).toEqual([]);
    }
    const powers = run.expand.officePowers.filter((p) => p.office_key === stateJudges[0]?.slug);
    expect(powers.map((p) => [p.power_id, p.relevance])).toEqual([
      ['bail-and-sentencing', 3],
      ['housing-court', 2],
    ]);
  });
});

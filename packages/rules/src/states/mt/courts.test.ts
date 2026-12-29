import { describe, expect, it } from 'vitest';
import { MT_COURTS_FIXTURES } from '../../__fixtures__/mt/courts/index.ts';
import {
  CHIEF_JUSTICE,
  JUSTICE_4,
  JUSTICE_OF_THE_PEACE_BEAVERHEAD,
} from '../../__fixtures__/mt/courts/offices.ts';
import { fixtureOffice, runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  FIRST_SERVED_DATE,
  HB_207_FROM,
  MT_COURT_DISTRICT,
  MT_COURT_JP,
  MT_COURT_JUDICIAL,
  MT_COURT_SUPREME,
  mtCourtsPart,
  primaryDay,
} from './courts.ts';

/** The part alone, with the federal holidays (a family other than the statewide one gives none). */
const rules = partRulesForTest('MT', mtCourtsPart);

const NEVER_ROLLS_DECLARATION =
  'MCA 13-10-201(7) counts whole days back from the June primary, a Tuesday from the 2nd to the 8th: before HB 207 it opened 145 days before (a Thursday, 9 to 15 January) and closed 85 days before (a Monday, 9 to 15 March); from HB 207 it opens 105 days before (a Tuesday, 17 to 23 February) and closes 90 days before (a Wednesday, 4 to 10 March). No Montana legal holiday of MCA 1-1-216 falls on those weekdays in those days: New Year, Martin Luther King Jr. Day (third Monday of January, 15 to 21) and Presidents Day (third Monday of February, 15 to 21) never reach them.';
const NEVER_ROLLS_WRITE_IN =
  'MCA 13-10-211(1) closes 90 days before the election: for the June primary (a Tuesday, 2 to 8 June) a Wednesday from 4 to 10 March, and for the November general (a Tuesday, 2 to 8 November) a Wednesday from 4 to 10 August. No legal holiday of MCA 1-1-216 falls in those days.';

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'mt.mt_court_judicial.nonpartisan',
    trackSet: MT_COURT_JUDICIAL,
    track: 'nonpartisan',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: NEVER_ROLLS_DECLARATION },
  },
  {
    id: 'mt.mt_court_judicial.write_in',
    trackSet: MT_COURT_JUDICIAL,
    track: 'write_in',
    rolled: { never: true, fields: ['closesOn'], reason: NEVER_ROLLS_WRITE_IN },
    years: {
      newRegime: true,
      since: HB_207_FROM,
      statute: {
        citation: 'MCA 13-10-211(1)',
        sourceUrl:
          'https://mca.legmt.gov/bills/mca/title_0130/chapter_0100/part_0020/section_0110/0130-0100-0020-0110.html',
        quote:
          'the declaration must be filed no later than 5 p.m. on the 90th day before the election',
        validFrom: HB_207_FROM,
        validTo: null,
      },
      fields: ['closesOn'],
      reason:
        'Ch. 643, L. 2025 (HB 207) set the 90th day before the election and took effect on passage and approval; 2026 is the first election year under it.',
    },
  },
];

describe('the courts part', () => {
  runStateRulesSuite({
    state: 'MT',
    rules,
    fixtures: MT_COURTS_FIXTURES,
    declaredRules,
    officialHosts: [
      'beaverheadcounty.org',
      'beaverheadcountymt.gov',
      'yellowstonecountymt.gov',
      'legmt.gov',
      'mt.gov',
    ],
    // Judges are nominated and elected on the nonpartisan judicial ballot (MCA 13-14-111).
    partisanOfficeTypes: [],
    partyPrimaryExempt: false,
  });
});

const CHIEF_JUSTICE_CYCLE = {
  first: 2024,
  every: 8,
  citation: {
    citation: 'a derived cycle',
    sourceUrl: 'https://electionresults.mt.gov/resultsSW.aspx?type=SCJ&map=CTY',
    quote: 'SUPREME COURT JUSTICE',
    validFrom: FIRST_SERVED_DATE,
    validTo: null,
  },
};

type FixtureOffice = typeof CHIEF_JUSTICE;

/** A whole office ref of the part's offices, as the fragment writes them. */
function office(fixture: FixtureOffice, templateKey = fixture.templateKey): OfficeRef {
  return {
    state: 'MT',
    templateKey,
    officeTypeId: fixture.officeTypeId,
    jurisdictionKind: fixture.jurisdictionKind ?? 'state',
    countyGeoid: fixture.countyGeoid ?? null,
    partisan: false,
    schedule: fixture.schedule,
    trackSet: fixture.trackSet,
    staggerGroup: null,
    termYears: fixture.termYears ?? null,
    payAnnualCents: null,
    population: null,
    derivedCycle: fixture.derivedCycle ?? null,
  };
}

const chief = office(CHIEF_JUSTICE);
const justice4 = office(JUSTICE_4);
const justice1 = office(JUSTICE_4, 'supreme-court-justice-1');
const jp = office(JUSTICE_OF_THE_PEACE_BEAVERHEAD);
const jpNoCycle: OfficeRef = { ...jp, derivedCycle: null };

function district(key: string): OfficeRef {
  return {
    ...chief,
    templateKey: key,
    officeTypeId: 'trial-judge',
    termYears: 6,
    schedule: MT_COURT_DISTRICT,
  };
}

function generalYears(o: OfficeRef, from: number, to: number): number[] {
  const out: number[] = [];
  for (let year = from; year <= to; year++) {
    if (rules.contests({ office: o, year }).some((c) => c.kind === 'general')) {
      out.push(year);
    }
  }
  return out;
}

describe('Montana courts part', () => {
  it('fixtures reproduce the published calendars', () => {
    const [primary, general] = rules.contests({ office: chief, year: 2024 });
    expect(primary).toMatchObject({ date: '2024-06-04', kind: 'primary', party: null });
    expect(general).toMatchObject({ date: '2024-11-05', kind: 'general', party: null });
    const [declaration] = rules.filingTracks({
      office: chief,
      contest: { date: '2024-06-04', kind: 'primary', party: null },
    });
    expect(declaration?.track).toBe('nonpartisan');
    expect([declaration?.opensOn?.value, declaration?.closesOn.value]).toEqual([
      '2024-01-11',
      '2024-03-11',
    ]);
    expect(declaration?.closesOn.citation.citation).toBe('MCA 13-10-201(7) (2023)');
    expect(MT_COURTS_FIXTURES.map((f) => f.source.sha256)).toEqual([
      'cfc968aa536eccbdba311ea7a8f9f1e23b07c2d7a1916cf9245855775951c339',
      '77d30784d46d720ff00177414fc5e20b8b767d63cfa82a758cd032dd96ae9f57',
      '7f015152f27430fc9932b915aed1c063d86b186a1f7f54085714f058e3ed58f1',
    ]);
  });

  it('ids carry the family prefix', () => {
    expect(mtCourtsPart.family).toBe('courts');
    expect(mtCourtsPart.schedules).toEqual([MT_COURT_SUPREME, MT_COURT_DISTRICT, MT_COURT_JP]);
    expect(mtCourtsPart.trackSets).toEqual([MT_COURT_JUDICIAL]);
    // Each id is named by an entry of data/templates/mt/courts.yaml: the pipeline's family test
    // (stages/pilots/mt.courts.test.ts) checks that, since this package reads no file.
    for (const id of [...mtCourtsPart.schedules, ...mtCourtsPart.trackSets]) {
      expect(id.startsWith('mt_court_')).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of MT_COURTS_FIXTURES) {
      for (const item of fixture.contests) {
        const o = fixtureOffice('MT', item.office, item.id);
        for (const out of rules.contests({ office: o, year: item.year })) {
          const kinds = rules
            .filingTracks({
              office: o,
              contest: { date: out.date, kind: out.kind, party: out.party },
            })
            .map((t) => t.track);
          expect(new Set(kinds).size).toBe(kinds.length);
        }
      }
      for (const item of fixture.cases) {
        const o = fixtureOffice('MT', item.office, item.id);
        const kinds = rules.filingTracks({ office: o, contest: item.contest }).map((t) => t.track);
        expect(new Set(kinds).size).toBe(kinds.length);
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(mtCourtsPart.runPlanOfficeTypes).toEqual(['state-appellate-judge', 'trial-judge']);
    const tracks: (TrackKind | null)[] = ['nonpartisan', 'write_in', null];
    let checked = 0;
    for (const officeTypeId of mtCourtsPart.runPlanOfficeTypes) {
      for (const track of tracks) {
        const plan = rules.runPlan(officeTypeId, track, '2026-02-17');
        expect(plan, `${officeTypeId} ${String(track)}`).not.toBeNull();
        if (plan !== null) {
          checked += 1;
          expect(() => {
            assertRunPlanTemplate(plan, 'MT');
          }).not.toThrow();
        }
      }
    }
    expect(checked).toBe(6);
    const plan = rules.runPlan('trial-judge', 'nonpartisan', '2026-02-17');
    expect(plan?.steps.map((s) => s.id)).toEqual([
      'check_eligibility',
      'choose_ballot_line',
      'collect_signatures',
      'prepare_declaration',
      'register_committee',
      'pay_filing_fee',
      'file_paperwork',
      'confirm_on_ballot',
    ]);
    expect(plan?.steps.map((s) => s.anchor)).toEqual([
      null,
      null,
      'petition_due',
      'closes_on',
      null,
      'closes_on',
      'closes_on',
      null,
    ]);
    expect(plan?.steps.find((s) => s.id === 'prepare_declaration')?.note?.ruleCitation).toBe(
      'MCA 13-14-112(1)',
    );
    expect(
      rules.runPlan('state-appellate-judge', 'write_in', '2026-02-17')?.steps[3]?.note
        ?.ruleCitation,
    ).toBe('MCA 13-10-211(1)');
    // No partisan track and no other office type has a plan of this part.
    expect(rules.runPlan('trial-judge', 'party_primary', '2026-02-17')).toBeNull();
    expect(rules.runPlan('trial-judge', 'independent', '2026-02-17')).toBeNull();
    expect(rules.runPlan('county-commission', 'nonpartisan', '2026-02-17')).toBeNull();
    expect(rules.runPlan('trial-judge', 'nonpartisan', '2025-05-11')).toBeNull();
  });

  it('judges run nonpartisan', () => {
    // A district judge's department elected in 2026: a June primary and a November general, each
    // with no party, the primary's tracks the declaration and the write-in declaration.
    const dept = district('district-court-judge-13-4');
    const outs = rules.contests({ office: dept, year: 2026 });
    expect(outs.map((c) => [c.date, c.kind, c.party])).toEqual([
      ['2026-06-02', 'primary', null],
      ['2026-11-03', 'general', null],
    ]);
    expect(outs[0]?.dateCitation.citation).toBe('MCA 13-1-107(1)');
    expect(outs[1]?.dateCitation.sourceUrl).toContain('electionresults.mt.gov');
    const tracks = rules.filingTracks({
      office: dept,
      contest: { date: '2026-06-02', kind: 'primary', party: null },
    });
    expect(tracks.map((t) => t.track)).toEqual(['nonpartisan', 'write_in']);
    expect(tracks.every((t) => t.track !== 'party_primary' && t.track !== 'independent')).toBe(
      true,
    );
    expect(tracks[0]?.whereToFile?.value).toBe('the Secretary of State');
    expect(tracks[0]?.fee?.value).toEqual({ kind: 'percent_of_annual_pay', percent: 1 });
    expect(tracks[0]?.signatures?.value).toEqual({ kind: 'none' });
    expect(tracks[0]?.alternatives[0]?.kind).toBe('petition_in_lieu_of_fee');
    expect(tracks[0]?.withdrawalDeadline?.value).toBe('2026-03-04');
    expect(tracks[1]?.signatures?.value).toEqual({ kind: 'none' });
  });

  it('each seat is elected in the years its cycle gives, and a seat no source dates has none', () => {
    expect(generalYears(chief, 2022, 2060)).toEqual([2024, 2032, 2040, 2048, 2056]);
    expect(generalYears(justice4, 2022, 2060)).toEqual([2026, 2034, 2042, 2050, 2058]);
    expect(generalYears(district('district-court-judge-1-3'), 2022, 2040)).toEqual([
      2026, 2032, 2038,
    ]);
    // A seat whose year no source gives and that carries no derived cycle has no contest (D-923).
    expect(generalYears(justice1, 2022, 2060)).toEqual([]);
    expect(generalYears(district('district-court-judge-13-1'), 2022, 2060)).toEqual([]);
    // The unexpired term of the 20th district's second department dates no regular year.
    expect(generalYears(district('district-court-judge-20-2'), 2022, 2060)).toEqual([]);
    // A derived cycle dates a seat with no cited year (D-942).
    expect(
      generalYears(
        { ...justice1, derivedCycle: { ...CHIEF_JUSTICE_CYCLE, first: 2022 } },
        2022,
        2040,
      ),
    ).toEqual([2022, 2030, 2038]);
    const [, later] = rules.contests({ office: chief, year: 2032 });
    expect(later?.date).toBe('2032-11-02');
    expect(later?.dateCitation.citation).toBe('MCA 3-2-101');
    expect(primaryDay(2028)).toBe('2028-06-06');
  });

  it('a justice of the peace is elected on its derived cycle and files with the county', () => {
    expect(generalYears(jp, 2022, 2034)).toEqual([2022, 2026, 2030, 2034]);
    expect(generalYears(jpNoCycle, 2022, 2060)).toEqual([]);
    const [declaration, writeIn] = rules.filingTracks({
      office: jp,
      contest: { date: '2030-06-04', kind: 'primary', party: null },
    });
    expect(declaration?.whereToFile?.value).toBe('the county election administrator');
    expect(declaration?.fee?.value).toEqual({ kind: 'percent_of_annual_pay', percent: 0.5 });
    // 2030: the primary is 4 June; the window is 105 to 90 days before it.
    expect([declaration?.opensOn?.value, declaration?.closesOn.value]).toEqual([
      '2030-02-19',
      '2030-03-06',
    ]);
    expect(writeIn?.closesOn.value).toBe('2030-03-06');
  });

  it('the write-in declaration starts with HB 207', () => {
    const before = rules.filingTracks({
      office: chief,
      contest: { date: '2024-11-05', kind: 'general', party: null },
    });
    expect(before).toEqual([]);
    const after = rules.filingTracks({
      office: justice4,
      contest: { date: '2026-11-03', kind: 'general', party: null },
    });
    expect(after.map((t) => [t.track, t.closesOn.value, t.whereToFile?.value])).toEqual([
      ['write_in', '2026-08-05', 'the Secretary of State'],
    ]);
  });

  it('a holiday on a closing day moves it to the next business day', () => {
    const withHoliday = mtCourtsPart.filingTracks(
      { office: jp, contest: { date: '2026-06-02', kind: 'primary', party: null } },
      (year) => ({
        state: 'MT',
        year,
        holidays:
          year === 2026
            ? [
                {
                  date: '2026-03-04',
                  name: 'a test holiday',
                  citation: {
                    citation: 'MCA 1-1-216',
                    sourceUrl:
                      'https://mca.legmt.gov/bills/mca/title_0010/chapter_0010/part_0020/section_0160/0010-0010-0020-0160.html',
                    quote: '(1) The following are legal holidays in the state of Montana:',
                    validFrom: FIRST_SERVED_DATE,
                    validTo: null,
                  },
                },
              ]
            : [],
      }),
    );
    expect(
      withHoliday.map((t) => [t.track, t.closesOn.value, t.closesOn.citation.citation]),
    ).toEqual([
      ['nonpartisan', '2026-03-05', 'MCA 1-1-307'],
      ['write_in', '2026-03-05', 'MCA 1-1-307'],
    ]);
  });

  it('a year outside the served years, an unknown id or a contest before the text read', () => {
    expect(() => rules.contests({ office: chief, year: 2020 })).toThrow(RangeError);
    expect(() => rules.contests({ office: chief, year: 2061 })).toThrow(RangeError);
    expect(rules.contests({ office: chief, year: 2025 })).toEqual([]);
    expect(() =>
      mtCourtsPart.contests({ office: { ...chief, schedule: 'mt_other' }, year: 2024 }, (year) => ({
        state: 'MT',
        year,
        holidays: [],
      })),
    ).toThrow(RangeError);
    expect(() =>
      mtCourtsPart.filingTracks(
        {
          office: { ...chief, trackSet: 'mt_other' },
          contest: { date: '2024-06-04', kind: 'primary', party: null },
        },
        (year) => ({ state: 'MT', year, holidays: [] }),
      ),
    ).toThrow(RangeError);
    expect(
      rules.filingTracks({
        office: chief,
        contest: { date: '2020-06-02', kind: 'primary', party: null },
      }),
    ).toEqual([]);
    expect(
      rules.certificationDate({
        office: chief,
        contest: { date: '2024-11-05', kind: 'general', party: null },
      }),
    ).toMatchObject({
      value: '2024-11-19',
      citation: { citation: 'MCA 13-15-401(1)' },
    });
    expect(
      rules.certificationDate({
        office: chief,
        contest: { date: '2026-06-02', kind: 'primary', party: null },
      })?.value,
    ).toBe('2026-06-16');
  });
});

describe('Montana statute pass, court rules', () => {
  const anchored = [
    chief,
    justice4,
    ...[
      'district-court-judge-1-3',
      'district-court-judge-4-5',
      'district-court-judge-7-2',
      'district-court-judge-8-4',
      'district-court-judge-13-4',
      'district-court-judge-13-5',
      'district-court-judge-13-9',
      'district-court-judge-13-10',
      'district-court-judge-18-2',
      'district-court-judge-20-1',
      'district-court-judge-21-2',
    ].map(district),
  ];

  it('judicial contests follow their cycle', () => {
    // Department 4 of the 13th district was elected in 2026 for six years (Mont. Const. art. VII,
    // sec. 7): its contests are in 2032, none in 2030; Justice No. 4's eight-year seat is next in
    // 2034.
    const dept = district('district-court-judge-13-4');
    expect(rules.contests({ office: dept, year: 2032 }).map((c) => [c.date, c.kind])).toEqual([
      ['2032-06-08', 'primary'],
      ['2032-11-02', 'general'],
    ]);
    expect(rules.contests({ office: dept, year: 2030 })).toEqual([]);
    expect(rules.contests({ office: justice4, year: 2034 }).map((c) => c.kind)).toEqual([
      'primary',
      'general',
    ]);
    expect(rules.contests({ office: justice4, year: 2030 })).toEqual([]);
  });

  it('no retention without a filing-independent rule', () => {
    // An incumbent with no opponent is placed on the general ballot to be retained (Mont. Const.
    // art. VII, sec. 8(3); MCA 13-14-212), but only the filings tell whether a seat is opposed, so
    // the part never gives a retention contest, and never both a general and a retention one.
    for (const seat of [...anchored, jp]) {
      for (let year = 2022; year <= 2060; year++) {
        const kinds = rules.contests({ office: seat, year }).map((c) => c.kind);
        expect(kinds.includes('retention'), `${seat.templateKey} ${String(year)}`).toBe(false);
      }
    }
  });
});

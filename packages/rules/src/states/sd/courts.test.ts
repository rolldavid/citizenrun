import { describe, expect, it } from 'vitest';
import { SD_COURTS_FIXTURES } from '../../__fixtures__/sd/courts/index.ts';
import {
  CIRCUIT_SECOND,
  SUPREME_DISTRICT_2,
  SUPREME_DISTRICT_5,
} from '../../__fixtures__/sd/courts/offices.ts';
import { fixtureOffice, runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  FIRST_SERVED_DATE,
  SD_COURT_CIRCUIT,
  SD_COURT_RETENTION,
  SD_COURT_SUPREME_RETENTION,
  primaryDay,
  sdCourtsPart,
} from './courts.ts';

/** The part alone, with the federal holidays (a family other than the statewide one gives none). */
const rules = partRulesForTest('SD', sdCourtsPart);

const NEVER_ROLLS_RETENTION_REQUEST =
  'ARSD 5:02:06:03.02 fixes the request on the first Tuesday in August, 1 to 7 August; no legal holiday of SDCL 1-5-1 (nor of the federal list) falls on a Tuesday in those days';

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'sd.sd_court_retention.incumbent',
    trackSet: SD_COURT_RETENTION,
    track: 'incumbent',
    rolled: { never: true, fields: ['closesOn'], reason: NEVER_ROLLS_RETENTION_REQUEST },
  },
];

describe('the courts part', () => {
  runStateRulesSuite({
    state: 'SD',
    rules,
    fixtures: SD_COURTS_FIXTURES,
    declaredRules,
    officialHosts: ['sdsos.gov', 'sdlegislature.gov', 'sd.gov', 'www.scstatehouse.gov'],
    // The judges stand in nonpolitical elections (S.D. Const. art. V, sec. 7): no partisan type.
    partisanOfficeTypes: [],
    partyPrimaryExempt: false,
  });
});

/** A whole office ref of the part's offices, as the fragment writes them. */
function office(fixture: typeof CIRCUIT_SECOND, templateKey = fixture.templateKey): OfficeRef {
  return {
    state: 'SD',
    templateKey,
    officeTypeId: fixture.officeTypeId,
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: false,
    schedule: fixture.schedule,
    trackSet: fixture.trackSet,
    staggerGroup: null,
    termYears: 8,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
  };
}

const circuit = office(CIRCUIT_SECOND);
const district2 = office(SUPREME_DISTRICT_2);
const district5 = office(SUPREME_DISTRICT_5);
const district1 = office(SUPREME_DISTRICT_2, 'supreme-court-district-1');
const district3 = office(SUPREME_DISTRICT_2, 'supreme-court-district-3');
const district4 = office(SUPREME_DISTRICT_2, 'supreme-court-district-4');

function years(office: OfficeRef, from: number, to: number): number[] {
  const out: number[] = [];
  for (let year = from; year <= to; year++) {
    if (
      rules.contests({ office, year }).some((c) => c.kind === 'general' || c.kind === 'retention')
    ) {
      out.push(year);
    }
  }
  return out;
}

describe('South Dakota courts part', () => {
  it('fixtures reproduce the published calendars', () => {
    // The 2022 calendar: circuit judges' petitions by 29 March (the last Tuesday), primary 7 June,
    // general 8 November; the retention request by 2 August.
    const [primary, general] = rules.contests({ office: circuit, year: 2022 });
    expect(primary).toMatchObject({ date: '2022-06-07', kind: 'primary', party: null });
    expect(general).toMatchObject({ date: '2022-11-08', kind: 'general', party: null });
    const [petition] = rules.filingTracks({
      office: circuit,
      contest: { date: '2022-06-07', kind: 'primary', party: null },
    });
    expect(petition?.track).toBe('nonpartisan');
    expect(petition?.closesOn.value).toBe('2022-03-29');
    expect(petition?.closesTime?.value).toBe('17:00');
    expect(petition?.petitionDue?.value).toBe('2022-03-29');
    expect(petition?.petitionOpens?.value).toBe('2022-01-01');
    expect(petition?.closesOn.citation.citation).toBe('SDCL 12-6-4 (SL 2017, ch 69, § 2)');
    expect(SD_COURTS_FIXTURES.map((f) => f.source.sha256)).toEqual([
      'd86053df06894dc95bf343ea178996b4380a5a6ef7616f1a5e571595a9ef44f5',
      'a76f631d0fb4b9c2321bf930dde61c14630f4aa7a66da3ba88327e9845977083',
      'f557a8fea578d3a1857f3e69e7edf3a963d6644c83a1d004a7e863255d31c876',
    ]);
  });

  it('ids carry the family prefix', () => {
    expect(sdCourtsPart.family).toBe('courts');
    expect(sdCourtsPart.schedules).toEqual([SD_COURT_CIRCUIT, SD_COURT_SUPREME_RETENTION]);
    expect(sdCourtsPart.trackSets).toEqual([SD_COURT_CIRCUIT, SD_COURT_RETENTION]);
    // Each id is named by an entry of data/templates/sd/courts.yaml: the pipeline's family test
    // (stages/pilots/sd.courts.test.ts) checks that, since this package reads no file.
    for (const id of [...sdCourtsPart.schedules, ...sdCourtsPart.trackSets]) {
      expect(id.startsWith('sd_court_')).toBe(true);
      // The fixtures run on each id of the part.
      expect(
        SD_COURTS_FIXTURES.some((f) =>
          [...f.contests, ...f.cases].some(
            (c) => c.office.schedule === id || c.office.trackSet === id,
          ),
        ),
        id,
      ).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of SD_COURTS_FIXTURES) {
      for (const item of [...fixture.contests]) {
        const office = fixtureOffice('SD', item.office, item.id);
        for (const out of rules.contests({ office, year: item.year })) {
          const kinds = rules
            .filingTracks({ office, contest: { date: out.date, kind: out.kind, party: out.party } })
            .map((track) => track.track);
          expect(new Set(kinds).size).toBe(kinds.length);
        }
      }
      for (const item of fixture.cases) {
        const office = fixtureOffice('SD', item.office, item.id);
        const kinds = rules.filingTracks({ office, contest: item.contest }).map((t) => t.track);
        expect(new Set(kinds).size).toBe(kinds.length);
      }
    }
  });

  it('no write-in track and no independent track', () => {
    // SDCL 12-20-21.2 counts no write-in vote; SDCL 12-9-1 nominates judges under chapter 12-9 only.
    for (const office of [circuit, district2, district5]) {
      for (let year = 2018; year <= 2040; year++) {
        for (const out of rules.contests({ office, year })) {
          const kinds = rules
            .filingTracks({ office, contest: { date: out.date, kind: out.kind, party: out.party } })
            .map((t) => t.track);
          expect(kinds).not.toContain('write_in');
          expect(kinds).not.toContain('independent');
          expect(kinds).not.toContain('party_primary');
        }
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(sdCourtsPart.runPlanOfficeTypes).toEqual(['state-appellate-judge', 'trial-judge']);
    const tracks: (TrackKind | null)[] = ['nonpartisan', 'incumbent', null];
    let checked = 0;
    for (const officeTypeId of sdCourtsPart.runPlanOfficeTypes) {
      for (const track of tracks) {
        const plan = rules.runPlan(officeTypeId, track, '2026-06-01');
        if (plan !== null) {
          checked += 1;
          expect(() => {
            assertRunPlanTemplate(plan, 'SD');
          }).not.toThrow();
        }
      }
    }
    expect(checked).toBe(4);
    const circuitPlan = rules.runPlan('trial-judge', 'nonpartisan', '2026-06-01');
    expect(circuitPlan?.steps.map((s) => s.id)).toEqual([
      'check_eligibility',
      'choose_ballot_line',
      'collect_signatures',
      'prepare_declaration',
      'register_committee',
      'pay_filing_fee',
      'file_paperwork',
      'confirm_on_ballot',
    ]);
    expect(circuitPlan?.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      'SDCL 12-9-4',
    );
    const retentionPlan = rules.runPlan('state-appellate-judge', 'incumbent', '2026-06-01');
    expect(retentionPlan?.steps.map((s) => s.id)).toEqual([
      'check_eligibility',
      'choose_ballot_line',
      'collect_signatures',
      'prepare_declaration',
      'pay_filing_fee',
      'file_paperwork',
      'confirm_on_ballot',
    ]);
    expect(retentionPlan?.steps[0]?.note?.ruleCitation).toBe('S.D. Const. art. V, sec. 7');
    expect(retentionPlan?.steps[3]?.note?.ruleCitation).toBe('ARSD 5:02:06:03.02');
    // No other track has a plan of this part, and no date before the notes' text.
    expect(rules.runPlan('trial-judge', 'party_primary', '2026-06-01')).toBeNull();
    expect(rules.runPlan('state-appellate-judge', 'nonpartisan', '2026-06-01')).toBeNull();
    expect(rules.runPlan('trial-judge', 'nonpartisan', '2018-06-30')).toBeNull();
  });

  it('circuit judges are elected every eighth year from 1974', () => {
    expect(years(circuit, 2018, 2060)).toEqual([2022, 2030, 2038, 2046, 2054]);
    expect(rules.contests({ office: circuit, year: 2026 })).toEqual([]);
    expect(primaryDay(2030)).toBe('2030-06-04');
    // From 1 July 2026 the petition is due on the third Tuesday of March (SL 2026, ch 35, § 5):
    // March 2030 begins on a Friday, so its third Tuesday is the 19th.
    const [petition] = rules.filingTracks({
      office: circuit,
      contest: { date: '2030-06-04', kind: 'primary', party: null },
    });
    expect(petition?.closesOn.value).toBe('2030-03-19');
    expect(petition?.closesOn.citation.citation).toBe('SDCL 12-6-4');
    expect(petition?.signatures?.value).toEqual({ kind: 'fixed', count: 50 });
    expect(petition?.whereToFile?.value).toBe('the Secretary of State');
    expect(petition?.withdrawalDeadline?.value).toBe('2030-03-21');
    expect(petition?.withdrawalDeadline?.citation.citation).toBe('SDCL 12-6-8.1');
    // The general's nominees come from the primary, or every candidate when no more than two file.
    expect(
      rules.filingTracks({
        office: circuit,
        contest: { date: '2030-11-05', kind: 'general', party: null },
      }),
    ).toEqual([]);
  });

  it('each Supreme Court seat stands for retention every eighth year from its last retention', () => {
    expect(years(district2, 2018, 2060)).toEqual([2022, 2030, 2038, 2046, 2054]);
    expect(years(district3, 2018, 2060)).toEqual([2022, 2030, 2038, 2046, 2054]);
    expect(years(district4, 2018, 2060)).toEqual([2020, 2028, 2036, 2044, 2052, 2060]);
    expect(years(district5, 2018, 2060)).toEqual([2024, 2032, 2040, 2048, 2056]);
    // The First District's justice was appointed in 2025 and has not stood yet: not known.
    expect(years(district1, 2018, 2060)).toEqual([]);
    // No retention contest in 2026 (the 2026 results list no retention question).
    for (const office of [district1, district2, district3, district4, district5]) {
      expect(rules.contests({ office, year: 2026 })).toEqual([]);
    }
    const [anchored] = rules.contests({ office: district5, year: 2024 });
    expect(anchored?.dateCitation.sourceUrl).toContain('electionresults.sd.gov');
    const [later] = rules.contests({ office: district5, year: 2032 });
    expect(later?.date).toBe('2032-11-02');
    expect(later?.dateCitation.citation).toBe('SDCL 16-1-2');
  });

  it('the retention request is due the first Tuesday in August', () => {
    const [request] = rules.filingTracks({
      office: district4,
      contest: { date: '2028-11-07', kind: 'retention', party: null },
    });
    expect(request?.track).toBe('incumbent');
    expect(request?.closesOn.value).toBe('2028-08-01');
    expect(request?.closesOn.citation.citation).toBe('ARSD 5:02:06:03.02');
    expect(request?.whereToFile?.value).toBe('the Secretary of State');
    expect(request?.signatures?.value).toEqual({ kind: 'none' });
  });

  it('a year outside the served years, an unknown id or a contest before the text read', () => {
    expect(() => rules.contests({ office: circuit, year: 2014 })).toThrow(RangeError);
    expect(() => rules.contests({ office: circuit, year: 2061 })).toThrow(RangeError);
    expect(() =>
      sdCourtsPart.contests(
        { office: { ...circuit, schedule: 'sd_other' }, year: 2022 },
        (year) => ({ state: 'SD', year, holidays: [] }),
      ),
    ).toThrow(RangeError);
    expect(() =>
      sdCourtsPart.filingTracks(
        {
          office: { ...circuit, trackSet: 'sd_other' },
          contest: { date: '2022-06-07', kind: 'primary', party: null },
        },
        (year) => ({ state: 'SD', year, holidays: [] }),
      ),
    ).toThrow(RangeError);
    expect(
      rules.filingTracks({
        office: circuit,
        contest: { date: '2014-06-03', kind: 'primary', party: null },
      }),
    ).toEqual([]);
    expect(FIRST_SERVED_DATE).toBe('2017-07-01');
    expect(
      rules.certificationDate({
        office: circuit,
        contest: { date: '2022-11-08', kind: 'general', party: null },
      }),
    ).toBeNull();
  });

  it('a holiday on the petition deadline moves it to the next open day', () => {
    // No legal holiday falls in late March today; a calendar with one shows SDCL 12-1-17's roll.
    const withHoliday = sdCourtsPart.filingTracks(
      { office: circuit, contest: { date: '2022-06-07', kind: 'primary', party: null } },
      (year) => ({
        state: 'SD',
        year,
        holidays:
          year === 2022
            ? [
                {
                  date: '2022-03-29',
                  name: 'a day appointed by the Governor',
                  citation: {
                    citation: 'SDCL 1-5-1',
                    sourceUrl: 'https://sdlegislature.gov/api/Statutes/1-5-1.html',
                    quote:
                      'every day appointed by the President of the United States, or by the Governor of this state for a public fast, thanksgiving, or holiday shall be observed in this state as a legal holiday.',
                    validFrom: FIRST_SERVED_DATE,
                    validTo: null,
                  },
                },
              ]
            : [],
      }),
    );
    expect(withHoliday[0]?.closesOn.value).toBe('2022-03-30');
    expect(withHoliday[0]?.closesOn.citation.citation).toBe('SDCL 12-1-17');
  });
});

describe('South Dakota statute pass, court rules', () => {
  it('retention contests are retention', () => {
    // S.D. Const. art. V, sec. 7 and SDCL 16-1-2: a justice is approved or rejected on a
    // nonpolitical ballot at the general election. The Fifth District's seat, anchored in 2024.
    expect(rules.contests({ office: district5, year: 2024 })).toEqual([
      {
        date: '2024-11-05',
        kind: 'retention',
        party: null,
        electsOutright: false,
        dateCitation: expect.objectContaining({
          citation: '2024 General Election results, Justice Retention',
        }),
      },
    ]);
    // Its track is the incumbent's request of the 2024 fixture, and nobody files a petition.
    const tracks = rules.filingTracks({
      office: district5,
      contest: { date: '2024-11-05', kind: 'retention', party: null },
    });
    expect(
      tracks.map((t) => [t.track, t.closesOn.value, t.closesTime, t.signatures?.value ?? null]),
    ).toEqual([['incumbent', '2024-08-06', null, { kind: 'none' }]]);
    // A general contest on the seat's track set files nothing: the question is never a general.
    expect(
      rules.filingTracks({
        office: district5,
        contest: { date: '2024-11-05', kind: 'general', party: null },
      }),
    ).toEqual([]);
    // Every contest of every seat with an anchored year is a retention question.
    for (const seat of [district2, district3, district4, district5]) {
      for (let year = 2018; year <= 2060; year++) {
        for (const out of rules.contests({ office: seat, year })) {
          expect([out.kind, out.party, out.electsOutright]).toEqual(['retention', null, false]);
        }
      }
    }
  });

  it('no retention without an anchored year', () => {
    // The Fourth District's seat stands in 2020 and every eighth year after (SDCL 16-1-2): 2026 and
    // 2024 are no year of it.
    expect(rules.contests({ office: district4, year: 2026 })).toEqual([]);
    expect(rules.contests({ office: district4, year: 2024 })).toEqual([]);
    expect(rules.contests({ office: district4, year: 2028 }).map((c) => c.kind)).toEqual([
      'retention',
    ]);
    // The First District's justice has not stood yet and no source anchors the seat's year (D-923).
    for (let year = 2018; year <= 2060; year++) {
      expect(rules.contests({ office: district1, year })).toEqual([]);
    }
  });

  it('judicial contests follow their cycle', () => {
    // SDCL 16-6-3: the circuit judges are elected in 1974 and every eighth year after, so 2030 is
    // anchored and 2026 and 2028 are not.
    expect(rules.contests({ office: circuit, year: 2030 }).map((c) => [c.date, c.kind])).toEqual([
      ['2030-06-04', 'primary'],
      ['2030-11-05', 'general'],
    ]);
    expect(rules.contests({ office: circuit, year: 2026 })).toEqual([]);
    expect(rules.contests({ office: circuit, year: 2028 })).toEqual([]);
  });
});

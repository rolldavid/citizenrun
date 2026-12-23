import { describe, expect, it } from 'vitest';
import { ID_COURTS_FIXTURES } from '../../__fixtures__/id/courts/index.ts';
import {
  CALENDAR_2026_URL,
  DISTRICT_JUDGE_4,
  SUPREME_COURT_JUSTICE,
  magistrateAda,
} from '../../__fixtures__/id/courts/offices.ts';
import { fixtureOffice, runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { OfficeRef, TrackKind } from '../../types.ts';
import { idRules } from '../id.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  FIRST_SERVED_DATE,
  H278_FROM,
  ID_COURT_APPELLATE,
  ID_COURT_DISTRICT,
  ID_COURT_JUDICIAL,
  ID_COURT_MAGISTRATE,
  idCourtsPart,
  nthWeekdayBefore,
  primaryDay,
} from './courts.ts';

/** The part alone, with the federal holidays (a family other than the statewide one gives none). */
const rules = partRulesForTest('ID', idCourtsPart);

const NEVER_ROLLS_JUDICIAL =
  'Idaho Code 34-704 closes the judicial filing period on a Friday before the May primary (the third Tuesday, 15 to 21 May): before 2025 Idaho Sess. Laws ch. 113 the tenth Friday (9 to 15 March), from it the twelfth Friday (24 February to 2 March). No Idaho holiday of 73-108 falls on those Fridays: Washington’s Birthday is a Monday and no other listed day reaches them. The first day (a Monday) is not a last day under 73-109, so no section moves it.';
const NEVER_ROLLS_MAGISTRATE =
  'Idaho Code 1-2220 counts from the November general (the Tuesday from 2 to 8 November): before 2025 Idaho Sess. Laws ch. 113 the last day was 90 days before it (a Wednesday, 4 to 10 August); from it 34-1404(4) opens on the twelfth Monday (16 to 22 August) and closes on the tenth Friday (27 August to 2 September). No Idaho holiday of 73-108 falls on those days: Labor Day is the first Monday of September.';

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'id.id_court_judicial.nonpartisan',
    trackSet: ID_COURT_JUDICIAL,
    track: 'nonpartisan',
    rolled: { never: true, fields: ['closesOn'], reason: NEVER_ROLLS_JUDICIAL },
  },
  {
    id: 'id.id_court_magistrate.incumbent',
    trackSet: ID_COURT_MAGISTRATE,
    track: 'incumbent',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: NEVER_ROLLS_MAGISTRATE },
  },
];

describe('the courts part', () => {
  runStateRulesSuite({
    state: 'ID',
    rules,
    fixtures: ID_COURTS_FIXTURES,
    declaredRules,
    officialHosts: ['sos.idaho.gov', 'voteidaho.gov', 'legislature.idaho.gov'],
    // Justices and judges stand on the single nonpartisan judicial ballot (Idaho Code 34-905).
    partisanOfficeTypes: [],
    partyPrimaryExempt: false,
  });
});

type FixtureOffice = typeof SUPREME_COURT_JUSTICE;

/** A whole office ref of the part's offices, as the fragment writes them. */
function office(fixture: FixtureOffice, templateKey = fixture.templateKey): OfficeRef {
  return {
    state: 'ID',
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

const justice = office(SUPREME_COURT_JUSTICE);
const appeals = office({ ...SUPREME_COURT_JUSTICE, termYears: 6 }, 'court-of-appeals-judge');
const district = office(DISTRICT_JUDGE_4);
const magistrate = office(magistrateAda(2026, CALENDAR_2026_URL, 'AUG. 17 – 28'));
const magistrateNoCycle: OfficeRef = { ...magistrate, derivedCycle: null };

function electingYears(o: OfficeRef, from: number, to: number): number[] {
  const out: number[] = [];
  for (let year = from; year <= to; year++) {
    if (rules.contests({ office: o, year }).length > 0) {
      out.push(year);
    }
  }
  return out;
}

describe('Idaho courts part', () => {
  it('fixtures reproduce the published calendars', () => {
    expect(ID_COURTS_FIXTURES.map((f) => f.source.sha256)).toEqual([
      '51519c17fef9655106af0841da011862c82bf639a8c41bc663440c9fa6d4d4d9',
      '06f98a888a025e63948797e11b9c8c4d408ae39ba5ab4e629cd9c1cf86bf246f',
      'b99375459dc098005553bae8200d7b72d43d0213fab153ba17360c755f556cc8',
    ]);
    const [declaration] = rules.filingTracks({
      office: justice,
      contest: { date: '2024-05-21', kind: 'primary', party: null },
    });
    expect([declaration?.track, declaration?.opensOn?.value, declaration?.closesOn.value]).toEqual([
      'nonpartisan',
      '2024-03-04',
      '2024-03-15',
    ]);
    expect(declaration?.closesOn.citation.citation).toBe(
      'Idaho Code § 34-704(1) (before 2025 Idaho Sess. Laws ch. 113)',
    );
  });

  it('ids carry the family prefix', () => {
    expect(idCourtsPart.family).toBe('courts');
    expect(idCourtsPart.schedules).toEqual([
      ID_COURT_APPELLATE,
      ID_COURT_DISTRICT,
      ID_COURT_MAGISTRATE,
    ]);
    expect(idCourtsPart.trackSets).toEqual([ID_COURT_JUDICIAL, ID_COURT_MAGISTRATE]);
    // Each id is named by an entry of data/templates/id/courts.yaml: the pipeline's family test
    // (stages/pilots/id.courts.test.ts) checks that, since this package reads no file.
    for (const id of [...idCourtsPart.schedules, ...idCourtsPart.trackSets]) {
      expect(id.startsWith('id_court_')).toBe(true);
    }
  });

  it('one track of each kind', () => {
    let checked = 0;
    for (const fixture of ID_COURTS_FIXTURES) {
      for (const item of fixture.contests) {
        const o = fixtureOffice('ID', item.office, item.id);
        for (const out of rules.contests({ office: o, year: item.year })) {
          const kinds = rules
            .filingTracks({
              office: o,
              contest: { date: out.date, kind: out.kind, party: out.party },
            })
            .map((t) => t.track);
          checked += 1;
          expect(new Set(kinds).size).toBe(kinds.length);
        }
      }
      for (const item of fixture.cases) {
        const o = fixtureOffice('ID', item.office, item.id);
        const kinds = rules.filingTracks({ office: o, contest: item.contest }).map((t) => t.track);
        expect(kinds).toHaveLength(1);
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('run plans pass the shared check', () => {
    expect(idCourtsPart.runPlanOfficeTypes).toEqual(['state-appellate-judge', 'trial-judge']);
    const tracks: (TrackKind | null)[] = ['nonpartisan', 'incumbent', null];
    let checked = 0;
    for (const officeTypeId of idCourtsPart.runPlanOfficeTypes) {
      for (const track of tracks) {
        const plan = rules.runPlan(officeTypeId, track, '2026-02-23');
        if (plan !== null) {
          checked += 1;
          expect(() => {
            assertRunPlanTemplate(plan, 'ID');
          }).not.toThrow();
        }
      }
    }
    // The appellate plan (nonpartisan, null), the district judge's (nonpartisan, null) and the
    // magistrate's retention plan (incumbent).
    expect(checked).toBe(5);
    const plan = rules.runPlan('trial-judge', 'nonpartisan', '2026-02-23');
    expect(plan?.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    expect(plan?.steps.find((s) => s.id === 'pay_filing_fee')?.note?.ruleCitation).toBe(
      'Idaho Code § 34-616(4)',
    );
    const retention = rules.runPlan('trial-judge', 'incumbent', '2026-08-17');
    expect(retention?.steps.find((s) => s.id === 'prepare_declaration')?.note?.ruleCitation).toBe(
      'Idaho Code § 1-2220',
    );
    // No partisan track, no other office type, and nothing before H 278's text.
    expect(rules.runPlan('trial-judge', 'party_primary', '2026-02-23')).toBeNull();
    expect(rules.runPlan('state-appellate-judge', 'incumbent', '2026-02-23')).toBeNull();
    expect(rules.runPlan('county-commission', 'nonpartisan', '2026-02-23')).toBeNull();
    expect(rules.runPlan('trial-judge', 'nonpartisan', '2025-06-30')).toBeNull();
  });

  it('judges run nonpartisan at the primary', () => {
    const outs = rules.contests({ office: justice, year: 2026 });
    expect(outs.map((c) => [c.date, c.kind, c.party, c.electsOutright])).toEqual([
      ['2026-05-19', 'primary', null, true],
      ['2026-11-03', 'general', null, false],
    ]);
    expect(outs[1]?.dateCitation.citation).toBe('Idaho Code § 34-1217');
    const tracks = rules.filingTracks({
      office: justice,
      contest: { date: '2026-05-19', kind: 'primary', party: null },
    });
    expect(tracks.map((t) => t.track)).toEqual(['nonpartisan']);
    // The general carries the primary's two highest: no paper is filed for it, and no write-in.
    expect(
      rules.filingTracks({
        office: justice,
        contest: { date: '2026-11-03', kind: 'general', party: null },
      }),
    ).toEqual([]);
  });

  it('the petition in lieu of the fee is an alternative', () => {
    const at = { date: '2026-05-19', kind: 'primary' as const, party: null };
    const [justiceTrack] = rules.filingTracks({ office: justice, contest: at });
    expect(justiceTrack?.fee?.value).toEqual({ kind: 'fixed', cents: 30_000 });
    expect(justiceTrack?.alternatives).toEqual([
      {
        kind: 'petition_in_lieu_of_fee',
        signatures: expect.objectContaining({ value: { kind: 'fixed', count: 1000 } }),
      },
    ]);
    const [districtTrack] = rules.filingTracks({ office: district, contest: at });
    expect(districtTrack?.fee?.value).toEqual({ kind: 'fixed', cents: 15_000 });
    expect(districtTrack?.alternatives[0]?.signatures.value).toEqual({ kind: 'fixed', count: 200 });
    expect(districtTrack?.alternatives[0]?.signatures.citation.citation).toBe(
      'Idaho Code § 34-626(c)',
    );
    expect(districtTrack?.whereToFile?.value).toBe('the Secretary of State');
    expect(districtTrack?.signatures?.value).toEqual({ kind: 'none' });
    // Court of appeals judges are elected in the same method and manner as Supreme Court justices (1-2404(4)(f)).
    const [appealsTrack] = rules.filingTracks({ office: appeals, contest: at });
    expect(appealsTrack?.fee?.value).toEqual({ kind: 'fixed', cents: 30_000 });
    expect(appealsTrack?.alternatives[0]?.signatures.value).toEqual({ kind: 'fixed', count: 1000 });
  });

  it('the 2026 declaration window', () => {
    const [track] = rules.filingTracks({
      office: district,
      contest: { date: '2026-05-19', kind: 'primary', party: null },
    });
    expect([track?.opensOn?.value, track?.closesOn.value, track?.closesTime?.value]).toEqual([
      '2026-02-23',
      '2026-02-27',
      '17:00',
    ]);
    expect(track?.closesOn.citation.citation).toBe('Idaho Code § 34-704(2)');
    expect(track?.closesOn.citation.validFrom).toBe(H278_FROM);
  });

  it('the appellate courts sit every even year and the district courts every fourth', () => {
    expect(electingYears(justice, 2022, 2034)).toEqual([2022, 2024, 2026, 2028, 2030, 2032, 2034]);
    expect(electingYears(appeals, 2022, 2028)).toEqual([2022, 2024, 2026, 2028]);
    // 34-616(1): the primary of 1974 and every four years after.
    expect(electingYears(district, 2022, 2038)).toEqual([2022, 2026, 2030, 2034, 2038]);
    expect(rules.contests({ office: district, year: 2030 })[0]?.dateCitation.citation).toBe(
      'Idaho Code § 34-616(1)',
    );
    expect(primaryDay(2028)).toBe('2028-05-16');
  });

  it('a magistrate stands for retention only on its derived cycle', () => {
    expect(electingYears(magistrate, 2022, 2034)).toEqual([2022, 2026, 2030, 2034]);
    expect(electingYears(magistrateNoCycle, 2022, 2060)).toEqual([]);
    const [retention] = rules.contests({ office: magistrate, year: 2030 });
    expect([retention?.date, retention?.kind, retention?.dateCitation.citation]).toEqual([
      '2030-11-05',
      'retention',
      'Idaho Code § 1-2220',
    ]);
    const [track] = rules.filingTracks({
      office: magistrate,
      contest: { date: '2030-11-05', kind: 'retention', party: null },
    });
    // 2030: the twelfth Monday and the tenth Friday before 5 November.
    expect([track?.track, track?.opensOn?.value, track?.closesOn.value]).toEqual([
      'incumbent',
      '2030-08-19',
      '2030-08-30',
    ]);
    expect(track?.fee?.value).toEqual({ kind: 'fixed', cents: 4_000 });
    expect(track?.signatures?.value).toEqual({ kind: 'none' });
    expect(track?.whereToFile?.value).toBe('the county clerk');
    expect(
      rules.filingTracks({
        office: magistrate,
        contest: { date: '2030-05-21', kind: 'primary', party: null },
      }),
    ).toEqual([]);
  });

  it('the opening Monday falls where it falls, and a holiday on a last day moves it to the next day', () => {
    // 2034: the primary is 16 May, so the thirteenth Monday before it is Washington's Birthday
    // (20 February); 73-109 moves only a last day, so the period still opens on it.
    const [track] = rules.filingTracks({
      office: justice,
      contest: { date: '2034-05-16', kind: 'primary', party: null },
    });
    expect([track?.opensOn?.value, track?.closesOn.value]).toEqual(['2034-02-20', '2034-02-24']);
    const withHoliday = idCourtsPart.filingTracks(
      { office: district, contest: { date: '2026-05-19', kind: 'primary', party: null } },
      (year) => ({
        state: 'ID',
        year,
        holidays:
          year === 2026
            ? [
                {
                  date: '2026-02-27',
                  name: 'a test holiday',
                  citation: {
                    citation: 'Idaho Code § 73-108',
                    sourceUrl:
                      'https://legislature.idaho.gov/statutesrules/idstat/Title73/T73CH1/SECT73-108/',
                    quote: 'Holidays, within the meaning of these compiled laws, are:',
                    validFrom: FIRST_SERVED_DATE,
                    validTo: null,
                  },
                },
              ]
            : [],
      }),
    );
    // Saturday 28 February is not a holiday in Idaho, so the last day moves one day.
    expect(withHoliday.map((t) => [t.closesOn.value, t.closesOn.citation.citation])).toEqual([
      ['2026-02-28', 'Idaho Code § 73-109'],
    ]);
  });

  it('counts weekdays back from the election day', () => {
    expect(nthWeekdayBefore('2026-05-19', 1, 13)).toBe('2026-02-23');
    expect(nthWeekdayBefore('2026-05-19', 5, 12)).toBe('2026-02-27');
    expect(nthWeekdayBefore('2024-05-21', 1, 12)).toBe('2024-03-04');
    expect(nthWeekdayBefore('2024-05-21', 5, 10)).toBe('2024-03-15');
    // The anchor's own weekday is not counted.
    expect(nthWeekdayBefore('2026-05-19', 2, 1)).toBe('2026-05-12');
  });

  it('a year outside the served years, an unknown id or a contest before the text read', () => {
    expect(() => rules.contests({ office: justice, year: 2020 })).toThrow(RangeError);
    expect(() => rules.contests({ office: justice, year: 2061 })).toThrow(RangeError);
    expect(rules.contests({ office: justice, year: 2025 })).toEqual([]);
    expect(() =>
      idCourtsPart.contests(
        { office: { ...justice, schedule: 'id_other' }, year: 2024 },
        (year) => ({
          state: 'ID',
          year,
          holidays: [],
        }),
      ),
    ).toThrow(RangeError);
    expect(() =>
      idCourtsPart.filingTracks(
        {
          office: { ...justice, trackSet: 'id_other' },
          contest: { date: '2024-05-21', kind: 'primary', party: null },
        },
        (year) => ({ state: 'ID', year, holidays: [] }),
      ),
    ).toThrow(RangeError);
    expect(
      rules.filingTracks({
        office: justice,
        contest: { date: '2020-05-19', kind: 'primary', party: null },
      }),
    ).toEqual([]);
    expect(
      rules.certificationDate({
        office: justice,
        contest: { date: '2024-05-21', kind: 'primary', party: null },
      }),
    ).toBeNull();
  });
});

describe('Idaho statute pass, court rules', () => {
  // The registered module (Idaho's holidays of 73-108) on the court offices, checked against the
  // Secretary of State's calendars the fixtures record.
  const fixtureCase = (id: string) => {
    const found = ID_COURTS_FIXTURES.flatMap((f) => f.cases).find((c) => c.id === id);
    if (found === undefined) {
      throw new Error(`no fixture case ${id}`);
    }
    return found;
  };

  it('retention contests are retention', () => {
    // A magistrate whose derived cycle anchors 2026 (the 2026 calendar's magistrate filing window).
    const outs = idRules.contests({ office: magistrate, year: 2026 });
    expect(outs.map((c) => [c.date, c.kind, c.party, c.electsOutright])).toEqual([
      ['2026-11-03', 'retention', null, false],
    ]);
    const tracks = idRules.filingTracks({
      office: magistrate,
      contest: { date: '2026-11-03', kind: 'retention', party: null },
    });
    expect(
      tracks.map((t) => ({
        track: t.track,
        opensOn: t.opensOn?.value,
        closesOn: t.closesOn.value,
        closesTime: t.closesTime?.value,
      })),
    ).toEqual(fixtureCase('id-2026-magistrate-filing').expect);
    // The magistrate files the declaration to succeed himself with the county clerk (1-2220).
    expect(tracks[0]?.whereToFile?.citation.citation).toBe('Idaho Code § 1-2220');
  });

  it('no retention without an anchored year', () => {
    // No source anchors a magistrate's year but the office's own cycle (D-923): without it, none.
    for (let year = 2022; year <= 2040; year++) {
      expect(idRules.contests({ office: magistrateNoCycle, year }), String(year)).toEqual([]);
    }
    // With its cycle, the years between its four-year terms have none either.
    expect(idRules.contests({ office: magistrate, year: 2028 })).toEqual([]);
  });

  it('judicial contests follow their cycle', () => {
    // 34-616(1): district judges at the primary of 1974 and every fourth year after.
    expect(idRules.contests({ office: district, year: 2026 }).map((c) => c.kind)).toEqual([
      'primary',
      'general',
    ]);
    expect(idRules.contests({ office: district, year: 2028 })).toEqual([]);
    expect(
      idRules
        .filingTracks({
          office: district,
          contest: { date: '2026-05-19', kind: 'primary', party: null },
        })
        .map((t) => [t.track, t.opensOn?.value, t.closesOn.value]),
    ).toEqual(
      fixtureCase('id-2026-district-judge-filing').expect.map((e) => [
        e.track,
        e.opensOn,
        e.closesOn,
      ]),
    );
  });
});

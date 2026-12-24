import { countyGuide } from './candidate-guide.ts';
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  MS_COUNTIES_DECLARED_RULES,
  MS_COUNTIES_FIXTURES,
  MS_COUNTIES_STATE_TEST_CASES,
  MS_COUNTIES_STATUTE_CASES,
} from '../../__fixtures__/ms/counties/index.ts';
import {
  COMMISSIONER_DISTRICT_1,
  COMMISSIONER_DISTRICT_2,
  SHERIFF,
  SUPERVISORS,
} from '../../__fixtures__/ms/counties/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/ms/counties/offices.ts';
import {
  checkCitesStatute,
  checkCyclesPresent,
  checkMatchesCalendar,
  checkOfficialSource,
  checkPartyAndIndependent,
  checkThreeYearsAndRoll,
  checkValidFrom,
  checkZoneProof,
  fixtureOffice,
  isStatuteCase,
} from '../../testing/check-fixtures.ts';
import type { StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, RulesFixture, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  MS_COUNTY_ELECTION_COMMISSION,
  MS_COUNTY_GENERAL,
  MS_COUNTY_PARTISAN,
  MS_COUNTY_RUN_PLAN_TYPES,
  msCountiesPart,
} from './counties.ts';

// The family test runs on the federal list (README "Rules parts" item 4); the state's own holidays
// are the statewide family's.
const rules = partRulesForTest('MS', msCountiesPart);

const STATE_ONLY: ReadonlySet<string> = new Set(MS_COUNTIES_STATE_TEST_CASES);
// The published guides with the statute cases of the later cycles (D-967).
const fixtures: readonly RulesFixture[] = [
  ...MS_COUNTIES_FIXTURES,
  ...MS_COUNTIES_STATUTE_CASES,
].map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

const suite: StateSuiteInput = {
  state: 'MS',
  rules,
  fixtures,
  declaredRules: MS_COUNTIES_DECLARED_RULES,
  officialHosts: ['sos.ms.gov', 'billstatus.ls.state.ms.us'],
  partisanOfficeTypes: ['county-commission', 'sheriff'],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('MS', fixture, id);
}

function refs(contests: readonly ContestRef[]): ContestRef[] {
  return contests.map(({ date, kind, party }) => ({ date, kind, party }));
}

function tracksOf(fixture: FixtureOffice, contest: ContestRef) {
  return rules.filingTracks({ office: office(fixture, 'tracks'), contest });
}

function trackOf(fixture: FixtureOffice, contest: ContestRef, kind: TrackKind) {
  const found = tracksOf(fixture, contest).find((track) => track.track === kind);
  if (found === undefined) {
    throw new Error(`no ${kind} track for ${contest.date}`);
  }
  return found;
}

function electedYears(fixture: FixtureOffice): number[] {
  return [2023, 2024, 2025, 2026, 2027, 2028, 2029, 2030, 2031, 2032].filter(
    (year) => rules.contests({ office: office(fixture, 'years'), year }).length > 0,
  );
}

describe('Mississippi counties family rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      expect(checkMatchesCalendar(suite)).toEqual([]);
      expect(checkCitesStatute(suite)).toEqual([]);
      expect(checkValidFrom(suite)).toEqual([]);
      expect(checkOfficialSource(suite)).toEqual([]);
      expect(checkCyclesPresent(suite)).toEqual([]);
      expect(checkPartyAndIndependent(suite)).toEqual([]);
    });
    expect(await checkZoneProof(suite)).toEqual([]);
  });

  it('three years per rule, one with a roll', () => {
    expect(MS_COUNTIES_DECLARED_RULES.map((rule) => `${rule.trackSet} ${rule.track}`)).toEqual([
      `${MS_COUNTY_PARTISAN} party_primary`,
      `${MS_COUNTY_PARTISAN} independent`,
      `${MS_COUNTY_ELECTION_COMMISSION} nonpartisan`,
    ]);
    // D-969: the party and independent rules are sparse (2023 published; the 2027 and 2031 statute
    // cases make up three years) and roll on the 2031 statute case (Saturday, February 1, to
    // Monday, February 3). The election commissioners' February 1 falls where it falls
    // (23-15-213(3)): the checker walks the module to 2060 and finds it on February 1 every year,
    // Saturday 2031 among them.
    expect(MS_COUNTIES_DECLARED_RULES.map((rule) => Object.keys(rule.rolled)[0])).toEqual([
      'sparse',
      'sparse',
      'fallsWhereItFalls',
    ]);
    expect(checkThreeYearsAndRoll(suite)).toEqual([]);
    // Without the statute cases the sparse rules have one contest year, and the checker says so.
    const publishedOnly = checkThreeYearsAndRoll({
      ...suite,
      fixtures: MS_COUNTIES_FIXTURES,
    }).map((p) => p.where);
    expect(publishedOnly).toContain('ms.ms_county_partisan.party_primary');
    expect(publishedOnly).toContain('ms.ms_county_partisan.independent');
    expect(publishedOnly).not.toContain('ms.ms_county_election_commission.nonpartisan');
  });

  it('the statute cases are the sections worked by hand', () => {
    // D-967: the cycles after the last published guide, apart from the published fixtures.
    const ids = MS_COUNTIES_STATUTE_CASES.flatMap((f) => f.cases.map((c) => c.id));
    expect(ids).toEqual([
      'ms-2027-statute-primary-sheriff',
      'ms-2027-statute-general-sheriff',
      'ms-2031-statute-primary-sheriff',
      'ms-2031-statute-general-sheriff',
      'ms-2027-statute-general-election-commissioner-district-2',
    ]);
    const published = MS_COUNTIES_FIXTURES.flatMap((f) => f.cases.map((c) => c.id));
    expect(ids.filter((id) => published.includes(id))).toEqual([]);
    // Every statute case is marked; no published case is.
    expect(MS_COUNTIES_STATUTE_CASES.every((f) => f.cases.every(isStatuteCase))).toBe(true);
    expect(MS_COUNTIES_FIXTURES.some((f) => f.cases.some(isStatuteCase))).toBe(false);
    // Saturday, February 1, 2031: 23-15-299(2) moves the party and independent deadline to Monday,
    // February 3; 23-15-213(3) leaves the commissioners' petition on the Saturday.
    const primary2031: ContestRef = { date: '2031-08-05', kind: 'primary', party: 'republican' };
    expect(trackOf(SUPERVISORS, primary2031, 'party_primary').closesOn.value).toBe('2031-02-03');
    const general2031: ContestRef = { date: '2031-11-04', kind: 'general', party: null };
    const independent = trackOf(SUPERVISORS, general2031, 'independent');
    expect([independent.closesOn.value, independent.petitionDue?.value]).toEqual([
      '2031-02-03',
      '2031-02-03',
    ]);
    // The roll case: Sunday, February 1, 2043 to Monday, February 2.
    const primary2043: ContestRef = { date: '2043-08-04', kind: 'primary', party: 'democratic' };
    expect(trackOf(SHERIFF, primary2043, 'party_primary').closesOn.value).toBe('2043-02-02');
  });

  it('uses the published first qualifying day for 2027 county candidates only', () => {
    const primary: ContestRef = { date: '2027-08-03', kind: 'primary', party: 'democratic' };
    const general: ContestRef = { date: '2027-11-02', kind: 'general', party: null };
    for (const office of [SHERIFF, SUPERVISORS]) {
      const party = trackOf(office, primary, 'party_primary');
      const independent = trackOf(office, general, 'independent');
      for (const track of [party, independent]) {
        expect(track.opensOn).toMatchObject({
          value: '2027-01-04',
          citation: {
            quote: expect.stringContaining('County and County District Offices'),
            validTo: '2027-12-31',
          },
        });
        expect(track.closesOn.value).toBe('2027-02-01');
        expect(track.closesOn.citation.quote).toContain(
          'FEBRUARY 1st Qualifying Deadline, 5:00 p.m.',
        );
        expect(track.closesTime?.citation).toEqual(track.closesOn.citation);
        expect(track.whereToFile?.citation.quote).toContain('Circuit Clerk');
        expect(track.whereToFile?.citation.citation).toContain('23-15-299');
        expect(track.fee?.citation.quote).toContain('$100 qualifying fee');
        expect(track.fee?.value).toEqual({ kind: 'fixed', cents: 10000 });
      }
      expect(independent.petitionDue?.value).toBe('2027-02-01');
      expect(party.petitionDue).toBeNull();
    }
    expect(trackOf(COMMISSIONER_DISTRICT_2, general, 'nonpartisan').opensOn).toMatchObject({
      kind: 'not_set_by_law',
      value: null,
    });
    expect(trackOf(SHERIFF, { ...general, date: '2031-11-04' }, 'independent').opensOn?.value).toBe(
      '2031-01-01',
    );
  });

  it.each([
    ['board-of-supervisors', 'county-commission', 'Supervisor', 15],
    ['chancery-clerk', 'county-row-other', 'Chancery Clerk', 50],
    ['circuit-clerk', 'county-row-other', 'Circuit Clerk', 50],
    ['coroner', 'county-row-other', 'Coroner', 50],
    ['sheriff', 'sheriff', 'Sheriff', 50],
    ['surveyor', 'county-row-other', 'Surveyor', 50],
    ['tax-assessor', 'county-assessor', 'Tax Assessor', 50],
  ] as const)(
    'requires the complete SOS row for %s',
    (templateKey, officeTypeId, heading, count) => {
      const testOffice = { ...SHERIFF, templateKey, officeTypeId };
      const general: ContestRef = { date: '2027-11-02', kind: 'general', party: null };
      const track = trackOf(testOffice, general, 'independent');
      const quote = track.fee?.citation.quote;
      expect(quote?.startsWith(heading + ' Link')).toBe(true);
      expect(quote).toContain('not less than ' + String(count) + ' qualified electors');
      expect(quote).toContain('$100 qualifying fee to the county via the Circuit Clerk.');
      expect(track.signatures?.citation.quote).toBe(quote);
      expect(track.whereToFile?.citation.quote).toBe(quote);
      expect(track.fee?.citation.validTo).toBe('2027-12-31');
      const party = trackOf(
        testOffice,
        { date: '2027-08-03', kind: 'primary', party: 'republican' },
        'party_primary',
      );
      expect(party.fee?.citation.quote).not.toContain('Independent Candidates');
      expect(party.fee?.citation.quote).toContain('appropriate county party executive committee');
      expect(party.signatures?.value).toEqual({ kind: 'none' });
    },
  );

  it('keeps unsupported rows, amounts and other cycles separate from the reviewed guide', () => {
    const general: ContestRef = { date: '2027-11-02', kind: 'general', party: null };
    const missed = trackOf({ ...SHERIFF, templateKey: 'county-other' }, general, 'independent');
    expect(missed.fee?.citation.sourceUrl).toContain('billstatus');
    const ref = office(SHERIFF, 'sheriff');
    for (const invalid of [
      { ...missed, fee: null },
      { ...missed, signatures: null },
      { ...missed, whereToFile: null },
      { ...missed, opensOn: null },
    ])
      expect(countyGuide(ref, invalid)).toBe(invalid);
    expect(countyGuide({ ...ref, officeTypeId: 'county-row-other' }, missed)).toBe(missed);
    expect(countyGuide({ ...ref, state: 'AL' }, missed)).toBe(missed);
    expect(countyGuide(office(SUPERVISORS, 'supervisor'), missed)).toBe(missed);
    expect(
      trackOf(SHERIFF, { ...general, date: '2031-11-04' }, 'independent').fee?.citation.sourceUrl,
    ).toContain('billstatus');
  });
  it("constables pay the surveyors' fee and file the 15-signer county district petition as independents", () => {
    const constable = { ...SHERIFF, templateKey: 'constables', officeTypeId: 'county-row-other' };
    const primary2027: ContestRef = { date: '2027-08-03', kind: 'primary', party: 'democratic' };
    const party = trackOf(constable, primary2027, 'party_primary');
    expect(party.fee?.value).toEqual({ kind: 'fixed', cents: 10_000 });
    expect(party.fee?.citation.citation).toBe('Miss. Code Ann. § 23-15-297(1)(f)');
    expect(party.fee?.citation.quote).toContain('constable');
    const general2027: ContestRef = { date: '2027-11-02', kind: 'general', party: null };
    const independent = trackOf(constable, general2027, 'independent');
    expect(independent.closesOn.value).toBe('2027-02-01');
    expect(independent.fee?.citation.citation).toBe('Miss. Code Ann. § 23-15-297(3)(e)');
    expect(independent.signatures?.value).toEqual({ kind: 'fixed', count: 15 });
    expect(independent.petitionDue?.value).toBe('2027-02-01');
  });

  it('ids carry the family prefix', () => {
    expect(msCountiesPart.family).toBe('counties');
    for (const id of [...msCountiesPart.schedules, ...msCountiesPart.trackSets]) {
      expect(id.startsWith('ms_county_'), id).toBe(true);
    }
    // That each id is named by an entry of the fragment is checked by the pipeline's family test,
    // which reads the fragment (this package reads no file).
    expect(msCountiesPart.trackSets).toEqual([MS_COUNTY_PARTISAN, MS_COUNTY_ELECTION_COMMISSION]);
  });

  it('one track of each kind', () => {
    for (const fixture of MS_COUNTIES_FIXTURES) {
      for (const contest of fixture.contests) {
        // The federal holiday list starts in 2021; the 2019 cycle runs in the state test.
        for (const year of [contest.year].filter((y) => y >= 2021)) {
          const ref = office(contest.office, contest.id);
          for (const out of rules.contests({ office: ref, year })) {
            const kinds = rules.filingTracks({ office: ref, contest: out }).map((t) => t.track);
            expect(new Set(kinds).size, `${contest.id} ${out.date}`).toBe(kinds.length);
          }
        }
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(msCountiesPart.runPlanOfficeTypes).toEqual(MS_COUNTY_RUN_PLAN_TYPES);
    for (const officeTypeId of MS_COUNTY_RUN_PLAN_TYPES) {
      const filers: readonly TrackKind[] =
        officeTypeId === 'county-clerk' ? ['nonpartisan'] : ['party_primary', 'independent'];
      for (const filer of filers) {
        for (const on of ['2019-01-15', '2023-01-15', '2026-12-15'] as const) {
          const template = msCountiesPart.runPlan(officeTypeId, filer, on);
          if (officeTypeId === 'county-clerk' && on < '2023-01-01') {
            expect(template).toBeNull();
            continue;
          }
          if (template === null) {
            throw new Error(`no ${filer} run plan for ${officeTypeId} on ${on}`);
          }
          expect(() => {
            assertRunPlanTemplate(template, 'MS');
          }).not.toThrow();
          expect(template.steps.map((s) => s.id)).toEqual([
            'check_eligibility',
            'choose_ballot_line',
            'collect_signatures',
            'prepare_declaration',
            'pay_filing_fee',
            'file_paperwork',
            'confirm_on_ballot',
          ]);
          expect(template.steps.map((s) => s.anchor)).toEqual([
            null,
            null,
            'petition_due',
            'closes_on',
            'closes_on',
            'closes_on',
            null,
          ]);
        }
      }
    }
    expect(msCountiesPart.runPlan('county-commission', 'nonpartisan', '2027-01-15')).toBeNull();
    expect(msCountiesPart.runPlan('county-clerk', 'party_primary', '2027-01-15')).toBeNull();
    expect(msCountiesPart.runPlan('district-attorney', 'party_primary', '2027-01-15')).toBeNull();
    expect(msCountiesPart.runPlan('sheriff', null, '2027-01-15')).toBeNull();
  });

  it('the 2027 cycle has its primaries, second primaries and general', () => {
    // 23-15-191 (four weeks from January 1, 2025); no section read requires a majority of a county
    // officer at the general election, so there is no general runoff.
    const supervisors = rules.contests({ office: office(SUPERVISORS, 'y'), year: 2027 });
    expect(refs(supervisors)).toEqual([
      { date: '2027-08-03', kind: 'primary', party: 'democratic' },
      { date: '2027-08-03', kind: 'primary', party: 'republican' },
      { date: '2027-08-31', kind: 'primary_runoff', party: 'democratic' },
      { date: '2027-08-31', kind: 'primary_runoff', party: 'republican' },
      { date: '2027-11-02', kind: 'general', party: null },
    ]);
    expect(supervisors[2]?.dateCitation.citation).toBe('Miss. Code Ann. § 23-15-191');
    expect(supervisors[4]?.dateCitation.citation).toContain('Miss. Const. art. 12, § 252');
    expect(supervisors[4]?.dateCitation.quote).toContain('2nd General Election Day');
    expect(supervisors[0]?.dateCitation.quote).toContain('3rd Primary Election Day');
    // The commissioners' runoff of 23-15-213(4).
    const commission = rules.contests({ office: office(COMMISSIONER_DISTRICT_2, 'c'), year: 2027 });
    expect(refs(commission)).toEqual([
      { date: '2027-11-02', kind: 'general', party: null },
      { date: '2027-11-30', kind: 'general_runoff', party: null },
    ]);
  });

  it('runoffs have no filing tracks', () => {
    const [, , primaryRunoff] = rules.contests({ office: office(SHERIFF, 'r'), year: 2027 });
    const [, generalRunoff] = rules.contests({
      office: office(COMMISSIONER_DISTRICT_2, 'r'),
      year: 2027,
    });
    if (primaryRunoff === undefined || generalRunoff === undefined) {
      throw new Error('no 2027 runoff');
    }
    expect(primaryRunoff.kind).toBe('primary_runoff');
    expect(tracksOf(SHERIFF, primaryRunoff)).toEqual([]);
    expect(generalRunoff.kind).toBe('general_runoff');
    expect(tracksOf(COMMISSIONER_DISTRICT_2, generalRunoff)).toEqual([]);
  });

  it('qualifying comes from the code', () => {
    const primary2023: ContestRef = { date: '2023-08-08', kind: 'primary', party: 'republican' };
    const party = trackOf(SUPERVISORS, primary2023, 'party_primary');
    expect(party.closesOn.value).toBe('2023-02-01');
    expect(party.closesOn.citation.citation).toBe('Miss. Code Ann. § 23-15-299(2)(a)');
    expect(party.opensOn?.value).toBe('2023-01-01');
    expect(party.closesTime?.value).toBe('17:00');
    expect(party.whereToFile?.value).toBe(
      "the circuit clerk of the candidate's county of residence",
    );
    // Before Laws 2021, H.B. 1048: March 1. The federal list starts in 2021, so this case runs on
    // a test-only calendar with no holidays: March 1, 2019 was a Friday, which no holiday moves.
    const noHolidays = partRulesForTest('MS', msCountiesPart, (year) => ({
      state: 'MS',
      year,
      holidays: [],
    }));
    const primary2019: ContestRef = { date: '2019-08-06', kind: 'primary', party: 'democratic' };
    const march = noHolidays
      .filingTracks({ office: office(SHERIFF, '2019'), contest: primary2019 })
      .find((t) => t.track === 'party_primary');
    expect(march?.closesOn.value).toBe('2019-03-01');
    expect(march?.closesOn.citation.citation).toContain('before Laws 2021, H.B. 1048');
    // February 1, 2031 is a Saturday: the county deadline moves to Monday, February 3; the
    // commissioners' petition stays on February 1.
    const primary2031: ContestRef = { date: '2031-08-05', kind: 'primary', party: 'democratic' };
    expect(trackOf(SHERIFF, primary2031, 'party_primary').closesOn.value).toBe('2031-02-03');
    const general2031: ContestRef = { date: '2031-11-04', kind: 'general', party: null };
    expect(trackOf(COMMISSIONER_DISTRICT_2, general2031, 'nonpartisan').closesOn.value).toBe(
      '2031-02-01',
    );
  });

  it('independent petitions count the district or the county', () => {
    const general2027: ContestRef = { date: '2027-11-02', kind: 'general', party: null };
    const supervisor = trackOf(SUPERVISORS, general2027, 'independent');
    expect(supervisor.signatures?.value).toEqual({ kind: 'fixed', count: 15 });
    expect(supervisor.signatures?.citation.citation).toContain('Miss. Code Ann. § 23-15-359(1)(g)');
    expect(supervisor.signatures?.citation.quote).toContain(
      '15 qualified electors of the district',
    );
    expect(supervisor.petitionDue?.value).toBe('2027-02-01');
    expect(supervisor.petitionDue?.citation.citation).toBe('Miss. Code Ann. § 23-15-359(4)');
    expect(trackOf(SHERIFF, general2027, 'independent').signatures?.value).toEqual({
      kind: 'fixed',
      count: 50,
    });
    // 2023: the same counts, in the text Laws 2024, H.B. 1035 amended ((g) then named the justice
    // court districts too).
    const general2023: ContestRef = { date: '2023-11-07', kind: 'general', party: null };
    const sheriff2023 = trackOf(SHERIFF, general2023, 'independent');
    expect(sheriff2023.signatures?.value).toEqual({ kind: 'fixed', count: 50 });
    expect(sheriff2023.signatures?.citation.citation).toBe(
      'Miss. Code Ann. § 23-15-359(1)(f) (before Laws 2024, H.B. 1035)',
    );
    expect(sheriff2023.petitionDue?.value).toBe('2023-02-01');
    const supervisor2023 = trackOf(SUPERVISORS, general2023, 'independent');
    expect(supervisor2023.signatures?.value).toEqual({ kind: 'fixed', count: 15 });
    expect(supervisor2023.signatures?.citation.quote).toContain('or justice court district');
    // The election commissioners file a petition of fifty signers and no independent track.
    const commission = trackOf(COMMISSIONER_DISTRICT_2, general2027, 'nonpartisan');
    expect(commission.signatures?.value).toEqual({ kind: 'fixed', count: 50 });
  });

  it('the qualifying fee is one hundred dollars for every county officer', () => {
    // 23-15-297(1)(e) and (3)(d) as Laws 2022, S.B. 2358 sets them out; (1)(f) and (3)(e) for the
    // surveyor and the coroner, as Laws 2024, H.B. 1035 left them.
    const primary2027: ContestRef = { date: '2027-08-03', kind: 'primary', party: 'republican' };
    const general2027: ContestRef = { date: '2027-11-02', kind: 'general', party: null };
    const hundred = { kind: 'fixed', cents: 10_000 };
    const party = trackOf(SUPERVISORS, primary2027, 'party_primary').fee;
    expect(party?.value).toEqual(hundred);
    expect(party?.citation.citation).toBe(
      'Miss. Code Ann. § 23-15-297(1)(e) (Mississippi Secretary of State, Candidate Qualifying Forms)',
    );
    const independent = trackOf(SHERIFF, general2027, 'independent').fee;
    expect(independent?.value).toEqual(hundred);
    expect(independent?.citation.citation).toBe(
      'Miss. Code Ann. § 23-15-297(3)(d) (Mississippi Secretary of State, Candidate Qualifying Forms)',
    );
    const coroner = { ...SHERIFF, templateKey: 'coroner', officeTypeId: 'county-row-other' };
    const coronerParty = trackOf(coroner, primary2027, 'party_primary').fee;
    expect(coronerParty?.value).toEqual(hundred);
    expect(coronerParty?.citation.citation).toBe(
      'Miss. Code Ann. § 23-15-297(1)(f) (Mississippi Secretary of State, Candidate Qualifying Forms)',
    );
    expect(coronerParty?.citation.quote).not.toContain('justice court judge');
    // 2023, before H.B. 1035: the surveyors' paragraph still named the justice court judges.
    const primary2023: ContestRef = { date: '2023-08-08', kind: 'primary', party: 'democratic' };
    const surveyor = { ...SHERIFF, templateKey: 'surveyor', officeTypeId: 'county-row-other' };
    const surveyor2023 = trackOf(surveyor, primary2023, 'party_primary').fee;
    expect(surveyor2023?.value).toEqual(hundred);
    expect(surveyor2023?.citation.quote).toContain('justice court judge');
    // County election commissioners qualify by petition with no qualifying fee.
    const commission = trackOf(COMMISSIONER_DISTRICT_2, general2027, 'nonpartisan');
    expect(commission.fee?.value).toEqual({ kind: 'none' });
    expect(commission.fee?.citation.citation).toBe('Miss. Code Ann. § 23-15-213(3)');
  });

  it('results are certified within ten days', () => {
    // 23-15-597 and 23-15-599 (primaries), 23-15-601 and 23-15-603 (generals), as the County
    // Elections Handbook states them.
    const certify = (fixture: FixtureOffice, contest: ContestRef) =>
      rules.certificationDate({ office: office(fixture, 'cert'), contest });
    const primary = certify(SHERIFF, { date: '2027-08-03', kind: 'primary', party: 'democratic' });
    expect(primary?.value).toBe('2027-08-13');
    expect(primary?.citation.citation).toBe('Miss. Code Ann. §§ 23-15-597, 23-15-599');
    expect(
      certify(SHERIFF, { date: '2027-08-31', kind: 'primary_runoff', party: 'democratic' })?.value,
    ).toBe('2027-09-10');
    const general = certify(SUPERVISORS, { date: '2027-11-02', kind: 'general', party: null });
    expect(general?.value).toBe('2027-11-12');
    expect(general?.citation.citation).toBe('Miss. Code Ann. §§ 23-15-601, 23-15-603');
    expect(
      certify(COMMISSIONER_DISTRICT_2, { date: '2027-11-30', kind: 'general_runoff', party: null })
        ?.value,
    ).toBe('2027-12-10');
    expect(certify(SHERIFF, { date: '2019-11-05', kind: 'general', party: null })).toBeNull();
  });

  it('election commissioners are elected by district in alternate years', () => {
    expect(electedYears(COMMISSIONER_DISTRICT_1)).toEqual([2024, 2028, 2032]);
    expect(electedYears(COMMISSIONER_DISTRICT_2)).toEqual([2023, 2027, 2031]);
    expect(electedYears(SHERIFF)).toEqual([2023, 2027, 2031]);
    expect(() => rules.contests({ office: office(SHERIFF, 'early'), year: 2018 })).toThrow(
      RangeError,
    );
    expect(() =>
      rules.contests({ office: office(COMMISSIONER_DISTRICT_1, 'early'), year: 2020 }),
    ).toThrow(RangeError);
  });

  it('county pay by class', () => {
    const sheriff = (population: number | null): OfficeRef => ({
      ...office(SHERIFF, 'pay'),
      population,
    });
    // 25-3-25(1): Hinds County (more than 100,000) and Issaquena County (not more than 12,500).
    expect(rules.countyPay({ office: sheriff(211_975), year: 2027 })?.value).toEqual({
      amountCents: 10_400_000,
      period: 'year',
    });
    const small = rules.countyPay({ office: sheriff(1_295), year: 2027 });
    expect(small?.value).toEqual({ amountCents: 8_000_000, period: 'year' });
    expect(small?.citation.citation).toBe('Miss. Code Ann. § 25-3-25(1)(e)');
    expect(rules.countyPay({ office: sheriff(30_000), year: 2027 })?.value.amountCents).toBe(
      8_500_000,
    );
    expect(rules.countyPay({ office: sheriff(null), year: 2027 })).toBeNull();
    // Supervisors' salaries follow assessed valuation, which the rules are not given.
    expect(rules.countyPay({ office: office(SUPERVISORS, 'pay'), year: 2027 })).toBeNull();
  });

  it('unknown ids throw', () => {
    const other = { ...office(SHERIFF, 'x'), schedule: 'ms_other', trackSet: 'ms_other' };
    const federal = (year: number) => rules.holidays(year);
    expect(() => msCountiesPart.contests({ office: other, year: 2027 }, federal)).toThrow(
      RangeError,
    );
    const contest: ContestRef = { date: '2027-11-02', kind: 'general', party: null };
    expect(() => msCountiesPart.filingTracks({ office: other, contest }, federal)).toThrow(
      RangeError,
    );
    expect(msCountiesPart.schedules).toEqual([MS_COUNTY_GENERAL, MS_COUNTY_ELECTION_COMMISSION]);
  });
});

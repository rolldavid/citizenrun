import { describe, expect, it } from 'vitest';
import { fixture as RETENTION_FIXTURE } from '../../__fixtures__/nm/courts/2026-retention.fixtures.ts';
import { NM_COURTS_FIXTURES } from '../../__fixtures__/nm/courts/index.ts';
import {
  COURT_OF_APPEALS,
  DISTRICT_COURT_FIRST,
  MAGISTRATE_SANTA_FE,
  METROPOLITAN_COURT,
  MUNICIPAL_LOCAL_2025,
  MUNICIPAL_LOCAL_2027,
  MUNICIPAL_LOCAL_EVERY,
  MUNICIPAL_LOS_ALAMOS,
  MUNICIPAL_OFFICER_2026,
  PROBATE_SANTA_FE,
} from '../../__fixtures__/nm/courts/offices.ts';
import { federalHolidays } from '../../dates.ts';
import type { HolidayCalendar } from '../../dates.ts';
import { evaluateSignatures } from '../../evaluate.ts';
import { fixtureOffice, runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  ELECTION_CHANGES_2023,
  FIRST_SERVED_DATE,
  NM_COURT_COUNTY_MUNICIPAL,
  NM_COURT_JUDICIAL,
  NM_COURT_MAGISTRATE,
  NM_COURT_MUNI_LOCAL,
  NM_COURT_MUNI_LOCAL_2025,
  NM_COURT_MUNI_LOCAL_2027,
  NM_COURT_MUNI_LOCAL_FILING,
  NM_COURT_MUNI_OFFICER_2026,
  NM_COURT_MUNI_OFFICER_FILING,
  NM_COURT_MUNI_UNANCHORED,
  NM_COURT_PARTISAN,
  NM_COURT_PROBATE,
  isGovernorYear,
  localElectionDay,
  officerElectionDay,
  nmCourtsPart,
  primaryDay,
  primaryParties,
} from './courts.ts';

/**
 * The part alone, with the federal holidays (a family other than the statewide one gives none). The
 * federal list starts in 2020, and the roll proof of the 2020 cases reads the holidays of the year
 * before as well: a year the list does not serve has none here, which cannot move a filing day of
 * February to July. The state test runs the same cases with the state's holidays.
 */
function federalOrNone(year: number): HolidayCalendar {
  try {
    return { state: 'NM', year, holidays: federalHolidays(year) };
  } catch (error) {
    if (error instanceof RangeError) {
      return { state: 'NM', year, holidays: [] };
    }
    throw error;
  }
}
const rules = partRulesForTest('NM', nmCourtsPart, federalOrNone);

const TUESDAYS =
  'NMSA 1978, §§ 1-8-26 and 1-8-36.1(C) fix the filing days on the first Tuesday in February, the second and the third Tuesdays in March (1 to 7 February, 8 to 21 March), and § 1-1-22 keeps a deadline expressed as a day of the week on that day; no holiday falls on those Tuesdays';
const THURSDAY =
  'NMSA 1978, §§ 1-8-52(A), 1-8-66(A) and 1-26-2(C) fix the filing day on the twenty-third day after the primary, the first Tuesday after the first Monday in June (2 to 8 June): a Thursday from 25 June to 1 July, on which no holiday falls';

const LOCAL_TUESDAYS =
  'NMSA 1978, §§ 1-22-7(A) and 1-22-8.1(C) fix the filing days on the seventieth and the sixty-third day before the regular local election, the first Tuesday after the first Monday in November (2 to 8 November): Tuesdays from 24 to 30 August and from 31 August to 6 September, on which no holiday falls';
const OFFICER_TUESDAYS =
  'NMSA 1978, § 1-22-3.1(E)(3) and (4) fix the filing days on the fifty-sixth and the forty-ninth day before the municipal officer election, the first Tuesday in March (1 to 7 March): Tuesdays from 4 to 10 January and from 11 to 17 January, on which no holiday falls';

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'nm.nm_court_muni_local_filing.nonpartisan',
    trackSet: NM_COURT_MUNI_LOCAL_FILING,
    track: 'nonpartisan',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: LOCAL_TUESDAYS },
  },
  {
    id: 'nm.nm_court_muni_local_filing.write_in',
    trackSet: NM_COURT_MUNI_LOCAL_FILING,
    track: 'write_in',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: LOCAL_TUESDAYS },
  },
  {
    id: 'nm.nm_court_muni_officer_filing.nonpartisan',
    trackSet: NM_COURT_MUNI_OFFICER_FILING,
    track: 'nonpartisan',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: OFFICER_TUESDAYS },
  },
  {
    id: 'nm.nm_court_muni_officer_filing.write_in',
    trackSet: NM_COURT_MUNI_OFFICER_FILING,
    track: 'write_in',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: OFFICER_TUESDAYS },
  },
  {
    id: 'nm.nm_court_partisan.party_primary',
    trackSet: NM_COURT_PARTISAN,
    track: 'party_primary',
    rolled: { never: true, fields: ['opensOn', 'closesOn', 'petitionDue'], reason: TUESDAYS },
  },
  {
    id: 'nm.nm_court_partisan.write_in',
    trackSet: NM_COURT_PARTISAN,
    track: 'write_in',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: `${TUESDAYS}; ${THURSDAY}` },
  },
  {
    id: 'nm.nm_court_partisan.independent',
    trackSet: NM_COURT_PARTISAN,
    track: 'independent',
    rolled: { never: true, fields: ['opensOn', 'closesOn', 'petitionDue'], reason: THURSDAY },
  },
  {
    id: 'nm.nm_court_partisan.incumbent',
    trackSet: NM_COURT_PARTISAN,
    track: 'incumbent',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: THURSDAY },
  },
];

describe('the courts part', () => {
  runStateRulesSuite({
    state: 'NM',
    rules,
    fixtures: NM_COURTS_FIXTURES,
    declaredRules,
    officialHosts: [
      'sos.nm.gov',
      'santafecountynm.gov',
      'nmonesource.com',
      'taosnm.gov',
      'rrnm.gov',
    ],
    // Every judge is nominated at a party primary or files as an independent (§§ 1-8-21, 1-8-52).
    partisanOfficeTypes: ['state-appellate-judge', 'trial-judge'],
    partyPrimaryExempt: false,
  });
});

/** A whole office ref of the part's offices, as the fragment writes them. */
function office(fixture: typeof COURT_OF_APPEALS, templateKey = fixture.templateKey): OfficeRef {
  return fixtureOffice('NM', { ...fixture, templateKey }, templateKey);
}

const appeals = office(COURT_OF_APPEALS);
const supreme = office(COURT_OF_APPEALS, 'supreme-court');
const firstDistrict = office(DISTRICT_COURT_FIRST);
const secondDistrict = office(DISTRICT_COURT_FIRST, 'district-court-2');
const metro = office(METROPOLITAN_COURT);
const magistrate = office(MAGISTRATE_SANTA_FE);
const probate = office(PROBATE_SANTA_FE);

function tracks(ref: OfficeRef, contest: ContestRef) {
  return rules.filingTracks({ office: ref, contest });
}

const COUNTY_CLERK = 'the county clerk of the county in which the candidate resides';
const PRIMARY_2028: ContestRef = { date: '2028-06-06', kind: 'primary', party: 'democratic' };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

describe('New Mexico courts part', () => {
  it('fixtures reproduce the published calendars', () => {
    expect(
      NM_COURTS_FIXTURES.map((f) => [new URL(f.source.url).hostname, f.source.sha256]),
    ).toEqual([
      ['www.taosnm.gov', 'b9e149585d4f5cdfc5eba0656802839809005341de6845bc0d9e5a5752a0b6e3'],
      [
        'www.santafecountynm.gov',
        '96cd04f7fcfa908dd14248f1c5e59272b1f24e936ef8c3050e767e2f30fa834e',
      ],
      ['www.sos.nm.gov', '336a2aca863a9132a695c8faf7b5ef96c724f5579e200d8105e8c168988ab37e'],
      ['www.sos.nm.gov', '150f3706201e20eec83f697c867f5aae306c2cf513baaedc7c344b237ca885d3'],
      ['www.taosnm.gov', '69fc73135c925749d69192aab93380a8f2ee3e43f287a4605f3231429a9504fb'],
      ['www.taosnm.gov', '15563ac313033bc1be9d80e6dfede8bd749ffe618ccddaff6e8cac51ad00bd06'],
      [
        'www.santafecountynm.gov',
        'd59f5749996b2bee0d4fcfbbf2aab10770a6f210563bd1f5e4c7dc13e314a89a',
      ],
      [
        'www.santafecountynm.gov',
        'fc3407df3dca5be76a7b657dbcdb16e55b212b7f98c63ab208e6e7c0285366f8',
      ],
      ['www.sos.nm.gov', '6171458844e1099b982cbce356c5acb6d0b079b41411b6cd8de3e3818f04b954'],
      ['www.sos.nm.gov', 'a0efc2d279ebb3414ab92afee77e8e583c2cc3302026fbfc8ed5ea65ae492cc4'],
      ['rrnm.gov', 'a087cbabb692263f1365ab820347aee2506c24a57bbb794e15110f3197485483'],
      ['www.sos.nm.gov', 'a2930bb60f45fe7cc5422d898bf9fcf3b1d81f30c4c9f682ff6d8649448b3787'],
    ]);
  });

  it('ids carry the family prefix', () => {
    expect(nmCourtsPart.family).toBe('courts');
    expect(nmCourtsPart.schedules).toEqual([
      NM_COURT_JUDICIAL,
      NM_COURT_MAGISTRATE,
      NM_COURT_PROBATE,
      NM_COURT_COUNTY_MUNICIPAL,
      NM_COURT_MUNI_LOCAL,
      NM_COURT_MUNI_LOCAL_2025,
      NM_COURT_MUNI_LOCAL_2027,
      NM_COURT_MUNI_OFFICER_2026,
      NM_COURT_MUNI_UNANCHORED,
    ]);
    expect(nmCourtsPart.trackSets).toEqual([
      NM_COURT_PARTISAN,
      NM_COURT_MUNI_LOCAL_FILING,
      NM_COURT_MUNI_OFFICER_FILING,
    ]);
    // Each id is named by an entry of data/templates/nm/courts.yaml: the pipeline's family test
    // (stages/pilots/nm.courts.test.ts) checks that, since this package reads no template.
    for (const id of [...nmCourtsPart.schedules, ...nmCourtsPart.trackSets]) {
      expect(id.startsWith('nm_court_')).toBe(true);
      if (id === NM_COURT_MUNI_UNANCHORED) {
        continue; // it gives no contest, so no published date can be a fixture of it
      }
      expect(
        NM_COURTS_FIXTURES.some((f) =>
          [...f.contests, ...f.cases].some(
            (c) => c.office.schedule === id || c.office.trackSet === id,
          ),
        ),
        id,
      ).toBe(true);
    }
  });

  it('one track of each kind', () => {
    let checked = 0;
    for (const fixture of NM_COURTS_FIXTURES) {
      for (const item of fixture.contests) {
        const ref = fixtureOffice('NM', item.office, item.id);
        for (const out of rules.contests({ office: ref, year: item.year })) {
          const kinds = tracks(ref, out).map((t) => t.track);
          expect(new Set(kinds).size).toBe(kinds.length);
          checked += 1;
        }
      }
      for (const item of fixture.cases) {
        const ref = fixtureOffice('NM', item.office, item.id);
        const kinds = tracks(ref, item.contest).map((t) => t.track);
        expect(new Set(kinds).size).toBe(kinds.length);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(30);
  });

  it('run plans pass the shared check', () => {
    expect(nmCourtsPart.runPlanOfficeTypes).toEqual(['state-appellate-judge', 'trial-judge']);
    const kinds: (TrackKind | null)[] = [
      'party_primary',
      'independent',
      'nonpartisan',
      'write_in',
      'incumbent',
      null,
    ];
    let checked = 0;
    for (const officeTypeId of nmCourtsPart.runPlanOfficeTypes) {
      for (const track of kinds) {
        const plan = rules.runPlan(officeTypeId, track, '2026-01-15');
        if (plan !== null) {
          checked += 1;
          expect(() => {
            assertRunPlanTemplate(plan, 'NM');
          }).not.toThrow();
        }
      }
    }
    expect(checked).toBe(9);
    expect(rules.runPlan('trial-judge', 'party_primary', '2019-12-31')).toBeNull();
    expect(rules.runPlan('county-commission', 'party_primary', '2026-01-15')).toBeNull();
    expect(rules.runPlan('trial-judge', 'write_in', '2026-01-15')).toBeNull();
    expect(rules.runPlan('state-appellate-judge', 'nonpartisan', '2026-01-15')).toBeNull();
    const municipal = rules.runPlan('trial-judge', 'nonpartisan', '2026-01-15');
    expect(municipal?.steps.find((s) => s.id === 'prepare_declaration')?.note?.ruleCitation).toBe(
      'NMSA 1978, § 35-14-4(A)',
    );
  });

  it('run plan for a party-primary filer', () => {
    const plan = rules.runPlan('state-appellate-judge', 'party_primary', '2026-01-15');
    expect(plan).not.toBeNull();
    if (plan === null) {
      return;
    }
    assertRunPlanTemplate(plan, 'NM');
    expect(plan.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
      ['check_eligibility', 'always', null, []],
      ['choose_ballot_line', 'partisan', null, []],
      ['collect_signatures', 'signatures', 'petition_due', ['petition']],
      ['prepare_declaration', 'always', 'closes_on', ['declaration']],
      ['pay_filing_fee', 'fee', 'closes_on', []],
      ['file_paperwork', 'always', 'closes_on', []],
      ['confirm_on_ballot', 'always', null, []],
    ]);
    expect(plan.steps.map((s) => s.note?.ruleCitation ?? null)).toEqual([
      'N.M. Const. art. VI, § 8',
      null,
      'NMSA 1978, § 1-8-21(A)',
      'NMSA 1978, § 1-8-29',
      null,
      'NMSA 1978, § 1-1-5.9(B)',
      null,
    ]);
    // The convention route and the petition route both lead to the primary ballot (§ 1-8-21(A)).
    expect(plan.steps[2]?.note?.quote).toContain('preprimary convention designation');
    const trial = rules.runPlan('trial-judge', 'party_primary', '2026-01-15');
    expect(trial).not.toBeNull();
    if (trial !== null) {
      assertRunPlanTemplate(trial, 'NM');
      expect(trial.steps.find((s) => s.id === 'file_paperwork')?.note?.ruleCitation).toBe(
        'NMSA 1978, § 1-1-5.9(C)',
      );
    }
  });

  it('run plan for an independent filer and for retention', () => {
    const independent = rules.runPlan('trial-judge', 'independent', '2026-01-15');
    const retention = rules.runPlan('state-appellate-judge', 'incumbent', '2026-01-15');
    expect(independent).not.toBeNull();
    expect(retention).not.toBeNull();
    if (independent === null || retention === null) {
      return;
    }
    assertRunPlanTemplate(independent, 'NM');
    assertRunPlanTemplate(retention, 'NM');
    expect(independent.steps.map((s) => s.note?.ruleCitation ?? null)).toEqual([
      null,
      null,
      'NMSA 1978, § 1-8-50(B)',
      'NMSA 1978, § 1-8-52(A)',
      null,
      'NMSA 1978, § 1-1-5.9(C)',
      null,
    ]);
    expect(retention.steps.find((s) => s.id === 'prepare_declaration')?.note?.ruleCitation).toBe(
      'NMSA 1978, § 1-26-2(C)',
    );
  });

  it('the primary is the first Tuesday after the first Monday in June', () => {
    expect([2020, 2022, 2024, 2026, 2028, 2030].map(primaryDay)).toEqual([
      '2020-06-02',
      '2022-06-07',
      '2024-06-04',
      '2026-06-02',
      '2028-06-06',
      '2030-06-04',
    ]);
  });

  it('the parties holding primaries follow each year’s proclamation', () => {
    expect(primaryParties(2020)).toEqual(['democratic', 'libertarian', 'republican']);
    expect(primaryParties(2024)).toEqual(['democratic', 'libertarian', 'republican']);
    expect(primaryParties(2026)).toEqual(['democratic', 'republican']);
    expect(primaryParties(2028)).toEqual(['democratic', 'republican']);
  });

  it('courts of record are elected every even year with a retention question', () => {
    for (const ref of [supreme, appeals, firstDistrict, secondDistrict, metro]) {
      expect(rules.contests({ office: ref, year: 2027 })).toEqual([]);
      expect(
        rules.contests({ office: ref, year: 2028 }).map((c) => [c.date, c.kind, c.party]),
      ).toEqual([
        ['2028-06-06', 'primary', 'democratic'],
        ['2028-06-06', 'primary', 'republican'],
        ['2028-11-07', 'general', null],
        ['2028-11-07', 'retention', null],
      ]);
    }
    const retention = rules
      .contests({ office: metro, year: 2028 })
      .find((c) => c.kind === 'retention');
    expect(retention?.dateCitation.citation).toBe('NMSA 1978, § 1-26-6(A)');
    const general = rules
      .contests({ office: appeals, year: 2028 })
      .find((c) => c.kind === 'general');
    expect(general?.dateCitation.citation).toBe('N.M. Const. art. XX, § 6');
  });

  it('magistrates and probate judges are elected when the governor is', () => {
    expect([2022, 2024, 2026, 2028, 2030].map(isGovernorYear)).toEqual([
      true,
      false,
      true,
      false,
      true,
    ]);
    for (const ref of [magistrate, probate]) {
      expect(rules.contests({ office: ref, year: 2028 })).toEqual([]);
      expect(rules.contests({ office: ref, year: 2030 }).map((c) => [c.date, c.kind])).toEqual([
        ['2030-06-04', 'primary'],
        ['2030-06-04', 'primary'],
        ['2030-11-05', 'general'],
      ]);
    }
    expect(rules.contests({ office: magistrate, year: 2030 }).at(-1)?.dateCitation.citation).toBe(
      'NMSA 1978, § 35-1-3',
    );
    expect(rules.contests({ office: probate, year: 2030 }).at(-1)?.dateCitation.citation).toBe(
      'NMSA 1978, § 34-7-2',
    );
    // Magistrates and probate judges stand for no retention.
    expect(tracks(magistrate, { date: '2030-11-05', kind: 'retention', party: null })).toEqual([]);
  });

  it('the 2028 primary filing days', () => {
    // Worked by hand: the first Tuesday in February 2028 is 1 February; the second and third
    // Tuesdays in March are 14 and 21 March; the first Tuesday in April is 4 April.
    const [appellate, appellateWriteIn] = tracks(appeals, PRIMARY_2028);
    expect([appellate?.track, appellate?.closesOn.value, appellate?.closesTime?.value]).toEqual([
      'party_primary',
      '2028-02-01',
      '17:00',
    ]);
    expect(appellate?.whereToFile?.value).toBe('the Secretary of State');
    expect(appellate?.withdrawalDeadline?.value).toBe('2028-04-04');
    expect([appellateWriteIn?.track, appellateWriteIn?.closesOn.value]).toEqual([
      'write_in',
      '2028-03-21',
    ]);
    const [district] = tracks(firstDistrict, PRIMARY_2028);
    expect([district?.closesOn.value, district?.whereToFile?.value]).toEqual([
      '2028-03-14',
      'the county clerk of the county in which the candidate resides',
    ]);
    // § 1-8-36.1(A) names no metropolitan court judge and no county office: no primary write-in.
    expect(tracks(metro, PRIMARY_2028).map((t) => t.track)).toEqual(['party_primary']);
    expect(
      tracks(probate, { date: '2030-06-04', kind: 'primary', party: 'republican' }).map(
        (t) => t.track,
      ),
    ).toEqual(['party_primary']);
  });

  it('the twenty-third day after the primary closes the general and retention filings', () => {
    const general: ContestRef = { date: '2028-11-07', kind: 'general', party: null };
    const [independent, writeIn] = tracks(firstDistrict, general);
    expect([independent?.track, independent?.closesOn.value, writeIn?.closesOn.value]).toEqual([
      'independent',
      '2028-06-29',
      '2028-06-29',
    ]);
    const [retention] = tracks(firstDistrict, { ...general, kind: 'retention' });
    expect([
      retention?.track,
      retention?.closesOn.value,
      retention?.closesOn.citation.citation,
    ]).toEqual(['incumbent', '2028-06-29', 'NMSA 1978, § 1-26-2(C)']);
  });

  it('a holiday on the twenty-third day moves the filing to the next business day', () => {
    // No listed holiday falls on that Thursday today; a calendar with one shows § 1-1-22's roll.
    const [independent] = nmCourtsPart.filingTracks(
      { office: firstDistrict, contest: GENERAL_2026 },
      (year) => ({
        state: 'NM',
        year,
        holidays:
          year === 2026
            ? [
                {
                  date: '2026-06-25',
                  name: 'a state-recognized holiday',
                  citation: {
                    citation: 'NMSA 1978, § 1-1-22',
                    sourceUrl: 'https://nmonesource.com/nmos/nmsa-unanno/en/18502/1/document.do',
                    quote: 'state-recognized holiday',
                    validFrom: FIRST_SERVED_DATE,
                    validTo: null,
                  },
                },
              ]
            : [],
      }),
    );
    expect(independent?.closesOn.value).toBe('2026-06-26');
    expect(independent?.closesOn.citation.citation).toBe('NMSA 1978, § 1-1-22');
  });

  it('signature percentages evaluate to null', () => {
    const [petition] = tracks(appeals, PRIMARY_2028);
    expect(petition?.signatures?.value).toEqual({
      kind: 'percent_of_votes',
      percent: 2,
      base: 'last_governor',
    });
    expect(petition?.signatures?.citation.citation).toBe('NMSA 1978, § 1-8-33(B)');
    expect(petition?.fee?.value).toEqual({ kind: 'none' });
    if (petition?.signatures) {
      expect(evaluateSignatures(petition.signatures.value, { office: appeals })).toBeNull();
    }
    const [district] = tracks(firstDistrict, PRIMARY_2028);
    expect(district?.signatures?.citation.citation).toBe('NMSA 1978, § 1-8-33(C)');
    expect(district?.fee?.value).toEqual({ kind: 'none' });
    // A judicial independent needs two-thirds of two percent: no rule kind states it, not known yet.
    const [independent, genWriteIn] = tracks(firstDistrict, {
      date: '2028-11-07',
      kind: 'general',
      party: null,
    });
    expect(independent?.fee?.value).toEqual({ kind: 'none' });
    expect(independent?.signatures).toBeNull();
    expect(genWriteIn?.fee?.value).toEqual({ kind: 'none' });
    const [retention] = tracks(firstDistrict, {
      date: '2028-11-07',
      kind: 'retention',
      party: null,
    });
    expect(retention?.signatures?.value).toEqual({ kind: 'none' });
    // Before Laws 2023, ch. 39 the sections were not read: no signature rule is given.
    const [old] = tracks(firstDistrict, {
      date: '2022-06-07',
      kind: 'primary',
      party: 'democratic',
    });
    expect(old?.fee).toBeNull();
    expect(old?.signatures).toBeNull();
    expect(ELECTION_CHANGES_2023).toBe('2023-06-16');
  });

  it('a probate candidate pays the fee or files a petition', () => {
    const [primary] = tracks(probate, { date: '2030-06-04', kind: 'primary', party: 'democratic' });
    expect(primary?.fee?.value).toEqual({ kind: 'fixed', cents: 5000 });
    expect(primary?.alternatives.map((a) => a.signatures.value)).toEqual([
      { kind: 'fixed', count: 20 },
    ]);
    expect(primary?.petitionDue).toBeNull();
    const [old] = tracks(probate, { date: '2022-06-07', kind: 'primary', party: 'democratic' });
    expect([old?.fee?.value, old?.fee?.citation.citation, old?.alternatives]).toEqual([
      { kind: 'fixed', cents: 5000 },
      'Secretary of State, 2020 Primary Election Candidate Information Guide',
      [],
    ]);
  });

  it('no closing hour without a source', () => {
    for (const fixture of NM_COURTS_FIXTURES) {
      for (const item of fixture.cases) {
        const ref = fixtureOffice('NM', item.office, item.id);
        for (const track of tracks(ref, item.contest)) {
          if (track.closesTime !== null) {
            expect(track.closesTime.citation.quote, item.id).toMatch(/5:00 p\.m\./);
          }
        }
      }
    }
  });

  it('the state canvass certifies statewide and multi-county courts', () => {
    expect(rules.certificationDate({ office: appeals, contest: GENERAL_2026 })?.value).toBe(
      '2026-11-24',
    );
    const primaryWriteIn = tracks(firstDistrict, {
      date: '2026-06-02',
      kind: 'primary',
      party: 'democratic',
    }).find((t) => t.track === 'write_in');
    expect(primaryWriteIn?.withdrawalDeadline?.value).toBe('2026-04-07');
    expect(primaryWriteIn?.withdrawalDeadline?.citation.citation).toBe('NMSA 1978, § 1-8-44');
    const generalTracks = tracks(firstDistrict, GENERAL_2026);
    expect(generalTracks.map((t) => [t.track, t.withdrawalDeadline?.value])).toEqual([
      ['independent', '2026-08-25'],
      ['write_in', '2026-08-25'],
    ]);
    expect(
      rules.certificationDate({
        office: firstDistrict,
        contest: { date: '2026-06-02', kind: 'primary', party: 'democratic' },
      })?.value,
    ).toBe('2026-06-23');
    // Magistrates and county probate judges receive certificates on day 31 (§ 1-13-13(C)).
    for (const ref of [magistrate, probate]) {
      const generalCert = rules.certificationDate({ office: ref, contest: GENERAL_2026 });
      expect(generalCert?.value).toBe('2026-12-04');
      expect(generalCert?.citation.citation).toBe('NMSA 1978, § 1-13-13(C)');
      const primaryCert = rules.certificationDate({
        office: ref,
        contest: { date: '2026-06-02', kind: 'primary', party: 'democratic' },
      });
      expect(primaryCert?.value).toBe('2026-07-03');
      expect(primaryCert?.citation.citation).toBe('NMSA 1978, § 1-13-13(C)');
      expect(
        rules.certificationDate({
          office: ref,
          contest: { date: '2026-11-03', kind: 'special', party: null },
        }),
      ).toBeNull();
    }
    for (const ref of [secondDistrict, metro]) {
      expect(rules.certificationDate({ office: ref, contest: GENERAL_2026 })).toBeNull();
    }
  });

  it('a year outside the served years, an unknown id or a contest before the text read', () => {
    const none = (year: number) => ({ state: 'NM', year, holidays: [] });
    expect(() => nmCourtsPart.contests({ office: appeals, year: 2019 }, none)).toThrow(RangeError);
    expect(() => nmCourtsPart.contests({ office: appeals, year: 2101 }, none)).toThrow(RangeError);
    expect(() =>
      nmCourtsPart.contests({ office: { ...appeals, schedule: 'nm_other' }, year: 2026 }, none),
    ).toThrow(RangeError);
    expect(() =>
      nmCourtsPart.filingTracks(
        { office: { ...appeals, trackSet: 'nm_other' }, contest: GENERAL_2026 },
        none,
      ),
    ).toThrow(RangeError);
    expect(() => tracks({ ...appeals, templateKey: 'other-court' }, GENERAL_2026)).toThrow(
      RangeError,
    );
    expect(tracks(appeals, { date: '2018-11-06', kind: 'general', party: null })).toEqual([]);
  });

  it('municipal judges are elected at their municipality’s regular election', () => {
    const local2025 = office(MUNICIPAL_LOCAL_2025);
    const local2027 = office(MUNICIPAL_LOCAL_2027);
    const every = office(MUNICIPAL_LOCAL_EVERY);
    const officer2026 = office(MUNICIPAL_OFFICER_2026);
    const unanchored = { ...local2025, schedule: NM_COURT_MUNI_UNANCHORED };
    const days = (ref: OfficeRef, year: number) =>
      rules.contests({ office: ref, year }).map((c) => [c.date, c.kind, c.party]);
    // Worked by hand: the first Tuesday after the first Monday in November 2027 and 2029, and the
    // first Tuesday in March 2028 and 2030.
    expect([2027, 2029].map(localElectionDay)).toEqual(['2027-11-02', '2029-11-06']);
    expect([2028, 2030].map(officerElectionDay)).toEqual(['2028-03-07', '2030-03-05']);
    expect(days(local2025, 2027)).toEqual([]);
    expect(days(local2025, 2029)).toEqual([['2029-11-06', 'general', null]]);
    expect(days(local2027, 2027)).toEqual([['2027-11-02', 'general', null]]);
    expect(days(local2027, 2029)).toEqual([]);
    expect(days(every, 2027)).toEqual([['2027-11-02', 'general', null]]);
    expect(days(every, 2028)).toEqual([]);
    expect(days(officer2026, 2028)).toEqual([]);
    expect(days(officer2026, 2030)).toEqual([['2030-03-05', 'general', null]]);
    for (const year of [2026, 2027, 2028, 2029, 2030]) {
      expect(days(unanchored, year)).toEqual([]);
    }
    expect(rules.contests({ office: local2027, year: 2027 })[0]?.dateCitation.citation).toBe(
      'NMSA 1978, § 1-22-3(A)',
    );
  });

  it('a municipal judge files on the one filing day of the election', () => {
    const local: ContestRef = { date: '2027-11-02', kind: 'general', party: null };
    const officer: ContestRef = { date: '2030-03-05', kind: 'general', party: null };
    const view = (ref: OfficeRef, contestRef: ContestRef) =>
      tracks(ref, contestRef).map((t) => [
        t.track,
        t.opensOn?.value,
        t.closesOn.value,
        t.closesTime?.value,
        t.whereToFile?.value,
        t.withdrawalDeadline?.value ?? null,
        t.fee,
        t.signatures,
      ]);
    // Worked by hand: 70 and 63 days before 2 November 2027; 56 and 49 days before 5 March 2030,
    // with the withdrawal seven days after the declaration (§ 1-10-6(D)).
    expect(view(office(MUNICIPAL_LOCAL_2027), local)).toEqual([
      ['nonpartisan', '2027-08-24', '2027-08-24', '17:00', COUNTY_CLERK, '2027-08-31', null, null],
      ['write_in', '2027-08-31', '2027-08-31', '17:00', COUNTY_CLERK, null, null, null],
    ]);
    expect(view(office(MUNICIPAL_OFFICER_2026), officer)).toEqual([
      ['nonpartisan', '2030-01-08', '2030-01-08', '17:00', 'the municipal clerk', '2030-01-15', null, null],
      ['write_in', '2030-01-15', '2030-01-15', '17:00', 'the municipal clerk', null, null, null],
    ]); // prettier-ignore
    expect(tracks(office(MUNICIPAL_LOCAL_2027), { ...local, kind: 'retention' })).toEqual([]);
    expect(
      rules.certificationDate({ office: office(MUNICIPAL_LOCAL_2027), contest: local }),
    ).toBeNull();
  });

  it('Los Alamos County elects its municipal judge with its county offices', () => {
    const losAlamos = office(MUNICIPAL_LOS_ALAMOS);
    expect(rules.contests({ office: losAlamos, year: 2028 })).toEqual([]);
    const contests2030 = rules.contests({ office: losAlamos, year: 2030 });
    expect(contests2030.map((c) => [c.date, c.kind])).toEqual([
      ['2030-06-04', 'primary'],
      ['2030-06-04', 'primary'],
      ['2030-11-05', 'general'],
    ]);
    expect(contests2030.at(-1)?.dateCitation.citation).toBe('NMSA 1978, § 35-14-4(A)');
    const [primary] = tracks(losAlamos, {
      date: '2030-06-04',
      kind: 'primary',
      party: 'democratic',
    });
    expect([primary?.closesOn.value, primary?.fee?.value]).toEqual([
      '2030-03-12',
      { kind: 'fixed', cents: 5000 },
    ]);
    expect(rules.certificationDate({ office: losAlamos, contest: GENERAL_2026 })?.value).toBe(
      '2026-12-04',
    );
    expect(
      rules.certificationDate({ office: losAlamos, contest: GENERAL_2026 })?.citation.citation,
    ).toBe('NMSA 1978, § 1-13-13(C)');
  });

  it('no computed 2028 date in a fixture', () => {
    // data/wave-dates.yaml gives New Mexico's first 2028 window as 2028-02-01 with basis
    // computed_from_statute: it never appears in a fixture (D-380), and no 2028 date does.
    expect(NM_COURTS_FIXTURES).toHaveLength(12);
    for (const fixture of NM_COURTS_FIXTURES) {
      const text = JSON.stringify(fixture);
      expect(text).not.toContain('2028-02-01');
      expect(text).not.toMatch(/"2028-\d\d-\d\d"/);
    }
  });
});

describe('New Mexico courts statute pass', () => {
  const RETENTION_2026: ContestRef = { date: '2026-11-03', kind: 'retention', party: null };

  it('retention contests are retention', () => {
    // Art. VI, § 33 and §§ 1-26-3(B), 1-26-4(B), 1-26-5(B), 1-26-6(B): seats of the courts of record
    // fall to retention in every even year; the question is on the general election ballot.
    for (const ref of [supreme, appeals, firstDistrict, secondDistrict, metro]) {
      const retention = rules
        .contests({ office: ref, year: 2026 })
        .filter((c) => c.kind === 'retention');
      expect(retention.map((c) => [c.date, c.kind, c.party, c.electsOutright])).toEqual([
        ['2026-11-03', 'retention', null, false],
      ]);
    }
    // The declaration for retention (§ 1-26-2(C)) is the track the 2026 guide publishes.
    for (const fixtureCase of RETENTION_FIXTURE.cases) {
      const ref = fixtureOffice('NM', fixtureCase.office, fixtureCase.office.templateKey);
      expect(fixtureCase.contest).toEqual(RETENTION_2026);
      expect(
        tracks(ref, RETENTION_2026).map((t) => ({
          track: t.track,
          opensOn: t.opensOn?.value ?? null,
          closesOn: t.closesOn.value,
          closesTime: t.closesTime?.value ?? null,
        })),
        fixtureCase.id,
      ).toEqual(fixtureCase.expect);
    }
  });

  it('no retention without an anchored year', () => {
    // Odd years hold no state election (art. XX, § 6), so no seat is retained in one.
    for (const ref of [supreme, appeals, firstDistrict, secondDistrict, metro]) {
      expect(rules.contests({ office: ref, year: 2027 })).toEqual([]);
    }
    // Magistrates and probate judges are elected, never retained (§§ 35-1-3, 34-7-2; art. VI,
    // § 33 names only the courts of record).
    for (const ref of [magistrate, probate]) {
      expect(
        rules.contests({ office: ref, year: 2026 }).filter((c) => c.kind === 'retention'),
      ).toEqual([]);
    }
  });

  it('judicial contests follow their cycle', () => {
    // Magistrates: the general elections at which the governor is elected (§ 35-1-3): 2026, not
    // 2028.
    expect(
      rules
        .contests({ office: magistrate, year: 2026 })
        .filter((c) => c.kind === 'general')
        .map((c) => c.date),
    ).toEqual(['2026-11-03']);
    expect(rules.contests({ office: magistrate, year: 2028 })).toEqual([]);
    // A municipal judge of the 2027 cycle (the 2023 proclamation): 2027, not 2025; a municipal
    // judge whose year no proclamation read names: no contest in any year.
    const local2027 = office(MUNICIPAL_LOCAL_2027);
    expect(rules.contests({ office: local2027, year: 2027 }).map((c) => c.date)).toEqual([
      '2027-11-02',
    ]);
    expect(rules.contests({ office: local2027, year: 2025 })).toEqual([]);
    const unanchored = { ...local2027, schedule: NM_COURT_MUNI_UNANCHORED };
    for (const year of [2025, 2026, 2027, 2028]) {
      expect(rules.contests({ office: unanchored, year })).toEqual([]);
    }
  });
});

// Texas's counties part (D-951): alone on the state's holidays, the empty fixture set through the
// shared checker; composed with the base module, the answers the family's offices get from the
// base's ids (tx_county_general, tx_no_public_election, tx_partisan).
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { TX_COUNTIES_FIXTURES } from '../../__fixtures__/tx/counties/index.ts';
import { composeStateRules } from '../../compose.ts';
import {
  checkCitesStatute,
  checkCyclesPresent,
  checkMatchesCalendar,
  checkOfficialSource,
  checkPartyAndIndependent,
  checkThreeYearsAndRoll,
  checkValidFrom,
  checkZoneProof,
} from '../../testing/check-fixtures.ts';
import type { StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { txBaseRules } from './base.ts';
import {
  TX_COUNTIES_BASE_SCHEDULES,
  TX_COUNTIES_BASE_TRACK_SETS,
  txCountiesPart,
} from './counties.ts';

const holidays = (year: number) => txBaseRules.holidays(year);
/** The part alone, on the base module's holidays (Election Code § 1.006). */
const rules = partRulesForTest('TX', txCountiesPart, holidays);
/** The part composed with the base module, as the state module will compose it. */
const composed = composeStateRules({
  state: 'TX',
  holidays,
  base: txBaseRules,
  parts: [txCountiesPart],
});

const SUITE: StateSuiteInput = {
  state: 'TX',
  rules,
  fixtures: TX_COUNTIES_FIXTURES,
  // The part gives no track, so no (track set, track) pair is exercised and none is declared; the
  // base's tx_partisan rules are declared and fixtured by the state test.
  declaredRules: [],
  officialHosts: ['www.sos.texas.gov', 'tcss.legis.texas.gov'],
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

/** Hopkins County's treasurer (art. XVI, § 44(a); Local Gov't Code § 83.001). */
const TREASURER: OfficeRef = {
  state: 'TX',
  templateKey: 'county-treasurer',
  officeTypeId: 'county-treasurer',
  jurisdictionKind: 'county',
  countyGeoid: '48223',
  partisan: true,
  schedule: 'tx_county_general',
  trackSet: 'tx_partisan',
  staggerGroup: 'A',
  termYears: 4,
  payAnnualCents: null,
  population: 38_784,
  derivedCycle: null,
};

/** The 8th Judicial District's district attorney (Gov't Code § 43.104): no cited election years. */
const DISTRICT_ATTORNEY: OfficeRef = {
  state: 'TX',
  templateKey: 'district-attorney-8',
  officeTypeId: 'district-attorney',
  jurisdictionKind: 'state',
  countyGeoid: null,
  partisan: true,
  schedule: 'tx_no_public_election',
  trackSet: 'tx_partisan',
  staggerGroup: null,
  termYears: 4,
  payAnnualCents: null,
  population: null,
  derivedCycle: null,
};

const PRIMARY: ContestRef = { date: '2026-03-03', kind: 'primary', party: 'republican' };
const GENERAL: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
const TRACKS: readonly TrackKind[] = [
  'party_primary',
  'independent',
  'nonpartisan',
  'write_in',
  'incumbent',
];
const FAMILY_TYPES = [
  'county-commission',
  'county-executive',
  'sheriff',
  'district-attorney',
  'county-clerk',
  'county-treasurer',
  'county-assessor',
  'board-of-review',
  'county-row-other',
];

describe('Texas counties part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      // The family's offices name only the base's ids, whose calendars the state's fixtures
      // reproduce, so the part has no fixture, no case and no declaration of its own; every check
      // but the cycle check passes on that empty set.
      expect(TX_COUNTIES_FIXTURES).toEqual([]);
      for (const check of [
        checkMatchesCalendar,
        checkCitesStatute,
        checkValidFrom,
        checkThreeYearsAndRoll,
        checkOfficialSource,
        checkPartyAndIndependent,
      ]) {
        expect(check(SUITE)).toEqual([]);
      }
      expect(checkCyclesPresent(SUITE).map((p) => p.detail)).toEqual([
        'no fixture holds a contest or case dated in 2024',
        'no fixture holds a contest or case dated in 2026',
      ]);
    });
    expect(await checkZoneProof(SUITE)).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    expect(txCountiesPart.family).toBe('counties');
    expect(txCountiesPart.schedules).toEqual([]);
    expect(txCountiesPart.trackSets).toEqual([]);
    for (const id of [...txCountiesPart.schedules, ...txCountiesPart.trackSets]) {
      expect(id).toMatch(/^tx_county_[a-z0-9_]+$/);
    }
    // Every id the fragment names is the base's, and composing adds none and drops none.
    for (const id of TX_COUNTIES_BASE_SCHEDULES) {
      expect(txBaseRules.schedules).toContain(id);
    }
    for (const id of TX_COUNTIES_BASE_TRACK_SETS) {
      expect(txBaseRules.trackSets).toContain(id);
    }
    expect(composed.schedules).toEqual(txBaseRules.schedules);
    expect(composed.trackSets).toEqual(txBaseRules.trackSets);
    expect(txCountiesPart.countyPay).toBeUndefined();
    // Each commissioners court sets its officers' pay (Local Gov't Code § 152.013).
    expect(composed.countyPay({ office: TREASURER, year: 2026 })).toBeNull();
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const contests = composed.contests({ office: TREASURER, year: 2026 });
      expect(contests.map(({ date, kind, party }) => ({ date, kind, party }))).toEqual([
        { date: '2026-03-03', kind: 'primary', party: 'democratic' },
        { date: '2026-03-03', kind: 'primary', party: 'republican' },
        { date: '2026-05-26', kind: 'primary_runoff', party: 'democratic' },
        { date: '2026-05-26', kind: 'primary_runoff', party: 'republican' },
        { date: '2026-11-03', kind: 'general', party: null },
      ]);
      for (const contest of contests) {
        const kinds = composed
          .filingTracks({ office: TREASURER, contest })
          .map((track) => track.track);
        expect(new Set(kinds).size).toBe(kinds.length);
      }
      const [primary] = composed.filingTracks({ office: TREASURER, contest: PRIMARY });
      expect(primary?.track).toBe('party_primary');
      expect([primary?.opensOn?.value, primary?.closesOn.value]).toEqual([
        '2025-11-08',
        '2025-12-08',
      ]);
      // § 172.024(a)(14): a county treasurer of a county under 200,000 pays $750.
      expect(primary?.fee?.value).toEqual({ kind: 'fixed', cents: 75_000 });
      expect(primary?.fee?.citation.quote).toContain('county treasurer');
      // § 172.024(a)(14) & (a)(16): district clerk follows county tier; county surveyor pays $75.
      const [districtClerkLarge] = composed.filingTracks({
        office: {
          ...TREASURER,
          templateKey: 'district-clerk',
          officeTypeId: 'county-row-other',
          population: 250_000,
        },
        contest: PRIMARY,
      });
      expect(districtClerkLarge?.fee?.value).toEqual({ kind: 'fixed', cents: 125_000 });
      const [surveyor] = composed.filingTracks({
        office: {
          ...TREASURER,
          templateKey: 'county-surveyor',
          officeTypeId: 'county-row-other',
        },
        contest: PRIMARY,
      });
      expect(surveyor?.fee?.value).toEqual({ kind: 'fixed', cents: 7_500 });
      const [independent] = composed.filingTracks({ office: TREASURER, contest: GENERAL });
      expect([independent?.track, independent?.petitionDue?.value]).toEqual([
        'independent',
        '2026-06-25',
      ]);
      // No contest without cited election years: the district attorneys' next election reads
      // "not known yet" (D-923).
      for (let year = 2024; year <= 2032; year += 1) {
        expect(composed.contests({ office: DISTRICT_ATTORNEY, year })).toEqual([]);
      }
      // Tax Code §§ 6.0301, 6.032: elected appraisal district directors (counties >= 75,000)
      // are nonpartisan at the even-year general election, filed with the county clerk / elections
      // administrator under Ch. 144 with $400 fee (>= 200,000) or $200 (< 200,000) or petition.
      const appraisalLarge: OfficeRef = {
        state: 'TX',
        templateKey: 'appraisal-district-director',
        officeTypeId: 'board-of-review',
        jurisdictionKind: 'county',
        countyGeoid: '48167',
        partisan: false,
        schedule: 'tx_county_general',
        trackSet: 'tx_local',
        staggerGroup: null,
        termYears: 4,
        payAnnualCents: 0,
        population: 367_407,
        derivedCycle: null,
      };
      expect(
        composed
          .contests({ office: appraisalLarge, year: 2026 })
          .map(({ date, kind, party }) => ({ date, kind, party })),
      ).toEqual([{ date: '2026-11-03', kind: 'general', party: null }]);
      expect(composed.contests({ office: appraisalLarge, year: 2027 })).toEqual([]);
      const [appraisalTrackLarge] = composed.filingTracks({
        office: appraisalLarge,
        contest: GENERAL,
      });
      expect(appraisalTrackLarge?.track).toBe('nonpartisan');
      expect([appraisalTrackLarge?.opensOn?.value, appraisalTrackLarge?.closesOn.value]).toEqual([
        '2026-07-18',
        '2026-08-17',
      ]);
      expect(appraisalTrackLarge?.closesTime?.value).toBe('17:00');
      expect(appraisalTrackLarge?.fee?.value).toEqual({ kind: 'fixed', cents: 40_000 });
      expect(appraisalTrackLarge?.fee?.citation.citation).toBe('Tex. Tax Code § 6.032(c)');
      expect(appraisalTrackLarge?.whereToFile?.citation.citation).toBe('Tex. Tax Code § 6.032(b)');
      expect(appraisalTrackLarge?.alternatives).toHaveLength(1);
      expect(appraisalTrackLarge?.alternatives[0]?.kind).toBe('petition_in_lieu_of_fee');
      const [appraisalTrackSmall] = composed.filingTracks({
        office: { ...appraisalLarge, countyGeoid: '48005', population: 86_400 },
        contest: GENERAL,
      });
      expect(appraisalTrackSmall?.fee?.value).toEqual({ kind: 'fixed', cents: 20_000 });
    });
  });

  it('no closing hour without a source', () => {
    for (const contest of [PRIMARY, GENERAL]) {
      for (const track of composed.filingTracks({ office: TREASURER, contest })) {
        if (track.closesTime !== null) {
          expect(track.closesTime.citation.quote).toMatch(/6 p\.m\./);
        }
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(txCountiesPart.runPlanOfficeTypes).toEqual([]);
    let answered = 0;
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of [...TRACKS, null]) {
        expect(txCountiesPart.runPlan(officeTypeId, track, '2025-11-10')).toBeNull();
        const plan = composed.runPlan(officeTypeId, track, '2025-11-10');
        expect(plan).toEqual(txBaseRules.runPlan(officeTypeId, track, '2025-11-10'));
        if (plan !== null) {
          answered += 1;
          assertRunPlanTemplate(plan, 'TX');
        }
      }
    }
    // The base's table answers a party primary and an independent candidacy for every county type.
    for (const officeTypeId of ['county-treasurer', 'district-attorney']) {
      for (const track of ['party_primary', 'independent'] as const) {
        expect(composed.runPlan(officeTypeId, track, '2025-11-10'), officeTypeId).not.toBeNull();
      }
    }
    expect(answered).toBeGreaterThan(0);
  });

  it('a direct call names an id the part does not declare and throws', () => {
    const calendar = (year: number) => ({ state: 'TX', year, holidays: [] });
    expect(() => txCountiesPart.contests({ office: TREASURER, year: 2026 }, calendar)).toThrow(
      new RangeError('TX counties: unknown schedule tx_county_general'),
    );
    expect(() =>
      txCountiesPart.filingTracks({ office: TREASURER, contest: PRIMARY }, calendar),
    ).toThrow(new RangeError('TX counties: unknown track set tx_partisan'));
    expect(() =>
      txCountiesPart.certificationDate({ office: TREASURER, contest: PRIMARY }, calendar),
    ).toThrow(new RangeError('TX counties: unknown schedule tx_county_general'));
  });
});

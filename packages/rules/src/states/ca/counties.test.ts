// California's counties family part (D-951), run alone and composed with the base module. The
// family adds one schedule and no filing rule: its office files on the base's local nonpartisan
// track set, whose fixtures are the base's. Expected dates are worked by hand from the cited
// sections.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { composeStateRules } from '../../compose.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { caBaseRules } from './base.ts';
import { COUNTY_EXECUTIVE, caCountiesPart } from './counties.ts';

const EXECUTIVE: OfficeRef = {
  state: 'CA',
  templateKey: 'los-angeles-county-executive',
  officeTypeId: 'county-executive',
  jurisdictionKind: 'county',
  countyGeoid: '06037',
  partisan: false,
  schedule: COUNTY_EXECUTIVE,
  trackSet: 'ca_local_nonpartisan',
  staggerGroup: null,
  termYears: 4,
  payAnnualCents: null,
  population: 9757179,
  derivedCycle: null,
};

const part = partRulesForTest('CA', caCountiesPart, (year) => caBaseRules.holidays(year));
const composed = composeStateRules({
  state: 'CA',
  holidays: (year) => caBaseRules.holidays(year),
  base: caBaseRules,
  parts: [caCountiesPart],
});

function contest(date: string, kind: ContestRef['kind']): ContestRef {
  return { date, kind, party: null };
}

/** The case run under every test zone (D-252). */
function zoned(fn: () => void): () => Promise<void> {
  return async () => {
    await eachZone(fn);
  };
}

describe('caCountiesPart', () => {
  it(
    'ids carry the family prefix',
    zoned(() => {
      for (const id of [...caCountiesPart.schedules, ...caCountiesPart.trackSets]) {
        expect(id.startsWith('ca_county_'), id).toBe(true);
        expect(caBaseRules.schedules.includes(id) || caBaseRules.trackSets.includes(id), id).toBe(
          false,
        );
      }
      expect(caCountiesPart.schedules).toEqual(['ca_county_executive']);
      expect(caCountiesPart.trackSets).toEqual([]);
    }),
  );

  it(
    'the County Executive is elected in presidential years from 2028',
    zoned(() => {
      const years = (year: number) =>
        part
          .contests({ office: EXECUTIVE, year })
          .map((c) => [c.date, c.kind, c.party, c.electsOutright, c.dateCitation.citation]);
      // 6 March 2028 is the first Monday of March and 6 November 2028 the first Monday of November.
      expect(years(2028)).toEqual([
        ['2028-03-07', 'primary', null, true, 'Cal. Elections Code § 8140'],
        [
          '2028-11-07',
          'general',
          null,
          false,
          'Los Angeles County Charter art. III-B, § 11.2 (Measure G, 2024)',
        ],
      ]);
      // 1 March and 1 November 2032 are Mondays.
      expect(years(2032).map(([date]) => date)).toEqual(['2032-03-02', '2032-11-02']);
      for (const year of [2024, 2026, 2027, 2029, 2030]) {
        expect(years(year), String(year)).toEqual([]);
      }
    }),
  );

  it(
    'the county canvass certifies 30 days after',
    zoned(() => {
      const general = contest('2028-11-07', 'general');
      expect(part.certificationDate({ office: EXECUTIVE, contest: general })?.value).toBe(
        '2028-12-07',
      );
      const sheriff = { ...EXECUTIVE, schedule: 'ca_county_presidential' };
      expect(part.certificationDate({ office: sheriff, contest: general })).toBeNull();
    }),
  );

  it(
    'composed with the base, the base keeps its ids and answers',
    zoned(() => {
      expect(composed.schedules).toEqual([...caBaseRules.schedules, 'ca_county_executive']);
      expect(composed.trackSets).toEqual(caBaseRules.trackSets);
      const sheriff = { ...EXECUTIVE, officeTypeId: 'sheriff', schedule: 'ca_county_presidential' };
      expect(composed.contests({ office: sheriff, year: 2028 })).toEqual([]);
      expect(composed.contests({ office: sheriff, year: 2030 })).toEqual(
        caBaseRules.contests({ office: sheriff, year: 2030 }),
      );
      const colusaSheriff = { ...sheriff, countyGeoid: '06011' };
      expect(composed.contests({ office: colusaSheriff, year: 2028 })).toEqual(
        caBaseRules.contests({ office: colusaSheriff, year: 2028 }),
      );
      expect(composed.contests({ office: EXECUTIVE, year: 2028 }).map((c) => c.date)).toEqual([
        '2028-03-07',
        '2028-11-07',
      ]);
    }),
  );

  it(
    'one track of each kind',
    zoned(() => {
      // The part writes no filing rule; composed, the office files on the base's local window.
      expect(
        part.filingTracks({ office: EXECUTIVE, contest: contest('2032-03-02', 'primary') }),
      ).toEqual([]);
      const tracks = composed.filingTracks({
        office: EXECUTIVE,
        contest: contest('2032-03-02', 'primary'),
      });
      expect(tracks.map((t) => t.track)).toEqual(['nonpartisan', 'write_in']);
      expect(
        composed.filingTracks({ office: EXECUTIVE, contest: contest('2032-11-02', 'general') }),
      ).toEqual([]);
    }),
  );

  it(
    'run plans pass the shared check',
    zoned(() => {
      expect(caCountiesPart.runPlan('county-executive', 'nonpartisan', '2026-12-01')).toBeNull();
      const plan = composed.runPlan('county-executive', 'nonpartisan', '2026-12-01');
      expect(plan).not.toBeNull();
      if (plan !== null) {
        expect(() => {
          assertRunPlanTemplate(plan, 'CA');
        }).not.toThrow();
      }
    }),
  );
});

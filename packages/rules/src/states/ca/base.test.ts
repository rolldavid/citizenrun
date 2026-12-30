// California's court schedules in the base module: the appellate courts' retention question at the
// gubernatorial general (Cal. Const. art. VI, § 16(a), (d)(1); D-942, O-E) and the superior courts'
// nonpartisan contests in every even year (art. VI, § 16(b); Elections Code § 8140). Expected dates
// are worked by hand from the cited sections and the Secretary of State's general election
// calendars the fixtures quote.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { fixture as GENERAL_2026 } from '../../__fixtures__/ca/2026-general.fixtures.ts';
import type { ContestRef, OfficeRef } from '../../types.ts';
import { caRules } from '../ca.ts';
import {
  CA_UDEL_EVEN_SCHEDULE,
  caBaseRules,
  isCaUdelEvenOrderApplicable,
  type CaUdelEvenOrder,
} from './base.ts';

function judge(overrides: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'CA',
    templateKey: 'court-of-appeal-district-1',
    officeTypeId: 'state-appellate-judge',
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: false,
    schedule: 'ca_statewide_general',
    trackSet: 'ca_judicial',
    staggerGroup: null,
    termYears: 12,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...overrides,
  };
}

const JUSTICE = judge({});
const SUPERIOR = judge({
  templateKey: 'superior-court-alpine',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'county',
  countyGeoid: '06003',
  schedule: 'ca_judicial',
  trackSet: 'ca_superior_court',
  termYears: 6,
});

function shape(office: OfficeRef, year: number) {
  return caRules
    .contests({ office, year })
    .map((c) => [c.date, c.kind, c.party, c.electsOutright] as const);
}

describe('California court schedules', () => {
  it('retention contests are retention', async () => {
    await eachZone(() => {
      // The gubernatorial general of 3 November 2026: one yes-or-no question, no party.
      expect(shape(JUSTICE, 2026)).toEqual([['2026-11-03', 'retention', null, false]]);
      expect(shape(JUSTICE, 2030)).toEqual([['2030-11-05', 'retention', null, false]]);
      const [question] = caRules.contests({ office: JUSTICE, year: 2026 });
      expect(question?.dateCitation.citation).toBe('Cal. Const. art. VI, § 16(a)');
      // The base alone answers the same.
      expect(caBaseRules.contests({ office: JUSTICE, year: 2026 })).toEqual(
        caRules.contests({ office: JUSTICE, year: 2026 }),
      );

      // The declaration of candidacy of § 16(d)(1), as the 2026 general calendar fixture states it:
      // to the Secretary of State by 15 August.
      const published = GENERAL_2026.cases.find(
        (c) => c.office.schedule === 'ca_statewide_general',
      );
      expect(published?.contest).toEqual({ date: '2026-11-03', kind: 'retention', party: null });
      const contest: ContestRef = { date: '2026-11-03', kind: 'retention', party: null };
      const tracks = caRules.filingTracks({ office: JUSTICE, contest });
      expect(tracks.map((t) => ({ track: t.track, closesOn: t.closesOn.value }))).toEqual(
        published?.expect,
      );
      expect(tracks[0]?.whereToFile?.value).toBe('the Secretary of State');
      expect(tracks[0]?.closesOn.citation.citation).toBe('Cal. Const. art. VI, § 16(d)(1)');

      // The Secretary of State's statement of the vote, the 38th day (Elections Code § 15501(b)).
      expect(caRules.certificationDate({ office: JUSTICE, contest })?.value).toBe('2026-12-11');
    });
  });

  it('no retention without an anchored year', async () => {
    await eachZone(() => {
      // Only the Governor's years: none in a presidential or an odd year.
      for (const year of [2027, 2028, 2029, 2031, 2032]) {
        expect(shape(JUSTICE, year), String(year)).toEqual([]);
      }
      // A general-election contest is no longer the appellate courts': it carries no declaration.
      const general: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
      expect(caRules.filingTracks({ office: JUSTICE, contest: general })).toEqual([]);
      // A superior court judge never stands for retention in California.
      for (const year of [2026, 2028]) {
        expect(
          caRules.contests({ office: SUPERIOR, year }).filter((c) => c.kind === 'retention'),
          String(year),
        ).toEqual([]);
      }
    });
  });

  it('judicial contests follow their cycle', async () => {
    await eachZone(() => {
      // Even years: the statewide primary, which elects a majority winner (Elections Code § 8140),
      // and the general after it.
      expect(shape(SUPERIOR, 2026)).toEqual([
        ['2026-06-02', 'primary', null, true],
        ['2026-11-03', 'general', null, false],
      ]);
      expect(shape(SUPERIOR, 2028)).toEqual([
        ['2028-03-07', 'primary', null, true],
        ['2028-11-07', 'general', null, false],
      ]);
      // No contest in an odd year.
      for (const year of [2025, 2027, 2029]) {
        expect(shape(SUPERIOR, year), String(year)).toEqual([]);
      }
      // A seat with no stated term and no derived cycle has no contest (D-923).
      expect(shape({ ...SUPERIOR, termYears: null }, 2026)).toEqual([]);
    });
  });

  it('supports evidence-backed ca_udel_even schedule scoped to county order, body, class, and effective date', async () => {
    await eachZone(() => {
      expect(caBaseRules.schedules).toContain(CA_UDEL_EVEN_SCHEDULE);
      expect(caRules.schedules).toContain(CA_UDEL_EVEN_SCHEDULE);

      const schoolBoard: OfficeRef = {
        state: 'CA',
        templateKey: 'school-board-member',
        officeTypeId: 'school-board',
        jurisdictionKind: 'school_district',
        countyGeoid: '06073',
        partisan: false,
        schedule: CA_UDEL_EVEN_SCHEDULE,
        trackSet: 'ca_local_nonpartisan',
        staggerGroup: 'A',
        termYears: 4,
        payAnnualCents: null,
        population: null,
        derivedCycle: null,
      };
      const districtBoard: OfficeRef = {
        ...schoolBoard,
        templateKey: 'water-district-board',
        officeTypeId: 'water-district-board',
        jurisdictionKind: 'special_district',
      };

      // Even years emit November general contests; odd years emit nothing.
      expect(shape(schoolBoard, 2028)).toEqual([['2028-11-07', 'general', null, false]]);
      expect(shape(schoolBoard, 2030)).toEqual([['2030-11-05', 'general', null, false]]);
      expect(shape(schoolBoard, 2027)).toEqual([]);
      expect(shape(schoolBoard, 2029)).toEqual([]);

      const [schoolContest] = caRules.contests({ office: schoolBoard, year: 2028 });
      expect(schoolContest?.dateCitation.citation).toBe('Cal. Elections Code § 1302(b)');
      const [districtContest] = caRules.contests({ office: districtBoard, year: 2028 });
      expect(districtContest?.dateCitation.citation).toBe('Cal. Elections Code § 1303(b)');

      // Without a term or derived cycle, even-year UDEL emits no guessed dates.
      expect(shape({ ...schoolBoard, termYears: null, derivedCycle: null }, 2028)).toEqual([]);

      // Filing tracks for ca_udel_even school general contests use the post-2027 120–95 day window.
      const tracks = caRules.filingTracks({
        office: schoolBoard,
        contest: { date: '2028-11-07', kind: 'general', party: null },
      });
      expect(tracks.map((t) => t.track)).toEqual(['nonpartisan', 'write_in']);
      expect(tracks[0]?.opensOn?.value).toBe('2028-07-10');
      expect(tracks[0]?.closesOn.value).toBe('2028-08-04');

      // County consolidation order scoping checks county, body, stagger class, and effective date.
      const order: CaUdelEvenOrder = {
        countyGeoid: '06073',
        body: 'school-board-member',
        staggerClass: 'A',
        effectiveDate: '2028-01-01',
        citation: {
          citation: 'County Board of Supervisors Consolidation Order',
          sourceUrl: 'https://example.invalid/county-order',
          quote: 'Consolidates governing board elections to even-numbered November general dates.',
          validFrom: '2028-01-01',
          validTo: null,
        },
      };
      expect(isCaUdelEvenOrderApplicable(order, schoolBoard, '2028-11-07')).toBe(true);
      expect(isCaUdelEvenOrderApplicable(order, schoolBoard, '2026-11-03')).toBe(false);
      expect(
        isCaUdelEvenOrderApplicable(order, { ...schoolBoard, countyGeoid: '06037' }, '2028-11-07'),
      ).toBe(false);
      expect(
        isCaUdelEvenOrderApplicable(order, { ...schoolBoard, staggerGroup: 'B' }, '2028-11-07'),
      ).toBe(false);
      expect(isCaUdelEvenOrderApplicable(order, districtBoard, '2028-11-07')).toBe(false);
    });
  });
});

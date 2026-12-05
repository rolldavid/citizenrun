// The roll declarations of Mississippi's special-district rules (PIPE-rules-fixtures rule 5; D-962,
// D-967, D-969), one per track set and track the fixtures exercise. Each runs on
// MS_SPECIAL_DISTRICTS_FIXTURES, the published cases with the statute cases.
import type { RuleDeclaration } from '../../../testing/check-fixtures.ts';

/**
 * Both levee boards elect too rarely for three published calendars in reach of the holiday lists,
 * which start in 2021 (D-967, D-969): each rule is declared over its published years, with statute
 * cases worked by hand for the next cycles making up three years.
 */
const LEVEE_PETITION: RuleDeclaration = {
  id: 'ms.ms_district_levee_petition.independent',
  trackSet: 'ms_district_levee_petition',
  track: 'independent',
  rolled: {
    sparse: true,
    publishedYears: [2024, 2026],
    awaited:
      'The Secretary of State’s 2028 Elections Calendar, with the 2028 general and its petition deadline.',
    roll: {
      caseId: 'ms-2026-general-washingtonLeveeCommissioners-independent',
      field: 'closesOn',
      unrolled: '2026-05-03',
      direction: 'next_business_day',
    },
    reason:
      'The district elects in even years only. The 2024 and 2026 calendars move the Sunday thirty days before the June general to the Monday (the 2022 Sunday date is earlier practice, D-962), and the 2028 statute case makes the third year.',
  },
};

const YMD_AWAITED =
  'The Secretary of State’s 2028 and 2032 Elections Calendars and Candidate Qualifying Guides for the district’s elections.';
const YMD_REASON =
  'The district elects every four years: 2024 is its only published year in reach, and from 1 July 2025 HB 293 sets the deadline seventy-five days before the March primary, so the 2028 and 2032 statute cases make three years; 2032 is the first roll (25 December 2031).';

const YMD_PARTY: RuleDeclaration = {
  id: 'ms.ms_district_ymd_levee_partisan.party_primary',
  trackSet: 'ms_district_ymd_levee_partisan',
  track: 'party_primary',
  rolled: {
    sparse: true,
    publishedYears: [2024],
    awaited: YMD_AWAITED,
    roll: {
      caseId: 'ms-2032-primary-coahomaYmdLeveeCommissioners-party-statute',
      field: 'closesOn',
      unrolled: '2031-12-25',
      direction: 'next_business_day',
    },
    reason: YMD_REASON,
  },
};

const YMD_INDEPENDENT: RuleDeclaration = {
  id: 'ms.ms_district_ymd_levee_partisan.independent',
  trackSet: 'ms_district_ymd_levee_partisan',
  track: 'independent',
  rolled: {
    sparse: true,
    publishedYears: [2024],
    awaited: YMD_AWAITED,
    roll: {
      caseId: 'ms-2032-general-coahomaYmdLeveeCommissioners-independent-statute',
      field: 'closesOn',
      unrolled: '2031-12-25',
      direction: 'next_business_day',
    },
    reason: YMD_REASON,
  },
};

/** One declaration per track set and track this family's fixtures exercise. */
export const MS_SPECIAL_DISTRICTS_DECLARED_RULES: readonly RuleDeclaration[] = [
  LEVEE_PETITION,
  YMD_PARTY,
  YMD_INDEPENDENT,
];

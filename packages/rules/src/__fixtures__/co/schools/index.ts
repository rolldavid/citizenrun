// Every fixture of Colorado's school and education family, in file-name order (PIPE-rules-fixtures
// rule 1), and the declaration of each rule they exercise (PIPE-rules-fixtures rule 5). The
// Secretary of State's 2023 and 2024 calendars sit on a host whose terms refuse automated reading
// and were not among the owner's saved copies, so the published years in reach are 2025 and 2027
// for the school election and 2026 for the Regents: each rule is sparse (D-967, D-969), its other
// years statute cases.
import type { RuleDeclaration } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { fixture as coordinated2025 } from './2025-coordinated.fixtures.ts';
import { fixture as officesUp2026 } from './2026-offices-up.fixtures.ts';
import { fixture as primaryGeneral2026 } from './2026-primary-general.fixtures.ts';
import { fixture as coordinated2027 } from './2027-coordinated.fixtures.ts';
import { fixture as coordinated2029 } from './2029-coordinated-statute.fixtures.ts';
import { fixture as statewide2030 } from './2030-2038-statewide-statute.fixtures.ts';

export const CO_SCHOOLS_FIXTURES: readonly RulesFixture[] = [
  coordinated2025,
  officesUp2026,
  primaryGeneral2026,
  coordinated2027,
  coordinated2029,
  statewide2030,
];

const SCHOOL_AWAITED =
  'The Secretary of State election calendars of 2023 and earlier, on a host whose terms refuse automated reading (OI-local-fetches), and the 2029 calendar once published';
const REGENTS_AWAITED =
  'The Secretary of State election calendars of 2024 and earlier, on a host whose terms refuse automated reading (OI-local-fetches), and the 2028 and later calendars once published';

/** One declaration per (track set, track) pair the fixtures exercise. */
export const CO_SCHOOLS_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'co.co_school_director.nonpartisan',
    trackSet: 'co_school_director',
    track: 'nonpartisan',
    rolled: {
      sparse: true,
      publishedYears: [2025, 2027],
      awaited: SCHOOL_AWAITED,
      reason:
        'Two published calendars are in reach; the 2029 statute case makes the third contest year',
      roll: {
        never: true,
        fields: ['closesOn', 'petitionDue'],
        reason:
          'The petition is due 67 days before the first Tuesday in November, always a Friday from 26 August to 1 September; no holiday falls on a Friday in that range',
      },
    },
  },
  {
    id: 'co.co_school_director.write_in',
    trackSet: 'co_school_director',
    track: 'write_in',
    rolled: {
      sparse: true,
      publishedYears: [2025, 2027],
      awaited: SCHOOL_AWAITED,
      reason:
        'Two published calendars are in reach; the 2029 statute case makes the third contest year',
      // 64 days before 4 November 2025 is Monday 1 September, Labor Day; the calendar moves it to
      // Friday 29 August (C.R.S. 1-1-106(5)).
      roll: {
        caseId: 'co-2025-coordinated-schoolBoard-write-in',
        field: 'closesOn',
        unrolled: '2025-09-01',
        direction: 'previous_business_day',
      },
    },
  },
  {
    id: 'co.co_school_statewide_board.party_primary',
    trackSet: 'co_school_statewide_board',
    track: 'party_primary',
    rolled: {
      sparse: true,
      publishedYears: [2026],
      awaited: REGENTS_AWAITED,
      reason:
        'Each seat is elected every sixth year and one published calendar is in reach; statute cases for each cycle from 2030 to the first roll case in 2038',
      // The 75th day after Monday 4 January 2038 is Saturday 20 March, later than the third
      // Tuesday; C.R.S. 1-1-106(4) extends it to Monday 22 March.
      roll: {
        caseId: 'co-2038-primary-regentDistrict2-party-statute',
        field: 'closesOn',
        unrolled: '2038-03-20',
        direction: 'next_business_day',
      },
    },
  },
  {
    id: 'co.co_school_statewide_board.independent',
    trackSet: 'co_school_statewide_board',
    track: 'independent',
    rolled: {
      sparse: true,
      publishedYears: [2026],
      awaited: REGENTS_AWAITED,
      reason:
        'Each seat is elected every sixth year and one published calendar is in reach; the 2030 and 2032 statute cases make three contest years',
      roll: {
        never: true,
        fields: ['closesOn', 'petitionDue'],
        reason:
          'The petition is due 117 days before the Tuesday after the first Monday in November, always a Thursday from 8 to 14 July; no holiday falls on a Thursday in that range',
      },
    },
  },
  {
    id: 'co.co_school_statewide_board.write_in',
    trackSet: 'co_school_statewide_board',
    track: 'write_in',
    rolled: {
      sparse: true,
      publishedYears: [2026],
      awaited: REGENTS_AWAITED,
      reason:
        'Each seat is elected every sixth year and one published calendar is in reach; the 2030 and 2032 statute cases make three contest years',
      roll: {
        never: true,
        fields: ['closesOn'],
        reason:
          'The affidavit is due 67 days before the last Tuesday in June, always a Friday from 17 to 24 April, and 110 days before the general, always a Thursday from 15 to 21 July; no holiday falls on those days',
      },
    },
  },
];

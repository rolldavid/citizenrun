// The roll declarations of Mississippi's counties rules (PIPE-rules-fixtures rule 5; D-967, D-969),
// one per track set and track the fixtures exercise. Each runs on MS_COUNTIES_FIXTURES with
// MS_COUNTIES_STATUTE_CASES: the county offices are elected every fourth year, so the published
// guides in reach give 2023 alone for the officers and 2023 and 2024 for the election commissioners.
import type { RuleDeclaration } from '../../../testing/check-fixtures.ts';

const PARTISAN = 'ms_county_partisan';
const COMMISSION = 'ms_county_election_commission';

/** The county officers' qualifying guides in reach: 2023 alone (D-967). */
const PUBLISHED_YEARS = [2023] as const;

/** The publications the 2027 and 2031 statute cases wait for (D-969). */
const AWAITED =
  "The Secretary of State's 2027 Candidate Qualifying Guide (the 2027 window) and its 2031 guide (the 2031 window); each replaces its year's statute cases when published.";

export const MS_COUNTIES_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'ms.ms_county_partisan.party_primary',
    trackSet: PARTISAN,
    track: 'party_primary',
    rolled: {
      sparse: true,
      publishedYears: PUBLISHED_YEARS,
      awaited: AWAITED,
      // Saturday, February 1, 2031: 23-15-299(2)(a) moves the deadline to Monday, February 3.
      roll: {
        caseId: 'ms-2031-statute-primary-sheriff',
        field: 'closesOn',
        unrolled: '2031-02-01',
        direction: 'next_business_day',
      },
      reason:
        "The county officers are elected every fourth year, so the 2023 guide is the one published year in reach (Wednesday, February 1, unmoved). 23-15-299(2)(a) moves February 1 to the next business day when it is a Saturday, Sunday or legal holiday; the 2027 and 2031 statute cases are worked by hand from the section, and 2031's Saturday moves to Monday, February 3.",
    },
  },
  {
    id: 'ms.ms_county_partisan.independent',
    trackSet: PARTISAN,
    track: 'independent',
    rolled: {
      sparse: true,
      publishedYears: PUBLISHED_YEARS,
      awaited: AWAITED,
      // Saturday, February 1, 2031: 23-15-299(2)(b) moves the deadline to Monday, February 3, and
      // 23-15-359(4) makes the petition due on the same day.
      roll: {
        caseId: 'ms-2031-statute-general-sheriff',
        field: 'closesOn',
        unrolled: '2031-02-01',
        direction: 'next_business_day',
      },
      reason:
        "The county officers are elected every fourth year, so the 2023 guide is the one published year in reach (Wednesday, February 1, unmoved). 23-15-299(2)(b) moves February 1 to the next business day when it is a Saturday, Sunday or legal holiday, and 23-15-359(4) makes the petition due on the same date; the 2027 and 2031 statute cases are worked by hand, and 2031's Saturday moves to Monday, February 3.",
    },
  },
  {
    id: 'ms.ms_county_election_commission.nonpartisan',
    trackSet: COMMISSION,
    track: 'nonpartisan',
    rolled: {
      fallsWhereItFalls: true,
      fields: ['closesOn', 'petitionDue'],
      on: { monthDay: '02-01' },
      statute: {
        citation: 'Miss. Code Ann. § 23-15-213(3)',
        sourceUrl:
          'https://billstatus.ls.state.ms.us/documents/2024/html/SB/2100-2199/SB2144SG.htm',
        quote:
          'requesting that they be a candidate, by 5:00 p.m. not later than February 1 of the year in which the election occurs and unless the petition is filed within the required time, their names shall not be placed upon the ballot.',
        validFrom: '2025-01-01',
        validTo: null,
      },
      reason:
        '23-15-213(3) fixes the petition on February 1 of the election year and has no clause that moves it off a Saturday, Sunday or legal holiday (the text in force for 2023 and 2024, Laws 2021, H.B. 1048, says the same). The published years are 2023 and 2024; the 2027 statute case is worked by hand. The computation-of-time section (1-3-67) was not read and waits on the owner.',
    },
  },
];

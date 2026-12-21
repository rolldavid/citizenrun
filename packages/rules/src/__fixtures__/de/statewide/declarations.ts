// The roll declarations of Delaware's statewide rules (PIPE-rules-fixtures rule 5), one per track
// set and track the fixtures exercise: the Department of Elections' 2022, 2024 and 2026 election
// calendars give three contest years for each.
import type { RuleDeclaration } from '../../../testing/check-fixtures.ts';

const PARTISAN = 'de_partisan';

const NOTIFICATION_NEVER =
  'The notification of candidacy is due by noon on the second Tuesday in July (15 Del. C. s. 3101(1)), a Tuesday from 8 to 14 July. The legal holidays of 1 Del. C. s. 501 that can fall on a Tuesday from 8 to 14 July are none: Independence Day (4 July) is kept on 3 to 5 July, Juneteenth (19 June) on 18 to 20 June, and the other holidays fall outside July. Section 102 moves no notification day.';

export const DE_STATEWIDE_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'de.de_partisan.party_primary',
    trackSet: PARTISAN,
    track: 'party_primary',
    rolled: { never: true, fields: ['closesOn'], reason: NOTIFICATION_NEVER },
  },
  {
    // 1 September 2024 was a Sunday and 2 September Labor Day (1 Del. C. s. 501(a)(6)); 15 Del. C.
    // s. 102 moves the unaffiliated candidate's declaration to Tuesday 3 September, as the 2024
    // calendar publishes it.
    id: 'de.de_partisan.independent',
    trackSet: PARTISAN,
    track: 'independent',
    rolled: {
      caseId: 'de-statewide-2024-general-state-house',
      field: 'closesOn',
      unrolled: '2024-09-01',
      direction: 'next_business_day',
    },
  },
  {
    // 20 September 2026 is a Sunday; 15 Del. C. s. 3402(c) moves the write-in declaration to the
    // next day that is not a Saturday, Sunday or holiday, Monday 21 September, as the 2026 calendar
    // publishes it.
    id: 'de.de_partisan.write_in',
    trackSet: PARTISAN,
    track: 'write_in',
    rolled: {
      caseId: 'de-statewide-2026-general-state-house',
      field: 'closesOn',
      unrolled: '2026-09-20',
      direction: 'next_business_day',
    },
  },
];

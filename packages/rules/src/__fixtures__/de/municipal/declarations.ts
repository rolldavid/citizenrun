// The roll declarations of Delaware's municipal rules (PIPE-rules-fixtures rule 5), one per track
// set and track the fixtures exercise: the Department of Elections' election calendars of 2016,
// 2020 and 2024, the years Wilmington elects its mayor, council and treasurer.
import type { RuleDeclaration } from '../../../testing/check-fixtures.ts';

const WILMINGTON = 'de_muni_wilmington';

const FILING_NEVER =
  'The notification of candidacy is due by noon on the second Tuesday in July (15 Del. C. s. 3101(1)), a Tuesday from 8 to 14 July, and may be withdrawn until the first Friday after it (s. 3101(2)), a Friday from 11 to 17 July. The only legal holiday of 1 Del. C. s. 501 or the federal list in July is Independence Day, July 4, observed on Friday, July 3 or Monday, July 5 when it falls on a weekend: none falls on those days, so no date moves.';

const WRITE_IN_NOT_YET =
  'The write-in declaration is due at 4:30 p.m. on September 20 of the general election year (15 Del. C. s. 3402(c), since 82 Del. Laws c. 170; September 30 before it), moved to the next day that is not a Saturday, Sunday or holiday. The weekday varies. The calendars of 2016 (Friday, September 30), 2020 and 2024 (Friday, September 20) show no moved date; the 2020 calendar prints Sunday, September 20 unmoved, against the statute. Wilmington elects in the leap years: September 20 is a Wednesday in 2028 and a Monday in 2032; in 2036 it is a Saturday, so the last day is Monday, September 22, 2036 (Sunday, September 21 is no business day and no holiday falls on the 22nd).';

export const DE_MUNICIPAL_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'de.de_muni_wilmington.party_primary',
    trackSet: WILMINGTON,
    track: 'party_primary',
    rolled: { never: true, fields: ['closesOn'], reason: FILING_NEVER },
  },
  {
    // September 1, 2024 was a Sunday and Monday, September 2 was Labor Day: the 2024 calendar
    // gives Tuesday, September 3 (15 Del. C. s. 102).
    id: 'de.de_muni_wilmington.independent',
    trackSet: WILMINGTON,
    track: 'independent',
    rolled: {
      caseId: 'de-municipal-2024-general-wilmington-mayor',
      field: 'closesOn',
      unrolled: '2024-09-01',
      direction: 'next_business_day',
    },
  },
  {
    id: 'de.de_muni_wilmington.write_in',
    trackSet: WILMINGTON,
    track: 'write_in',
    rolled: {
      published: false,
      fields: [{ field: 'closesOn', weekday: null }],
      direction: 'next_business_day',
      searchedYears: [2016, 2020, 2024],
      rollCase: { year: 2036, field: 'closesOn', unrolled: '2036-09-20', expected: '2036-09-22' },
      reason: WRITE_IN_NOT_YET,
    },
  },
];

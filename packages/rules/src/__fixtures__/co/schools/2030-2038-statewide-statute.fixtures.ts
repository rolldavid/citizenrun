// Statute cases (D-967, D-969) for the Regents' primaries and generals after 2028, worked by hand
// from C.R.S. 1-4-101(1), 1-4-201, 1-4-801(5)(a), 1-4-802(1)(f)(I), 1-4-1102(1) and 1-1-106; no
// calendar for those years is published, and the 2028 window is not written (it waits for the 2028
// calendar). Each seat is up in its own six-year cycle (C.R.S. 23-20-102(2)): the Third District in
// 2030 and 2036, the Second in 2032 and 2038, the First in 2034.
//
// Party petitions are due the later of the third Tuesday in March and the 75th day after the first
// business day in January: 2030, Wednesday 2 January + 75 = 18 March, third Tuesday 19 March;
// 2032, Friday 2 January + 75 = Wednesday 17 March (leap year), third Tuesday 16 March; 2034,
// third Tuesday 21 March, later than 18 or 19 March; 2036, Wednesday 2 January + 75 = 17 March
// (leap year), third Tuesday 18 March. In 2038 New Year's Day is a Friday, so the first business
// day is Monday 4 January; + 75 is Saturday 20 March, later than the third Tuesday (16 March), and
// it is extended to Monday 22 March (C.R.S. 1-1-106(4)): the rule's first roll case.
// Unaffiliated petitions are due at 5 p.m. on the 117th day before the general, always a Thursday;
// write-in affidavits on the 67th day before the primary (a Friday) and the 110th day before the
// general (a Thursday).
import type { StatuteCase } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { REGENT_DISTRICT_1, REGENT_DISTRICT_2, REGENT_DISTRICT_3 } from './offices.ts';

const PARTY =
  'Party petitions shall not be circulated nor any signatures be obtained prior to the first business day in January. Petitions must be filed no later than the close of business on the third Tuesday in March, or on the seventy-fifth day after the first business day in January, whichever is later.';
const EXTENDED =
  '(4) If the last day for any act to be done or the last day of any period is a Saturday, Sunday, or legal holiday and completion of such act involves a filing or other action during business hours, the period is extended to include the next day which is not a Saturday, Sunday, or legal holiday.';
const UNAFFILIATED =
  'petitions must be filed no later than 5 p.m. on the one hundred seventeenth day before the general election';
const WRITE_IN =
  'the affidavit of intent shall be filed by the close of business on the sixty-seventh day before a primary election and by the close of business on the one hundred tenth day before any other election.';

function partyCase(
  id: string,
  office: StatuteCase['office'],
  primary: string,
  due: string,
  quote: string,
): StatuteCase {
  return {
    id,
    office,
    contest: { date: primary, kind: 'primary', party: 'democratic' },
    expect: [{ track: 'party_primary', petitionDue: due, closesOn: due }],
    quote,
    statute_case: true,
  };
}

const cases: readonly StatuteCase[] = [
  partyCase('co-2030-primary-regentDistrict3-party-statute', REGENT_DISTRICT_3, '2030-06-25', '2030-03-19', PARTY),
  partyCase('co-2032-primary-regentDistrict2-party-statute', REGENT_DISTRICT_2, '2032-06-29', '2032-03-17', PARTY),
  partyCase('co-2034-primary-regentDistrict1-party-statute', REGENT_DISTRICT_1, '2034-06-27', '2034-03-21', PARTY),
  partyCase('co-2036-primary-regentDistrict3-party-statute', REGENT_DISTRICT_3, '2036-06-24', '2036-03-18', PARTY),
  partyCase(
    'co-2038-primary-regentDistrict2-party-statute',
    REGENT_DISTRICT_2,
    '2038-06-29',
    '2038-03-22',
    `${PARTY} … ${EXTENDED}`,
  ),
  {
    id: 'co-2030-primary-regentDistrict3-write-in-statute',
    office: REGENT_DISTRICT_3,
    contest: { date: '2030-06-25', kind: 'primary', party: 'republican' },
    expect: [{ track: 'write_in', closesOn: '2030-04-19' }],
    quote: WRITE_IN,
    statute_case: true,
  },
  {
    id: 'co-2030-general-regentDistrict3-statute',
    office: REGENT_DISTRICT_3,
    contest: { date: '2030-11-05', kind: 'general', party: null },
    expect: [
      { track: 'independent', petitionDue: '2030-07-11', closesOn: '2030-07-11', closesTime: '17:00' },
      { track: 'write_in', closesOn: '2030-07-18' },
    ],
    quote: `${UNAFFILIATED} … ${WRITE_IN}`,
    statute_case: true,
  },
  {
    id: 'co-2032-primary-regentDistrict2-write-in-statute',
    office: REGENT_DISTRICT_2,
    contest: { date: '2032-06-29', kind: 'primary', party: 'republican' },
    expect: [{ track: 'write_in', closesOn: '2032-04-23' }],
    quote: WRITE_IN,
    statute_case: true,
  },
  {
    id: 'co-2032-general-regentDistrict2-statute',
    office: REGENT_DISTRICT_2,
    contest: { date: '2032-11-02', kind: 'general', party: null },
    expect: [
      { track: 'independent', petitionDue: '2032-07-08', closesOn: '2032-07-08', closesTime: '17:00' },
      { track: 'write_in', closesOn: '2032-07-15' },
    ],
    quote: `${UNAFFILIATED} … ${WRITE_IN}`,
    statute_case: true,
  },
];

export const fixture: RulesFixture = {
  state: 'CO',
  source: {
    title: 'Colorado Revised Statutes 2026, Title 1 - Elections',
    url: 'https://olls.info/crs/crs2026-title-01.pdf',
    retrievedOn: '2026-12-07',
    sha256: '2b923b02bcffa15735d69afa56ebefc045591259d67de2b89eddba0c97d95586',
  },
  contests: [],
  cases,
};

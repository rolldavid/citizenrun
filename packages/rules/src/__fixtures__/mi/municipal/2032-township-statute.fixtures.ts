// Statute cases (D-967, D-969) for the township officers' papers of 2032 and 2036, worked by hand
// from MCL 168.349, 168.351, 168.590c and 168.737a: township officers are elected only every fourth
// year, 2024 is the one published calendar in reach that the holiday lists cover, and no 2028 date
// is written (D-380).
//
// 2032: the first Monday in August is 2 August, so the primary is Tuesday 3 August; fifteen
// Tuesdays (105 days) before it is Tuesday 20 April, and the third day after is Friday 23 April. The
// general is Tuesday 2 November; its 110th day before is Thursday 15 July, whose third day after is
// Sunday 18 July, moved to Monday 19 July (MCL 168.13). The second Fridays before the primary and
// the general are 23 July and 22 October.
// 2036: the first Monday in August is 4 August, so the primary is Tuesday 5 August; the petitions
// are due Tuesday 22 April, the withdrawal Friday 25 April. The general is Tuesday 4 November; the
// qualifying petition is due Thursday 17 July, and the third day after, Sunday 20 July, moves to
// Monday 21 July. The write-in declarations are due Friday 25 July and Friday 24 October.
import type { StatuteCase } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { SOURCE_MCL_168_349, STATUTE, TOWNSHIP_OFFICES } from './offices.ts';

type Year = {
  readonly year: number;
  readonly primary: string;
  readonly general: string;
  readonly petition: string;
  readonly withdrawal: string;
  readonly qualifying: string;
  readonly qualifyingWithdrawal: string;
  readonly primaryWriteIn: string;
  readonly generalWriteIn: string;
};

const YEARS: readonly Year[] = [
  {
    year: 2032,
    primary: '2032-08-03',
    general: '2032-11-02',
    petition: '2032-04-20',
    withdrawal: '2032-04-23',
    qualifying: '2032-07-15',
    qualifyingWithdrawal: '2032-07-19',
    primaryWriteIn: '2032-07-23',
    generalWriteIn: '2032-10-22',
  },
  {
    year: 2036,
    primary: '2036-08-05',
    general: '2036-11-04',
    petition: '2036-04-22',
    withdrawal: '2036-04-25',
    qualifying: '2036-07-17',
    qualifyingWithdrawal: '2036-07-21',
    primaryWriteIn: '2036-07-25',
    generalWriteIn: '2036-10-24',
  },
];

const cases: readonly StatuteCase[] = YEARS.flatMap((y) =>
  TOWNSHIP_OFFICES.flatMap(([name, office]): StatuteCase[] => {
    const id = (suffix: string) => `mi-${String(y.year)}-${name}-${suffix}-statute`;
    const primary = { date: y.primary, kind: 'primary', party: 'republican' } as const;
    const general = { date: y.general, kind: 'general', party: null } as const;
    return [
      {
        id: id('party-primary'),
        office,
        contest: primary,
        expect: [
          {
            track: 'party_primary',
            closesOn: y.petition,
            closesTime: '16:00',
            withdrawalDeadline: y.withdrawal,
          },
        ],
        quote: STATUTE.townshipPetition,
        statute_case: true,
      },
      {
        id: id('primary-write-in'),
        office,
        contest: primary,
        expect: [{ track: 'write_in', closesOn: y.primaryWriteIn, closesTime: '16:00' }],
        quote: STATUTE.writeIn,
        statute_case: true,
      },
      {
        id: id('independent'),
        office,
        contest: general,
        expect: [
          {
            track: 'independent',
            closesOn: y.qualifying,
            closesTime: '16:00',
            withdrawalDeadline: y.qualifyingWithdrawal,
          },
        ],
        quote: STATUTE.qualifying,
        statute_case: true,
      },
      {
        id: id('general-write-in'),
        office,
        contest: general,
        expect: [{ track: 'write_in', closesOn: y.generalWriteIn, closesTime: '16:00' }],
        quote: STATUTE.writeIn,
        statute_case: true,
      },
    ];
  }),
);

export const fixture: RulesFixture = {
  state: 'MI',
  source: SOURCE_MCL_168_349,
  contests: [],
  cases,
};

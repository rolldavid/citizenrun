import type { OfficeSummary, SharedThing } from '@citizenrun/shared';
import { sharedFixtures } from '@citizenrun/shared/testing';
import { FIXTURE_AREA } from '../../__fixtures__/poster.fixtures.ts';
import type { CardContext } from '../../feed.ts';

// The shares the card tests draw: the wire's own fixtures, and the cases only a card tells apart.

/** Inside the fixtures' own weeks: 49 days before the filing deadline they name. */
export const SHARED_CTX: CardContext = { locale: 'en', now: new Date('2027-01-15T17:00:00Z') };

const { officeOpen, officeThin, resultWon } = sharedFixtures;

/** The open office, with filing that closes on `date`, and where it is not open, when it opens. */
export function officeClosingOn(
  date: string,
  filing: Partial<Pick<OfficeSummary, 'filingStatus' | 'filingOpens'>> = {},
): SharedThing {
  const office: OfficeSummary = {
    ...officeOpen.details.office,
    filingDeadline: { date, time: null, timezone: 'America/Chicago' },
    ...filing,
  };
  return {
    ...officeOpen,
    statement: {
      template: 'share.office_filing',
      values: { ...officeOpen.statement.values, closesOn: date },
    },
    details: { office },
  };
}

const paid: OfficeSummary = { ...officeOpen.details.office, filingDeadline: null };

export const SHARED_CARD_FIXTURES = {
  ...sharedFixtures,
  /** Five days to file: the count takes the kicker's place, on coral. */
  officeSoon: officeClosingOn('2027-01-20'),
  /** Filing that opens in three days: both of its days, and no count. */
  officeNotOpen: officeClosingOn('2027-01-20', {
    filingStatus: 'not_open_yet',
    filingOpens: '2027-01-18',
  }),
  /** Eleven months to file: the day itself, and no count. */
  officeFar: officeClosingOn('2027-12-17'),
  /** No deadline: what the office pays and the votes that win it. */
  officePay: { ...officeThin, details: { office: paid } },
  /** A result in a district whose outline is known: an office with a drawing of its own keeps it. */
  resultDistrict: {
    ...resultWon,
    details: {
      ...resultWon.details,
      office: { ...resultWon.details.office, state: 'KS', outline: FIXTURE_AREA },
    },
  },
  /** The same of a seat whose type is lent its drawing: its place in its state. */
  resultSeat: {
    ...resultWon,
    details: {
      ...resultWon.details,
      office: {
        ...resultWon.details.office,
        officeTypeId: 'state-house',
        state: 'KS',
        outline: FIXTURE_AREA,
      },
    },
  },
} satisfies Record<string, SharedThing>;

export type SharedFixtureName = keyof typeof SHARED_CARD_FIXTURES;

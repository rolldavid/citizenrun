import type { OfficeSummary, SharedThing } from '@citizenrun/shared';
import { sharedFixtures } from '@citizenrun/shared/testing';
import { FIXTURE_AREA } from '../../__fixtures__/poster.fixtures.ts';
import type { CardContext } from '../../feed.ts';

// The shares the card tests draw: the wire's own fixtures, and the cases only a card tells apart.

/** Inside the fixtures' own weeks: 49 days before the filing deadline they name. */
export const SHARED_CTX: CardContext = { locale: 'en', now: new Date('2027-01-15T17:00:00Z') };

const { officeOpen, officeThin, resultWon } = sharedFixtures;
const soonOn = '2027-01-20';
const soon: OfficeSummary = {
  ...officeOpen.details.office,
  filingDeadline: { date: soonOn, time: null, timezone: 'America/Chicago' },
};
const paid: OfficeSummary = { ...officeOpen.details.office, filingDeadline: null };

export const SHARED_CARD_FIXTURES = {
  ...sharedFixtures,
  /** Five days to file: the count takes the kicker's place, on coral. */
  officeSoon: {
    ...officeOpen,
    statement: {
      template: 'share.office_filing',
      values: { ...officeOpen.statement.values, closesOn: soonOn },
    },
    details: { office: soon },
  },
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

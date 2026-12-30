import { describe, expect, it } from 'vitest';

import type { TFunction } from '../i18n/format/t-function.ts';
import { createI18n } from '../i18n/index.ts';
import type { CandidacyStatus, PersonCandidacyView } from '../schemas/index.ts';
import { personDetailWithPartyFixture } from '../schemas/civic.fixtures.ts';
import { filingsLine } from './person-parts.ts';
import type { PersonFacts } from './person-top.ts';

const t = createI18n({ lng: 'en', appName: 'Fixture App' }).getFixedT('en') as unknown as TFunction;
const ctx = { locale: 'en-US', now: new Date('2027-02-01T12:00:00.000Z') };
const FILED = '2027-01-12';

/** What the folded filings say of a person whose newest candidacy has these fields. */
function lineOf(fields: Partial<PersonCandidacyView>): string | null {
  const [candidacy] = personDetailWithPartyFixture.candidacies;
  if (candidacy === undefined) {
    throw new Error('The fixture has no candidacy.');
  }
  const facts: PersonFacts = {
    person: {
      ...personDetailWithPartyFixture,
      candidacies: [{ ...candidacy, electionDate: '2027-11-02', ...fields }],
    },
    depth: {
      party: {
        party: null,
        fusion: [],
        partisan: null,
        proof: null,
        disputed: false,
        sourceUrl: null,
      },
      nextElection: { value: null, proof: null, kind: null, isTheirs: null },
    },
    seats: [],
    roles: [],
    facts: [],
    soliciting: false,
    record: null,
    funding: null,
  };
  return filingsLine(facts, t, ctx);
}

/** The history of a candidacy that came to `status` from its first step. */
function historyOf(
  first: CandidacyStatus,
  status: CandidacyStatus,
): PersonCandidacyView['statusHistory'] {
  const steps = first === status ? [first] : [first, status];
  return steps.map((step, index) => ({
    status: step,
    on: index === 0 ? FILED : '2027-01-20',
    dayKnown: index === 0,
    sourceUrl: null,
  }));
}

describe('the line of the folded filings', () => {
  const ELECTION = 'Election on Nov 2, 2027';

  it('says a filing of a filing alone, over every status', () => {
    const said: Record<CandidacyStatus, string> = {
      committee_registered: `Committee registered · ${ELECTION}`,
      filed: 'Filed Jan 12, 2027',
      qualified: 'Filed Jan 12, 2027',
      on_ballot: 'Filed Jan 12, 2027',
      advanced: 'Filed Jan 12, 2027',
      won: 'Filed Jan 12, 2027',
      lost: 'Filed Jan 12, 2027',
      // Who left the race is not said to stand in it.
      withdrawn: `No longer running · ${ELECTION}`,
      disqualified: `Disqualified · ${ELECTION}`,
    };
    for (const [status, line] of Object.entries(said) as [CandidacyStatus, string][]) {
      const first = status === 'committee_registered' ? status : 'filed';
      const statusHistory = historyOf(first, status);
      expect(lineOf({ status, statusHistory, filedOn: FILED }), status).toBe(line);
    }
  });

  it('never takes the day a committee was registered for the day of a filing', () => {
    for (const [status, word] of [
      ['filed', 'Filed'],
      ['qualified', 'Qualified'],
      ['on_ballot', 'On ballot'],
      ['withdrawn', 'No longer running'],
    ] as const) {
      const statusHistory = historyOf('committee_registered', status);
      expect(lineOf({ status, statusHistory, filedOn: FILED }), status).toBe(
        `${word} · ${ELECTION}`,
      );
    }
    // The same without a history.
    expect(lineOf({ status: 'committee_registered', statusHistory: [], filedOn: FILED })).toBe(
      `Committee registered · ${ELECTION}`,
    );
  });

  it('says how far the race got where no day of a filing is on file', () => {
    expect(lineOf({ status: 'filed', statusHistory: [], filedOn: null })).toBe(
      `Filed · ${ELECTION}`,
    );
  });
});

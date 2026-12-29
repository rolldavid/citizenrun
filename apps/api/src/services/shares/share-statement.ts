import { createHash } from 'node:crypto';
import { nameKey, parseName, seatsNotKnown, soleRunOf } from '@citizenrun/shared';
import type { OfficeSummary, ResultView, SharePerson, ShareStatement } from '@citizenrun/shared';
import type { ShareMoneyFact } from '../funding/share-facts.ts';
import type { ShareVoteFact } from '../records/share-facts.ts';

// The large sentence of a card as a template and its values (D-1160), and the digest that tells
// whether a vote or a result was corrected since it was shared: it cannot be read back. No sentence is
// written here.

type ShownVote = Extract<ShareVoteFact, { state: 'shown' }>;
type ShownMoney = Extract<ShareMoneyFact, { state: 'shown' }>;

/** The days filing for the office is still ahead or open; a deadline that passed is no longer said. */
export function filingAhead(office: OfficeSummary): string | null {
  return office.filingDeadline !== null &&
    office.filingStatus !== 'closed' &&
    office.filingStatus !== 'no_election'
    ? office.filingDeadline.date
    : null;
}

export function officeStatement(office: OfficeSummary): ShareStatement {
  const values = { office: office.title, place: office.jurisdiction.name, state: office.state };
  if (office.endedOn !== null) {
    return { template: 'share.office_ended', values: { ...values, endedOn: office.endedOn } };
  }
  if (office.retiredAt !== null) {
    return { template: 'share.office_retired', values };
  }
  const closesOn = filingAhead(office);
  return closesOn === null
    ? { template: 'share.office', values }
    : {
        template: 'share.office_filing',
        values: {
          ...values,
          closesOn,
          confidence: office.fieldMeta.filingDeadline?.confidence ?? null,
        },
      };
}

export function personStatement(person: SharePerson): ShareStatement {
  const { name, office } = person;
  if (office === null) {
    return { template: 'share.person', values: { name } };
  }
  const values = { name, office: office.title, place: office.place };
  switch (person.standing) {
    case 'holds':
      return { template: 'share.person_holds', values: { ...values, since: person.since } };
    case 'term_ended':
      return person.until === null
        ? { template: 'share.person_held', values }
        : { template: 'share.person_term_ended', values: { ...values, endedOn: person.until } };
    case 'candidate':
      return {
        template: 'share.person_candidate',
        values: { ...values, electionDate: person.electionDate },
      };
    case 'held':
      return { template: 'share.person_held', values };
    case 'none':
      return { template: 'share.person', values: { name } };
  }
}

export function voteStatement(name: string, vote: ShownVote): ShareStatement {
  return {
    template: vote.onMotion ? 'share.vote_motion' : 'share.vote',
    values: { name, option: vote.option, identifier: vote.measure.identifier },
  };
}

export function moneyStatement(name: string, money: ShownMoney): ShareStatement {
  return {
    template: 'share.money',
    values: {
      name,
      raisedCents: money.raisedCents,
      cycle: money.cycle,
      level: money.level,
      through: money.through,
    },
  };
}

/** A result's sentence, by the rules of the results poster: nobody won alone where that is not known. */
export function resultStatement(office: OfficeSummary, result: ResultView): ShareStatement {
  const values = {
    office: office.title,
    place: office.jurisdiction.name,
    electionDate: result.electionDate,
    certified: result.certified,
  };
  if (result.retention !== null) {
    return {
      template: 'share.result_retention',
      values: {
        ...values,
        retained: result.retention.retained,
        yesPct: result.retention.yesPct,
      },
    };
  }
  const winners = (result.candidates ?? []).filter((candidate) => candidate.winner);
  // Without the names, one winner is known of an office of one seat alone.
  const several =
    seatsNotKnown(office) ||
    winners.length > 1 ||
    (result.candidates === null && office.seats !== 1);
  const winner = several ? null : (winners[0]?.name ?? null);
  const sole = soleRunOf(result);
  if (sole !== null) {
    const nobodyElseRan = sole === 'nobody_else';
    return { template: 'share.result_unopposed', values: { ...values, winner, nobodyElseRan } };
  }
  // A list of candidates without a winner: a first round that nobody won.
  const undecided = result.candidates !== null && winners.length === 0;
  if (result.marginVotes === null || undecided) {
    return { template: 'share.result_in', values };
  }
  return several
    ? { template: 'share.result_decided', values: { ...values, count: result.marginVotes } }
    : { template: 'share.result_won', values: { ...values, winner, count: result.marginVotes } };
}

// A digest is 64 hexadecimal digits: 32 of the fact, 16 of a count and 16 of a surname, or of an outcome
// that names no one winner.
const FACT = 32;
const PART = 16;
/** The part of a value the record does not give. */
const NOT_GIVEN = '0'.repeat(PART);

type Fact = {
  /** What is said at all: a difference here is a correction. */
  what: readonly unknown[];
  /** The margin or the share; a word where there was no opponent. */
  count?: number | 'unopposed' | null;
  /** Null where it is not given; a word for an outcome that names no one winner. */
  outcome?: { name: string } | 'nobody' | 'several' | 'retained' | 'removed' | null;
};

function part(length: number, ...values: unknown[]): string {
  return createHash('sha256').update(JSON.stringify(values)).digest('hex').slice(0, length);
}

/** Of a winner the last word of the surname: `ROE, J. ANN`, `Jane Roe Jr.` and `Janie Roe` are one. */
function outcomePart(outcome: Fact['outcome']): string {
  if (outcome === undefined || outcome === null) {
    return NOT_GIVEN;
  }
  if (typeof outcome === 'string') {
    return part(PART, 'outcome', outcome);
  }
  const { last } = parseName(outcome.name);
  const surname = (nameKey(null, last) ?? nameKey(outcome.name, null))?.split(' ').at(-1);
  return part(PART, 'surname', surname ?? outcome.name);
}

function digestOf({ what, count = null, outcome }: Fact): string {
  return [
    part(FACT, what),
    count === null ? NOT_GIVEN : part(PART, 'count', count),
    outcomePart(outcome),
  ].join('');
}

/** The digest of a statement whose changes are not told as corrections. */
export function shareDigest(statement: ShareStatement): string {
  return digestOf({ what: [statement.template, statement.values] });
}

/** Of a vote: how it was cast and on what. A name spelled another way is no part of it. */
export function voteDigest(vote: ShownVote): string {
  return digestOf({ what: ['vote', vote.onMotion, vote.option, vote.measure.key] });
}

/** Of a result: who won and by how much. A result certified as it stood is no correction. */
export function resultDigest(result: ResultView): string {
  const { electionDate, retention } = result;
  if (retention !== null) {
    return digestOf({
      what: ['retention', electionDate],
      count: retention.yesPct,
      outcome: retention.retained === null ? null : retention.retained ? 'retained' : 'removed',
    });
  }
  const unopposed = soleRunOf(result) !== null;
  const [first, ...others] = (result.candidates ?? []).filter((candidate) => candidate.winner);
  let outcome: Fact['outcome'] = null;
  if (first !== undefined) {
    outcome = others.length > 0 ? 'several' : { name: first.name };
  } else if (result.candidates !== null && !unopposed) {
    outcome = 'nobody';
  }
  return digestOf({
    what: ['contest', electionDate],
    // A margin that becomes "no opponent" is a correction; learning that there was none is not.
    count: unopposed ? 'unopposed' : result.marginVotes,
    outcome,
  });
}

/**
 * Whether two digests are of the same fact. What one of them was not given is filled in, not
 * corrected: the names, the margin, or that there was no opponent.
 */
export function sameFact(one: string, other: string): boolean {
  if (one.slice(0, FACT) !== other.slice(0, FACT)) {
    return false;
  }
  return [FACT, FACT + PART].every((at) => {
    const [a, b] = [one.slice(at, at + PART), other.slice(at, at + PART)];
    return a === b || a === NOT_GIVEN || b === NOT_GIVEN;
  });
}

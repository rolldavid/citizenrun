import { createHash } from 'node:crypto';
import { nameKey, parseName, seatsNotKnown } from '@citizenrun/shared';
import type { OfficeSummary, ResultView, SharePerson, ShareStatement } from '@citizenrun/shared';
import type { ShareMoneyFact } from '../funding/share-facts.ts';
import type { ShareVoteFact } from '../records/share-facts.ts';

// The large sentence of a card as a template and its values (D-1160), and the digest that tells
// whether a vote or a result was corrected since it was shared. No sentence is written here.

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
  if (result.contested === false) {
    return { template: 'share.result_unopposed', values: { ...values, winner } };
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

/**
 * A digest of the fact a statement says: of a vote, how it was cast and on what; of a result, who won
 * and by how much. A name spelled another way, two people merged or a result certified as it stood
 * is no correction, so none of them is part of it. The digest holds no value and cannot be read back.
 */
export function shareDigest(statement: ShareStatement, measureKey: string | null): string {
  return createHash('sha256')
    .update(JSON.stringify([statement.template, factOf(statement, measureKey)]))
    .digest('hex');
}

/**
 * Who won, whatever way a source writes the name. A result holds names and no ids, so a winner is
 * told from another by the last word of the surname: `ROE, J. ANN` and `Jane Roe Jr.` are one.
 */
function winnerKey(winner: string | null): string | null {
  if (winner === null) {
    return null;
  }
  const surname = nameKey(null, parseName(winner).last) ?? nameKey(winner, null);
  return surname?.split(' ').at(-1) ?? winner;
}

function factOf(statement: ShareStatement, measureKey: string | null): unknown[] {
  switch (statement.template) {
    case 'share.vote':
    case 'share.vote_motion':
      return [statement.values.option, measureKey];
    case 'share.result_won':
      return [
        statement.values.electionDate,
        winnerKey(statement.values.winner),
        statement.values.count,
      ];
    case 'share.result_decided':
      return [statement.values.electionDate, statement.values.count];
    case 'share.result_unopposed':
      return [statement.values.electionDate, winnerKey(statement.values.winner)];
    case 'share.result_retention':
      return [statement.values.electionDate, statement.values.retained, statement.values.yesPct];
    case 'share.result_in':
      return [statement.values.electionDate];
    case 'share.office':
    case 'share.office_filing':
    case 'share.office_ended':
    case 'share.office_retired':
    case 'share.person_holds':
    case 'share.person_term_ended':
    case 'share.person_candidate':
    case 'share.person_held':
    case 'share.person':
    case 'share.money':
      return Object.entries(statement.values);
  }
}

import { seatVoteOf } from '../office/what-comes-next.ts';
import type { SeatVote } from '../office/what-comes-next.ts';
import type { PartyLabel } from '../party/label.ts';
import type {
  FieldMeta,
  NameProof,
  OfficeDetail,
  OfficeLastResult,
  PersonDetail,
  PersonSummary,
  ResultView,
} from '../schemas/index.ts';
import { seatsNotKnown } from '../text/seats-known.ts';
import { sentOrNull } from '../text/sent-or-null.ts';
import type {
  DerivedFrom,
  DerivedRule,
  HeldName,
  OfficeDepth,
  PartyFacts,
  PersonDepth,
  Proof,
  ResultDepth,
} from './depth.types.ts';

// The one mapper from the API's depth fields to the depth shapes (D-944, D-943 item 5). A field the
// API renames is fixed here alone; a fact the API does not send is null, never guessed.

/** The test ids of the depth parts, as the screens and the journeys name them. */
export const DEPTH_TEST_IDS = {
  officeElectoral: 'office.electoral',
  officeResultTurnout: 'office.result-turnout',
  officeResultRetention: 'office.result-retention',
  officeNoticePartySeat: 'office.notice-party-seat',
} as const;

/** The office type of a party's precinct seat (D-942 O-F). */
const PARTY_PRECINCT_SEAT = 'party-precinct-committee';

/** How each derivation rule reads (D-942 O-A). */
const KIND_BY_RULE: Readonly<Record<DerivedRule, DerivedFrom['kind']>> = {
  result_cycle: 'result',
  result_winner: 'result',
  no_filing_after_close: 'candidate_list',
  term_count: 'term_count',
};

/** The API names the rule and how many rows it read, not the year or the row's link. */
function derivedFromOf(rule: DerivedRule): DerivedFrom {
  return { kind: KIND_BY_RULE[rule], rule, year: null, sourceUrl: null };
}

/** The proof of one value from its FieldMeta; null when the value has none. */
export function proofOf(meta: FieldMeta | null | undefined): Proof | null {
  if (meta === null || meta === undefined) {
    return null;
  }
  const { derived } = meta;
  return {
    meta,
    derivedFrom: derived === undefined ? null : derivedFromOf(derived.rule),
    // Absent where the source is on no rhythm we keep, and in an answer from before it was sent.
    cadence: meta.cadence ?? null,
    conflict:
      meta.conflict === null || meta.conflict.length === 0
        ? null
        : meta.conflict.map((claim) => ({
            value: claim.value,
            sourceUrl: claim.sourceUrl,
            checkedAt: claim.checkedAt,
            ...(claim.sourceWithheld === true ? { sourceWithheld: true as const } : {}),
          })),
    asOf: meta.asOf,
    stale: meta.stale,
  };
}

/** The proof of a holder's name (D-1140). It has no quote; an answer without the key has no proof. */
function nameProofOf(sent: NameProof | null | undefined, held: boolean): HeldName | null {
  if (sent === null || sent === undefined) {
    return null;
  }
  const { sourceUrl, confidence, checkedAt, derivedRule, disputed, sourceWithheld } = sent;
  const asOf = checkedAt.slice(0, 10);
  // Nobody looks again for who holds a seat that closed, so its day is no longer late.
  const stale = held && sent.stale;
  return {
    meta: {
      sourceUrl,
      quote: null,
      confidence,
      checkedAt,
      ruleCitation: null,
      asOf,
      stale,
      secondSourceUrl: null,
      conflict: null,
      ...(sourceWithheld ? { sourceWithheld } : {}),
    },
    derivedFrom: derivedRule === null ? null : derivedFromOf(derivedRule),
    cadence: stale ? null : sentOrNull(sent.cadence),
    conflict: null,
    asOf,
    stale,
    disputed,
    statedOn: sentOrNull(sent.statedOn),
    statedBy: sentOrNull(sent.statedBy),
  };
}

/** The proof of a party label that carries a source but no FieldMeta (a seat's or race's label). */
function labelProof(label: PartyLabel): Proof | null {
  if (label.sourceUrl === null && label.asOf === null) {
    return null;
  }
  return {
    meta: null,
    derivedFrom: null,
    cadence: null,
    conflict: null,
    asOf: label.asOf,
    stale: label.stale,
  };
}

/**
 * A person's party facts as a seat's ballot reads them (D-944). `label` is the party in the seat's
 * or race's context where the API sends one, else the person's own; `meta` is the party's full
 * proof where the API sends one. The party is never defaulted: no key is null.
 */
export function partyFactsOf(
  person: PersonSummary,
  partisan: boolean | null,
  label: PartyLabel = person.partyLabel,
  meta?: FieldMeta | null,
): PartyFacts {
  const party = label.key ?? (label.kind === 'independent' ? 'independent' : person.party);
  const proof = meta === null || meta === undefined ? labelProof(label) : proofOf(meta);
  return {
    party,
    fusion: label.lines.map((line) => line.key).filter((key) => key !== party),
    partisan,
    proof,
    disputed: label.conflict || (proof?.conflict?.length ?? 0) > 0,
    sourceUrl: meta?.sourceUrl ?? label.sourceUrl,
  };
}

/** The year of an ISO date, or null. */
function yearOf(date: string | null): number | null {
  return date === null ? null : Number(date.slice(0, 4));
}

/** A result's turnout: sent with its basis only for the office's newest general (D-942 O-G). */
function turnoutOf(result: ResultView, last: OfficeLastResult | null): ResultDepth['turnout'] {
  if (
    last === null ||
    last.resultId !== result.id ||
    last.turnoutBasis === null ||
    last.turnoutDenominator === null
  ) {
    return null;
  }
  const base = {
    basis: last.turnoutBasis,
    base: last.turnoutDenominator,
    baseYear:
      last.turnoutBasis === 'adults' ? last.turnoutPopulationYear : yearOf(last.turnoutAsOf),
  };
  // The second count is of registered voters: it disputes a share of them, and no share of adults.
  if (last.turnoutConflict !== null && last.turnoutBasis === 'registered') {
    return last.totalVotes === null ||
      last.turnoutDenominator <= 0 ||
      last.turnoutConflict.registered <= 0
      ? null
      : {
          ...base,
          rateBp: null,
          disputed: {
            ballots: last.totalVotes,
            counts: [
              {
                registered: last.turnoutDenominator,
                asOf: last.turnoutAsOf,
                sourceUrl: last.turnoutSourceUrl,
              },
              {
                registered: last.turnoutConflict.registered,
                asOf: last.turnoutConflict.asOf,
                sourceUrl: last.turnoutConflict.sourceUrl,
              },
            ],
          },
        };
  }
  return last.turnoutRate === null
    ? null
    : {
        ...base,
        // turnoutRate is a percentage to one decimal; a basis point is a hundredth of one.
        rateBp: Math.round(last.turnoutRate * 100),
        disputed: null,
      };
}

function resultDepthOf(result: ResultView, last: OfficeLastResult | null): ResultDepth {
  const winners = (result.candidates ?? []).filter((candidate) => candidate.winner);
  return {
    resultId: result.id,
    turnout: turnoutOf(result, last),
    retention:
      result.retention === null
        ? null
        : {
            yes: result.retention.yesVotes,
            no: result.retention.noVotes,
            retained: result.retention.retained,
          },
    // A race with one winner names its party; several winners name none here.
    winnerParty: winners.length === 1 ? (winners[0]?.party ?? null) : null,
    // A result carries its source and date but no FieldMeta.
    proof: null,
  };
}

/** Whether a holder faces the office's next election as a retention vote. */
function retentionNextOf(
  office: OfficeDetail,
  holder: OfficeDetail['officeholders'][number],
): string | null {
  const next = office.nextElection;
  if (next === null || next.kind !== 'retention') {
    return null;
  }
  const upNext = holder.seatUpNext ?? (!seatsNotKnown(office) && office.seats === 1 ? true : null);
  return upNext === true ? next.electionDate : null;
}

/** A party's precinct seat: the party of the primary that elects it and the precinct (D-942 O-F). */
function partySeatOf(office: OfficeDetail): OfficeDepth['partySeat'] {
  if (office.officeTypeId !== PARTY_PRECINCT_SEAT) {
    return null;
  }
  const party = office.nextElection?.party ?? office.nextElectionDetail?.party ?? null;
  if (party === null) {
    return null;
  }
  return {
    party,
    precinctLabel: office.district.name,
    // What the law says of a caucus or a meeting is no footing for a primary.
    proof:
      office.partySelection === 'primary_ballot' ? proofOf(office.fieldMeta.partySelection) : null,
  };
}

function proofsOf(fieldMeta: OfficeDetail['fieldMeta']): Record<string, Proof> {
  const proofs: Record<string, Proof> = {};
  for (const [key, meta] of Object.entries(fieldMeta)) {
    const proof = proofOf(meta);
    if (proof !== null) {
      proofs[key] = proof;
    }
  }
  return proofs;
}

/** The office page's depth facts, in the API's order. */
export function officeDepthOf(office: OfficeDetail): OfficeDepth {
  const { electoral } = office;
  return {
    holders: office.officeholders.map((holder) => ({
      personId: holder.person.id,
      name: nameProofOf(sentOrNull(holder.nameProof), sentOrNull(holder.until) === null),
      party: partyFactsOf(holder.person, office.partisan, holder.partyLabel),
      since: { value: holder.since, proof: proofOf(holder.fieldMeta.since) },
      termEndsOn: { value: holder.termEnd, proof: proofOf(holder.fieldMeta.termEnd) },
      termEndedOn: {
        value: sentOrNull(holder.termEndedOn),
        proof: proofOf(holder.fieldMeta.termEndedOn),
      },
      retentionNext: retentionNextOf(office, holder),
    })),
    candidates: office.candidates.map((candidacy) => ({
      candidacyId: candidacy.id,
      party: partyFactsOf(candidacy.person, office.partisan, candidacy.partyLabel),
    })),
    pay: {
      amount: { value: office.payAmountCents, proof: proofOf(office.fieldMeta.payAmountCents) },
      max: { value: office.payMaxCents, proof: proofOf(office.fieldMeta.payMaxCents) },
      maxPeriod: office.payMaxPeriod,
    },
    meetings: { value: office.meetingTimes, proof: proofOf(office.fieldMeta.meetingTimes) },
    budget: {
      cents: { value: office.budget.cents, proof: proofOf(office.budget.meta) },
      year: office.budget.year,
      // The API does not send the budget's basis yet.
      basis: null,
    },
    results: office.results.map((result) => resultDepthOf(result, office.lastResult)),
    electoral:
      electoral === null ||
      electoral.electoralVotesToWin === null ||
      electoral.totalElectors === null
        ? null
        : {
            votesToWin: electoral.electoralVotesToWin,
            total: electoral.totalElectors,
            proof: null,
            // The API does not send the joint ticket's office yet.
            jointTicketWith: null,
          },
    partySeat: partySeatOf(office),
    proofs: proofsOf(office.fieldMeta),
  };
}

/** The office of a person's current seat, as far as the person page reads it. */
export type SeatOfficeFacts = {
  partisan: OfficeDetail['partisan'];
  /** Absent from the page of a server that does not send it yet: no date is said then. */
  nextVote?: SeatVote | null | undefined;
};

/** The same from the office itself, for the person whose seat it is. */
export function seatFactsOf(office: OfficeDetail, personId: string, now: Date): SeatOfficeFacts {
  const seats = office.officeholders
    .filter(({ person }) => person.id === personId)
    .map(({ seatUpNext }) => seatUpNext);
  return { partisan: office.partisan, nextVote: seatVoteOf(office, seats, now) };
}

/** The person page's depth facts; `seatOffice` is the current seat's office once it has loaded. */
export function personDepthOf(
  person: PersonDetail,
  seatOffice: SeatOfficeFacts | null = null,
): PersonDepth {
  const current = person.seats.find((seat) => seat.current) ?? null;
  const partisan =
    seatOffice?.partisan ?? (current?.partyLabel.kind === 'nonpartisan' ? false : null);
  const next = seatOffice?.nextVote ?? null;
  return {
    party: partyFactsOf(
      person,
      partisan,
      current?.partyLabel ?? person.partyLabel,
      person.fieldMeta.party,
    ),
    seats: person.seats.map((seat) => {
      const fieldMeta = sentOrNull(seat.fieldMeta);
      return {
        officeId: seat.office.id,
        name: nameProofOf(sentOrNull(seat.nameProof), seat.current),
        since: { value: seat.since, proof: proofOf(fieldMeta?.since) },
        termEndsOn: { value: seat.termEnd, proof: proofOf(fieldMeta?.termEnd) },
        termEndedOn: {
          value: sentOrNull(seat.termEndedOn),
          proof: proofOf(fieldMeta?.termEndedOn),
        },
      };
    }),
    nextElection: {
      value: next?.electionDate ?? null,
      proof: next === null ? null : proofOf(next.electionDateMeta),
      kind: next?.kind ?? null,
      isTheirs: next?.isTheirs ?? null,
    },
  };
}

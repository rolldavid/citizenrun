// The election a Louisiana candidate inquiry row is for. The inquiry lists candidates by election
// date (its Election Date choices are written MM/DD/YYYY): the date comes from the choice, and the
// kind and party from that office's election on the date in the parse context. Louisiana's October
// primary stays `primary` here, though it can elect outright (D-329); certified results close it.
import type { ElectionKind } from '@citizenrun/shared';
import type { ContestElection, ParseContext } from '../../types.ts';

const LABEL_DATE = /(?<!\d)(\d{1,2})\/(\d{1,2})\/(\d{4})(?!\d)/;

/** The ISO date of a `MM/DD/YYYY` label (with ` #<n>` page suffixes and other words around it), or null. */
export function laLabelDate(label: string): string | null {
  const match = LABEL_DATE.exec(label);
  if (match === null) {
    return null;
  }
  const [year, month, day] = [Number(match[3]), Number(match[1]), Number(match[2])];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date.toISOString().slice(0, 10);
}

type Resolved = {
  readonly date: string;
  readonly kind: ElectionKind;
  readonly party: string | null;
};

function resolved(election: ContestElection): Resolved {
  return { date: election.date, kind: election.kind, party: election.party };
}

/**
 * The election of a row: the date from the label; with an office, that office's election on the date
 * (when several, the one whose party equals `candidateParty`, a closed party primary; else the
 * one with no party); without an office, or when the office has none on the date, the date with the
 * kind every Louisiana election of the context on that date shares, party null. Null when the label
 * has no date or the elections on it do not share one kind.
 */
export function resolveLaElection(
  dateLabel: string,
  officeSlug: string | null,
  candidateParty: string | null,
  parse: ParseContext,
): Resolved | null {
  const date = laLabelDate(dateLabel);
  if (date === null) {
    return null;
  }
  const onDate = parse.elections.filter((election) => election.date === date);
  if (officeSlug !== null) {
    const own = onDate.filter((election) => election.officeSlug === officeSlug);
    const [only] = own;
    if (own.length === 1 && only !== undefined) {
      return resolved(only);
    }
    const partyPrimary =
      candidateParty === null
        ? undefined
        : own.find((election) => election.party === candidateParty);
    const open = own.filter((election) => election.party === null);
    const [single] = open;
    if (partyPrimary !== undefined) {
      return resolved(partyPrimary);
    }
    if (open.length === 1 && single !== undefined) {
      return resolved(single);
    }
  }
  const kinds = [...new Set(onDate.map((election) => election.kind))];
  const [kind] = kinds;
  return kinds.length === 1 && kind !== undefined ? { date, kind, party: null } : null;
}

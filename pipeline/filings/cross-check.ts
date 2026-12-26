// Template cross-checks from candidate lists (PIPE-filings, D-325): office facts a list column states, and
// `not_running` on holders once filing has closed with no incumbent on the list.
import type { Evidence } from '../lib/confidence.ts';
import { factKey } from '../lib/facts.ts';
import type { Fact } from '../lib/facts.ts';
import type { ContestElection, ParseContext } from './types.ts';

const ORIGIN = 's08-filings';

function datasetEvidence(
  value: number | boolean,
  proof: { sourceUrl: string; quote: string; checkedAt: string },
): Evidence {
  return {
    kind: 'dataset',
    value,
    source_url: proof.sourceUrl,
    quote: proof.quote,
    rule_citation: null,
    checked_at: proof.checkedAt,
  };
}

/** A `dataset` evidence fact on an office from a list column, quoted from the row's identifiers (P8-10). */
export function datasetFact(input: {
  table: 'offices';
  key: string;
  field: 'seats' | 'term_years' | 'partisan';
  value: number | boolean;
  sourceUrl: string;
  quote: string;
  checkedAt: string;
}): Fact {
  return {
    table: input.table,
    key: input.key,
    field: input.field,
    value: input.value,
    evidence: datasetEvidence(input.value, input),
    origin: ORIGIN,
  };
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function sameValue(a: Fact['value'], b: Fact['value']): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** One fact per office, table and field; values that disagree across rows are dropped and counted. Output in byte order of the fact key. */
export function mergeFacts(facts: readonly Fact[]): { facts: Fact[]; conflicts: number } {
  const groups = new Map<string, Fact[]>();
  for (const fact of facts) {
    const key = factKey(fact);
    const group = groups.get(key);
    if (group === undefined) {
      groups.set(key, [fact]);
    } else {
      group.push(fact);
    }
  }
  const kept: Fact[] = [];
  let conflicts = 0;
  for (const key of [...groups.keys()].sort(byteOrder)) {
    const group = groups.get(key) ?? [];
    const first = group[0];
    if (first === undefined) {
      continue;
    }
    if (group.every((fact) => sameValue(fact.value, first.value))) {
      kept.push(first);
    } else {
      conflicts += 1;
    }
  }
  return { facts: kept, conflicts };
}

/** The elections of the office's next election date on or after today, or none. */
function nextElections(parse: ParseContext, officeSlug: string): readonly ContestElection[] {
  const upcoming = parse.elections.filter(
    (election) => election.officeSlug === officeSlug && election.date >= parse.today,
  );
  if (upcoming.length === 0) {
    return [];
  }
  const date = upcoming.map((election) => election.date).sort()[0];
  return upcoming.filter((election) => election.date === date);
}

/**
 * `not_running = true` on the current holders whose seat is up next, once every track of the office's next election has closed,
 * when no candidate filed for the office is flagged incumbent. Only for lists that carry an incumbency flag.
 * A track closed when its `closes_on` is before today; a next election with no track, or with a track whose `closes_on` is null
 * or today or later, gives no fact. It is a lead for stage 10, which looks for the holder's name on the lists and writes
 * the value with its derived proof: nobody flagged is not the holder's word (PIPE-derived step 2).
 */
export function notRunningFacts(input: {
  parse: ParseContext;
  officeSlug: string;
  anyIncumbentFiled: boolean;
  sourceUrl: string;
  checkedAt: string;
}): Fact[] {
  const { parse, officeSlug } = input;
  if (input.anyIncumbentFiled) {
    return [];
  }
  const elections = new Set(nextElections(parse, officeSlug).map((election) => election.key));
  const tracks = parse.tracks.filter((track) => elections.has(track.electionKey));
  if (
    tracks.length === 0 ||
    !tracks.every((track) => track.closesOn !== null && track.closesOn < parse.today)
  ) {
    return [];
  }
  return parse.officeholders
    .filter(
      (holder) =>
        holder.officeSlug === officeSlug &&
        holder.seatUpNext === true &&
        (holder.until === null || holder.until >= parse.today),
    )
    .map((holder) => ({
      table: 'officeholders' as const,
      key: holder.key,
      field: 'not_running',
      value: true,
      evidence: {
        kind: 'dataset' as const,
        value: true,
        source_url: input.sourceUrl,
        // A flag no row carries: there are no words of the list to quote.
        quote: null,
        rule_citation: null,
        checked_at: input.checkedAt,
      },
      origin: ORIGIN,
    }));
}

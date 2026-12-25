// Office facts from Virginia's list pages: the term from each row, and `not_running` on holders
// once filing has closed with no candidate of the office flagged incumbent. The quote names the
// row's office, never a candidate.
import type { Fact } from '../../../lib/facts.ts';
import { datasetFact, notRunningFacts } from '../../cross-check.ts';
import type { ParseContext } from '../../types.ts';

const TERM = /^(\d{1,2})\s*years?$/i;

/** The quote of a row's office facts: `<Locality> | <Office> | <District> | Seats: <seats> | Term: <term>`. */
export function vaQuote(row: {
  readonly locality: string;
  readonly office: string;
  readonly district: string;
  readonly seats: string;
  readonly term: string;
}): string {
  return `${row.locality} | ${row.office} | ${row.district} | Seats: ${row.seats} | Term: ${row.term}`;
}

/**
 * The `term_years` fact of one row on its office; none without an office or for a cell in another
 * form. The list's `Number of Seats` column is seats up in this cycle, not board size.
 */
export function vaRowFacts(input: {
  readonly officeSlug: string | null;
  readonly seatsText: string;
  readonly termText: string;
  readonly quote: string;
  readonly sourceUrl: string;
  readonly checkedAt: string;
}): readonly Fact[] {
  if (input.officeSlug === null) {
    return [];
  }
  const facts: Fact[] = [];
  const proof = { sourceUrl: input.sourceUrl, quote: input.quote, checkedAt: input.checkedAt };
  const term = TERM.exec(input.termText.trim());
  if (term !== null && Number(term[1]) > 0) {
    facts.push(
      datasetFact({
        table: 'offices',
        key: input.officeSlug,
        field: 'term_years',
        value: Number(term[1]),
        ...proof,
      }),
    );
  }
  return facts;
}

/** `not_running` for each office of one page whose rows name no incumbent, once its filing has closed (notRunningFacts). */
export function vaNotRunningFacts(input: {
  readonly parse: ParseContext;
  readonly rowsByOffice: ReadonlyMap<string, readonly { readonly incumbentText: string }[]>;
  readonly sourceUrl: string;
  readonly checkedAt: string;
}): readonly Fact[] {
  const facts: Fact[] = [];
  for (const [officeSlug, rows] of input.rowsByOffice) {
    facts.push(
      ...notRunningFacts({
        parse: input.parse,
        officeSlug,
        anyIncumbentFiled: rows.some((row) => row.incumbentText.trim().toLowerCase() === 'yes'),
        sourceUrl: input.sourceUrl,
        checkedAt: input.checkedAt,
      }),
    );
  }
  return facts;
}

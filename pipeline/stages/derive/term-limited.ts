// PIPE-derived step 3: "term-limited" from a holder's terms in the office counted against the
// office's cited limit. Congress has no limit (U.S. Constitution, Article I). Pure.
import { SafeUrlSchema } from '@citizenrun/shared';
import type { BOffice, BOfficeholder, FieldMetaRow } from '@citizenrun/shared';
import type { CitedNode } from '../../templates/cited.ts';
import { HOUSE_TERM, SENATE_TERM } from '../federal.ts';
import type { TermHistory } from './histories.ts';
import { DERIVE_STAGE, bump, byteOrder, isCurrentHolder, proofEvidence } from './output.ts';
import type { Counts, DerivedFact } from './output.ts';

/** The constitutional clause each chamber's term is set by, which sets no limit on terms. */
const CONGRESS_TERMS: Readonly<Record<string, CitedNode>> = {
  'us-house': HOUSE_TERM,
  'us-senate': SENATE_TERM,
};

export type TermLimitedInput = {
  readonly today: string;
  readonly offices: readonly BOffice[];
  /** The sourced holders of the state. */
  readonly holders: readonly BOfficeholder[];
  readonly history: (holder: BOfficeholder, termYears: number) => TermHistory | null;
};

/** true when the consecutive terms reach the limit; false when one more stays within it; else null. */
export function limitValue(history: TermHistory, limit: number): boolean | null {
  if (history.consecutive >= limit) return true;
  if (history.lifetime + 1 <= limit) return false;
  return null;
}

function fact(holder: BOfficeholder, value: boolean, meta: FieldMetaRow): DerivedFact {
  return {
    table: 'officeholders',
    key: holder.source_key,
    field: 'term_limited',
    value,
    evidence: proofEvidence(value, meta),
    origin: DERIVE_STAGE,
    meta,
  };
}

/**
 * `term_limited` facts on the current holders of offices with a cited limit, and of Congress
 * (PIPE-derived step 3).
 */
export function termLimited(
  input: TermLimitedInput,
  now: Date,
): { facts: DerivedFact[]; counts: Counts } {
  const counts: Counts = {};
  const offices = new Map(input.offices.map((office) => [office.slug, office]));
  const facts: DerivedFact[] = [];
  const holders = [...input.holders]
    .filter((holder) => isCurrentHolder(holder, input.today))
    .sort((a, b) => byteOrder(a.source_key, b.source_key));
  for (const holder of holders) {
    const office = offices.get(holder.office_key);
    if (office === undefined) continue;
    const congress = CONGRESS_TERMS[office.office_type_id];
    if (congress !== undefined) {
      facts.push(
        fact(holder, false, {
          source_url: congress.source_url,
          quote: congress.quote,
          confidence: 'medium',
          checked_at: now.toISOString(),
          rule_citation: congress.citation,
          derived: { rule: 'term_count', inputs: [office.slug] },
        }),
      );
      bump(counts, 'term_limited_false');
      continue;
    }
    const limit = office.term_limit_terms;
    if (limit === null || office.term_years === null) continue;
    const history = input.history(holder, office.term_years);
    if (history === null) {
      bump(counts, 'term_history_unknown');
      continue;
    }
    const value = limitValue(history, limit);
    if (value === null) {
      bump(counts, 'term_limited_unknown');
      continue;
    }
    const citation = office.field_meta['term_limit_terms']?.rule_citation;
    const meta: FieldMetaRow = {
      source_url: SafeUrlSchema.safeParse(history.sourceUrl).success ? history.sourceUrl : null,
      quote: null,
      confidence: 'low',
      checked_at: history.checkedAt,
      ...(citation === undefined ? {} : { rule_citation: citation }),
      derived: { rule: 'term_count', inputs: [office.slug] },
    };
    facts.push(fact(holder, value, meta));
    bump(counts, value ? 'term_limited_true' : 'term_limited_false');
  }
  return { facts, counts };
}

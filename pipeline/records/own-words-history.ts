// PIPE-own-words step 6 (D-585): the quote history, rebuilt each run over the quotes still on their
// pages. Per person and issue the newest page date is current and each older quote points at the
// next newer one; a quote no longer on its page is not in the input, so it is no longer written.
import { BPersonQuoteSchema } from '@citizenrun/shared/kinds';
import type { z } from 'zod';
import type { OwnWordsSource } from './own-words-sources.ts';

type QuoteRow = z.infer<typeof BPersonQuoteSchema>;

export type LiveQuote = {
  personKey: string;
  issueId: string;
  quote: string;
  quoteKey: string;
  sourceKind: OwnWordsSource['sourceKind'];
  sourceUrl: string;
  pageDate: string;
  checkedAt: string;
  firstSeenOn: string;
};

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/** Newer first: the later page date, then the later first-seen date, then the key in byte order. */
function newerFirst(a: LiveQuote, b: LiveQuote): number {
  return (
    byteOrder(b.pageDate, a.pageDate) ||
    byteOrder(b.firstSeenOn, a.firstSeenOn) ||
    byteOrder(a.quoteKey, b.quoteKey)
  );
}

/** Of two pages holding the same quote: the newer page date, then the earlier first-seen date, then the URL. */
function keepOf(a: LiveQuote, b: LiveQuote): LiveQuote {
  const order =
    byteOrder(b.pageDate, a.pageDate) ||
    byteOrder(a.firstSeenOn, b.firstSeenOn) ||
    byteOrder(a.sourceUrl, b.sourceUrl);
  return order <= 0 ? a : b;
}

/**
 * The `person_quotes` rows of the live quotes, sorted by `source_key`, each parsed with
 * BPersonQuoteSchema: one row per quote key, then per person and issue a chain from the oldest to
 * the current quote (`replaced_by_key` null).
 */
export function rebuildQuoteHistory(live: readonly LiveQuote[]): QuoteRow[] {
  const byKey = new Map<string, LiveQuote>();
  for (const quote of live) {
    const known = byKey.get(quote.quoteKey);
    byKey.set(quote.quoteKey, known === undefined ? quote : keepOf(known, quote));
  }
  const groups = new Map<string, LiveQuote[]>();
  for (const quote of byKey.values()) {
    const group = `${quote.personKey}\n${quote.issueId}`;
    const list = groups.get(group);
    if (list === undefined) groups.set(group, [quote]);
    else list.push(quote);
  }
  const rows: QuoteRow[] = [];
  for (const list of groups.values()) {
    const ordered = [...list].sort(newerFirst);
    ordered.forEach((quote, i) => {
      const newer = i === 0 ? null : (ordered[i - 1] ?? null);
      rows.push(
        BPersonQuoteSchema.parse({
          source_key: quote.quoteKey,
          person_key: quote.personKey,
          issue_id: quote.issueId,
          roll_call_key: null,
          quote: quote.quote,
          source_kind: quote.sourceKind,
          source_url: quote.sourceUrl,
          page_date: quote.pageDate,
          checked_at: quote.checkedAt,
          replaced_by_key: newer === null ? null : newer.quoteKey,
        }),
      );
    });
  }
  return rows.sort((a, b) => byteOrder(a.source_key, b.source_key));
}

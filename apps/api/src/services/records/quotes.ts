import type { Db, Tx } from '@citizenrun/db';
import type { Page, PersonQuote, QuoteSourceKind } from '@citizenrun/shared';
import { QuoteSourceKindSchema } from '@citizenrun/shared';
import { itemUrl, line, ownWordsShown } from '@citizenrun/shared/record';
import type { RecordContext } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { decodeCursor, encodeCursor } from '../../lib/cursor.ts';
import { loadRecordChanges } from './read-changes.ts';
import { ownScopeOf, resolveRecordSection } from './section-gate.ts';

// A person's own words (E-REC-08, and the current quote of each topic of E-REC-01): the quotes
// with a page date that are not a vote explanation, a held quote with its text hidden and a
// withdrawn one left out (D-585; PC12C-10).

type QuotePerson = { id: string; key: string; slug: string };

type QuoteDbRow = {
  id: string;
  source_key: string;
  issue_id: string;
  issue_sort: number;
  topic_name: string;
  quote: string;
  source_kind: string;
  source_url: string;
  page_date: string;
  checked_on: string;
  current: boolean;
};

type QuoteRow = {
  id: string;
  sourceKey: string;
  issueId: string;
  issueSort: number;
  topicName: string;
  quote: string;
  sourceKind: QuoteSourceKind;
  sourceUrl: string;
  pageDate: string;
  checkedOn: string;
  current: boolean;
};

/**
 * The person's served quotes, optionally of one issue or only the current ones. A quote on an issue
 * with no family has no neutral topic name and is not served.
 */
async function quoteRows(
  tx: Db | Tx,
  personId: string,
  q: { issueId: string | null; currentOnly: boolean },
): Promise<QuoteRow[]> {
  // index: person_quotes_person, issues_pkey
  const rows = await tx.execute<QuoteDbRow>(
    sql`select q.id, q.source_key, q.issue_id, i.sort as issue_sort, f.issue_topic_name as topic_name,
               q.quote, q.source_kind, q.source_url, q.page_date::text as page_date,
               to_char(q.checked_at at time zone 'UTC', 'YYYY-MM-DD') as checked_on,
               q.replaced_by is null as current
        from person_quotes q
        join issues i on i.id = q.issue_id
        join lateral (select ff.issue_topic_name from issue_families ff
                      where ff.issue_id = q.issue_id and ff.retired_at is null
                      order by ff.sort limit 1) f on true
        where q.person_id = ${personId}::uuid
          and q.page_date is not null
          and q.roll_call_id is null
          and (${q.issueId}::text is null or q.issue_id = ${q.issueId}::text)
          and (not ${q.currentOnly}::boolean or q.replaced_by is null)`,
    'objects',
  );
  return rows.flatMap((row) => {
    const kind = QuoteSourceKindSchema.safeParse(row.source_kind);
    if (!kind.success) {
      return [];
    }
    return [
      {
        id: row.id,
        sourceKey: row.source_key,
        issueId: row.issue_id,
        issueSort: row.issue_sort,
        topicName: row.topic_name,
        quote: row.quote,
        sourceKind: kind.data,
        sourceUrl: row.source_url,
        pageDate: row.page_date,
        checkedOn: row.checked_on,
        current: row.current,
      },
    ];
  });
}

/** The host of the quote's page, lower case. */
function domainOf(url: string): string {
  return new URL(url).host.toLowerCase();
}

/** The quotes as served: withdrawn ones left out, held ones with their text hidden. */
async function shownQuotes(
  tx: Db | Tx,
  person: QuotePerson,
  rows: readonly QuoteRow[],
): Promise<PersonQuote[]> {
  const changes = await loadRecordChanges(tx, {
    measureKeys: [],
    memberVoteKeys: [],
    claimKeys: [],
    personKeys: [],
    quoteKeys: rows.map((row) => row.sourceKey),
  });
  return rows
    .filter((row) => !changes.withdrawnQuotes.has(row.sourceKey))
    .map((row) => {
      const held = changes.heldQuotes.has(row.sourceKey);
      const sourceDomain = domainOf(row.sourceUrl);
      return {
        id: row.id,
        issueId: row.issueId,
        topicName: row.topicName,
        quote: held ? '' : row.quote,
        sourceKind: row.sourceKind,
        sourceUrl: row.sourceUrl,
        sourceDomain,
        pageDate: row.pageDate,
        checkedOn: row.checkedOn,
        current: row.current,
        line: held
          ? line('record.under_review', {})
          : line('record.has_said', { quote: row.quote, source: sourceDomain, date: row.pageDate }),
        underReview: held,
        itemUrl: itemUrl({
          targetType: 'person_quote',
          targetKey: row.sourceKey,
          personSlug: person.slug,
          committeeFecId: null,
          issueId: row.issueId,
        }),
        reportTarget: { targetType: 'person_quote', targetKey: row.sourceKey },
      };
    });
}

/** The current quote of each issue, held ones included with their text hidden; by issue id. */
export async function currentQuotes(
  tx: Db | Tx,
  person: QuotePerson,
): Promise<Map<string, PersonQuote>> {
  const rows = await quoteRows(tx, person.id, { issueId: null, currentOnly: true });
  const quotes = new Map<string, PersonQuote>();
  for (const quote of await shownQuotes(tx, person, rows)) {
    // One current row per person and issue (person_quotes_one_current).
    quotes.set(quote.issueId, quote);
  }
  return quotes;
}

/** The cursor of E-REC-08: the last item's issue sort, page date and id. */
const QuotesCursorSchema = z.strictObject({
  s: z.number().int(),
  d: z.iso.date(),
  i: z.uuid(),
});

/** Issue order, then the newest page date, then id. */
function byIssueThenNewest(
  a: { issueSort: number; pageDate: string; id: string },
  b: typeof a,
): number {
  if (a.issueSort !== b.issueSort) {
    return a.issueSort - b.issueSort;
  }
  if (a.pageDate !== b.pageDate) {
    return a.pageDate < b.pageDate ? 1 : -1;
  }
  if (a.id === b.id) {
    return 0;
  }
  return a.id < b.id ? -1 : 1;
}

/**
 * E-REC-08: one page of the person's quotes, current and earlier, or `not_found` when the Record
 * section or own words do not show for the person. Writes nothing.
 */
export async function listPersonQuotes(
  tx: Db | Tx,
  ctx: RecordContext,
  input: { personId: string; issueId: string | null; cursor: string | null; limit: number },
): Promise<Page<PersonQuote> | 'not_found'> {
  const after = input.cursor === null ? null : decodeCursor(QuotesCursorSchema, input.cursor);
  const section = await resolveRecordSection(tx, ctx, input.personId);
  if (section === 'not_found' || !ownWordsShown(ctx, ownScopeOf(section))) {
    return 'not_found';
  }
  const person = { id: section.person.id, key: section.person.key, slug: section.person.slug };
  const rows = (
    await quoteRows(tx, person.id, { issueId: input.issueId, currentOnly: false })
  ).sort(byIssueThenNewest);
  const sortOf = new Map(rows.map((row) => [row.id, row.issueSort]));
  const shown = await shownQuotes(tx, person, rows);
  const remaining =
    after === null
      ? shown
      : shown.filter(
          (quote) =>
            byIssueThenNewest(
              { issueSort: sortOf.get(quote.id) ?? 0, pageDate: quote.pageDate, id: quote.id },
              { issueSort: after.s, pageDate: after.d, id: after.i },
            ) > 0,
        );
  const items = remaining.slice(0, input.limit);
  const last = items.at(-1);
  return {
    items,
    nextCursor:
      remaining.length > input.limit && last !== undefined
        ? encodeCursor(QuotesCursorSchema, {
            s: sortOf.get(last.id) ?? 0,
            d: last.pageDate,
            i: last.id,
          })
        : null,
  };
}

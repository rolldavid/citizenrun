import { formatDate } from '@citizenrun/shared';
import type { TFunction, WinRecordTopic } from '@citizenrun/shared';
import type { CardContext } from '@citizenrun/cards';

import type { PositionView } from '@/lib/view-models/win.types';
import type { PositionSummaryProps } from '@/ui/components/position-summary';

import { formatList } from './list';
import { sourceDomain } from './present-sources';
import { recordSentences } from './present-win';

// A person's position on one issue as C-PositionSummary draws it (D-943, D-948). A model's
// sentences are data and are drawn as sent; a fixed rule's are L-win-path's record sentences,
// rendered from the facts the API sends. The two differ in the provenance line and nowhere else.

/** What a position's sentences are rendered with. */
export type PositionContext = CardContext & {
  /** The person the position is of, as the record sentences name them. */
  personName: string;
};

/** What a page binds a summary to. */
export type PositionBind = Pick<
  PositionSummaryProps,
  'open' | 'onToggle' | 'onOpenLink' | 'testID'
>;

type Quote = PositionSummaryProps['quotes'][number];

/** The facts of a template entry as the topic L-win-path's record sentences are rendered from. */
function topicOf(view: PositionView): WinRecordTopic {
  const { latest } = view.facts;
  return {
    issueId: view.issueId,
    topicName: view.topicName,
    stage: 'listed',
    counts: [],
    latest: latest === null ? [] : [{ ...latest, links: [] }],
    listedCount: view.facts.listedCount,
    ownWords: view.facts.ownWords,
    votesHref: view.recordHref,
    positionSummary: null,
  };
}

/** The summary's words: a model's sentences as sent, else the record sentences of the fixed rule. */
function textOf(view: PositionView, t: TFunction, ctx: PositionContext): string {
  if (view.summary !== null) {
    return view.summary.sentences.map((sentence) => sentence.text).join(' ');
  }
  return recordSentences(ctx.personName, topicOf(view), t, ctx.locale).join(' ');
}

/** "Based on 6 votes and 2 statements.": each kind that has an item, in the catalog's list form. */
function basisOf(basis: PositionView['basis'], t: TFunction): string {
  const counts: string[] = [];
  if (basis.votes > 0) {
    counts.push(t('common:position.basisVotes', { count: basis.votes }));
  }
  if (basis.bills > 0) {
    counts.push(t('common:position.basisBills', { count: basis.bills }));
  }
  if (basis.statements > 0) {
    counts.push(t('common:position.basisStatements', { count: basis.statements }));
  }
  return counts.length === 0 ? '' : t('common:position.basedOn', { list: formatList(counts, t) });
}

/**
 * The words a summary rests on, each with its page. A quote is a person's own statement; its date
 * is the page's, known where the quote is the one the facts carry. A quote whose page is not https
 * is left out: it is never shown without its source.
 */
function quotesOf(view: PositionView, t: TFunction, ctx: PositionContext): Quote[] {
  const { ownWords } = view.facts;
  const kind = t('common:position.kind.statement');
  return view.quotes.flatMap((quote) => {
    const host = sourceDomain(quote.sourceUrl);
    if (host === null) {
      return [];
    }
    const dated =
      ownWords !== null && ownWords.quote === quote.text && ownWords.sourceUrl === quote.sourceUrl;
    return [
      {
        text: quote.text,
        meta: dated
          ? t('common:position.kindDated', {
              kind,
              date: formatDate(ownWords.pageDate, ctx.locale, 'medium'),
            })
          : kind,
        url: quote.sourceUrl,
        host,
      },
    ];
  });
}

/**
 * C-PositionSummary's props for one position. `issue` names the issue where the page has a name of
 * its own for it; with none, the neutral topic name the API sends stands. Nothing here branches the
 * layout on who wrote the summary: only `provenance` differs.
 */
export function presentPosition(
  view: PositionView,
  issue: { name: string } | null,
  t: TFunction,
  ctx: PositionContext,
  bind: PositionBind,
): PositionSummaryProps {
  const quotes = quotesOf(view, t, ctx);
  return {
    issue: { name: issue?.name ?? view.topicName, tile: { issueId: view.issueId } },
    text: textOf(view, t, ctx),
    basis: basisOf(view.basis, t),
    provenance: view.summary === null ? t('common:position.byRule') : t('common:position.byModel'),
    quotes,
    open: bind.open && quotes.length > 0,
    onToggle: bind.onToggle,
    onOpenLink: bind.onOpenLink,
    testID: bind.testID,
  };
}

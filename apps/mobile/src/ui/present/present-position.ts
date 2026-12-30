import { formatDate } from '@citizenrun/shared';
import type { TFunction, WinRecordTopic } from '@citizenrun/shared';
import { recordTopicSentences } from '@citizenrun/shared/win-path';
import type { CardContext } from '@citizenrun/cards';

import type { PositionView } from '@/lib/view-models/win.types';
import type { PositionSummaryProps } from '@/ui/components/position-summary';

import { sourceDomain } from '@citizenrun/shared/pages/source-domain';

// A person's position on one issue as C-PositionSummary draws it (D-943, D-948). A model's
// sentences are data and are drawn as sent; a fixed rule's are the record sentences, rendered from the
// facts the API sends. The two are drawn alike, but for the mark under a model's.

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
  return recordTopicSentences(ctx.personName, topicOf(view), t, ctx.locale).join(' ');
}

/**
 * The person's own words on the issue, each with its page. The date is the page's, known where the
 * quote is the one the facts carry. A quote whose page is not https is left out: it is never shown
 * without the way to the whole of it.
 */
function quotesOf(view: PositionView, ctx: PositionContext): Quote[] {
  const { ownWords } = view.facts;
  return view.quotes.flatMap((quote) =>
    sourceDomain(quote.sourceUrl) === null
      ? []
      : [
          {
            text: quote.text,
            date:
              ownWords !== null &&
              ownWords.quote === quote.text &&
              ownWords.sourceUrl === quote.sourceUrl
                ? formatDate(ownWords.pageDate, ctx.locale, 'weekdayMedium')
                : null,
            url: quote.sourceUrl,
          },
        ],
  );
}

/**
 * C-PositionSummary's props for one position. `issue` names the issue where the page has a name of
 * its own for it; with none, the neutral topic name the API sends stands. Nothing here branches the
 * layout on who wrote the summary: only `mark` differs.
 */
export function presentPosition(
  view: PositionView,
  issue: { name: string } | null,
  t: TFunction,
  ctx: PositionContext,
  bind: PositionBind,
): PositionSummaryProps {
  const quotes = quotesOf(view, ctx);
  return {
    issue: { name: issue?.name ?? view.topicName, tile: { issueId: view.issueId } },
    text: textOf(view, t, ctx),
    mark: view.summary === null ? null : t('common:position.byAi'),
    quotes,
    open: bind.open && quotes.length > 0,
    onToggle: bind.onToggle,
    onOpenLink: bind.onOpenLink,
    testID: bind.testID,
  };
}

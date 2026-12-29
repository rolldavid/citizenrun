import type { PersonVoteRow } from '@citizenrun/shared';
import { useState } from 'react';
import type { JSX } from 'react';
import type { ViewStyle } from 'react-native';

import { useShareOffer } from '@/lib/shares-open';
import { Link } from '@/ui/components/link';
import { VoteRowDetail } from '@/ui/components/vote-row-detail';
import { presentVoteRow, presentVoteRowDetail } from '@/ui/present/present-record';
import { size } from '@/ui/tokens';

import { useRecordWords } from './record-words';
import { SharedVoteRow, voteShare } from './shared-vote';

const TOPIC_LINK: ViewStyle = { minHeight: size.target, justifyContent: 'center' };
const TOPIC_LINE = { role: 'caption', tone: 'secondary' } as const;

/**
 * Rows of all of a person's votes (E-REC-16), each drawn as its topic draws it (C-VoteRow), with the
 * way to its topic under it when it has one. A vote with no topic is the same row without that
 * link, and nothing is said in its place. A held vote is not drawn. `detail` is the open row's detail, drawn once by the
 * caller; `dropped` counts the lines this build has no words for.
 */
export function useListedVotes(input: {
  rows: readonly PersonVoteRow[];
  /** The vote the address names, when it is listed: focus moves to it once. */
  focused?: string | null;
  /** Each row on a card of its own, for a list that stands on the page itself. */
  cards?: boolean;
  testIDs: { row: string; topic: string; detail: string };
}): { row: (index: number) => JSX.Element | null; detail: JSX.Element | null; dropped: number } {
  const { rows, focused = null, cards = false, testIDs } = input;
  const { t, record: recordT } = useRecordWords();
  const sharesOpen = useShareOffer();
  const [open, setOpen] = useState<{ key: string; shown: boolean } | null>(null);
  const close = (): void => {
    setOpen((current) => (current === null ? null : { ...current, shown: false }));
  };

  const presented = rows.map((row, index) =>
    presentVoteRow(row, recordT, {
      onOpenMore: () => {
        setOpen({ key: row.rollCallKey, shown: true });
      },
      focused: row.rollCallKey === focused,
      testID: `${testIDs.row}-${String(index)}`,
    }),
  );

  const active = open === null ? undefined : rows.find((row) => row.rollCallKey === open.key);
  return {
    row: (index) => {
      const props = presented[index]?.props;
      const topic = rows[index]?.topic ?? null;
      const vote = rows[index];
      return props === undefined || props === null || vote === undefined ? null : (
        <SharedVoteRow
          of={vote}
          {...props}
          card={cards}
          foot={
            topic === null ? null : (
              <Link
                href={vote.itemUrl}
                row={TOPIC_LINK}
                line={TOPIC_LINE}
                testID={`${testIDs.topic}-${String(index)}`}
              >
                {t('record:ui.allVotes.topic', { topic: topic.name })}
              </Link>
            )
          }
        />
      );
    },
    detail:
      active === undefined || open === null ? null : (
        <VoteRowDetail
          {...presentVoteRowDetail(active, recordT, {
            open: open.shown,
            onClose: close,
            measureHref: `/measures/${active.measure.slug}`,
            share: sharesOpen ? voteShare(active, t('common:ui.actions.share'), close) : null,
            testID: testIDs.detail,
          })}
        />
      ),
    dropped: presented.reduce((sum, entry) => sum + entry.dropped, 0),
  };
}

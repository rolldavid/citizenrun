import type { PersonVoteRow } from '@citizenrun/shared';
import { useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useShareOffer } from '@/lib/shares-open';
import { Link } from '@/ui/components/link';
import { VoteRowDetail } from '@/ui/components/vote-row-detail';
import { presentVoteRow, presentVoteRowDetail } from '@/ui/present/present-record';
import { reportControl } from '@/ui/present/present-report-sheet';
import { size } from '@/ui/tokens';

import type { RecordReportFlow } from '../view-models/shared.types';

import { afterClosing } from './after-closing';
import { useRecordWords } from './record-words';
import { SharedVoteRow, voteShare } from './shared-vote';

const TOPIC_LINK: ViewStyle = { minHeight: size.target, justifyContent: 'center' };
const TOPIC_LINE = { role: 'caption', tone: 'secondary' } as const;

/**
 * Rows of all of a person's votes (E-REC-16), each drawn as its topic draws it (C-VoteRow), with the
 * way to its topic under it when it has one. A vote with no topic is the same row without that
 * link, and nothing is said in its place. `detail` is the open row's detail, drawn once by the
 * caller; `dropped` counts the lines this build has no words for.
 */
export function useListedVotes(input: {
  rows: readonly PersonVoteRow[];
  /** The vote the address names, when it is listed: focus moves to it once. */
  focused?: string | null;
  report: RecordReportFlow;
  offline: boolean;
  onOpenLink: (url: string) => void;
  /** Each row on a card of its own, for a list that stands on the page itself. */
  cards?: boolean;
  testIDs: { row: string; topic: string; detail: string };
}): { row: (index: number) => JSX.Element; detail: JSX.Element | null; dropped: number } {
  const { rows, focused = null, report, offline, onOpenLink, cards = false, testIDs } = input;
  const { t, record: recordT, report: reportT, ctx } = useRecordWords();
  const sharesOpen = useShareOffer();
  const [open, setOpen] = useState<{ key: string; shown: boolean } | null>(null);
  const close = (): void => {
    setOpen((current) => (current === null ? null : { ...current, shown: false }));
  };

  const presented = rows.map((row, index) =>
    presentVoteRow(row, recordT, ctx, {
      onOpenReceipt: () => {
        setOpen({ key: row.rollCallKey, shown: true });
      },
      focused: row.rollCallKey === focused,
      testID: `${testIDs.row}-${String(index)}`,
    }),
  );

  const active = open === null ? undefined : rows.find((row) => row.rollCallKey === open.key);
  const control = (type: 'member_vote' | 'measure_label', subject: PersonVoteRow) =>
    afterClosing(
      reportControl(
        report,
        subject.reportTargets.find((target) => target.targetType === type) ?? null,
        subject.measure.identifier,
        reportT,
        offline,
      ),
      close,
    );

  return {
    row: (index) => {
      const props = presented[index]?.props;
      const topic = rows[index]?.topic ?? null;
      const vote = rows[index];
      return props === undefined || vote === undefined ? (
        <View />
      ) : (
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
          {...presentVoteRowDetail(active, recordT, ctx, {
            open: open.shown,
            onClose: close,
            onOpenLink,
            measureHref: `/measures/${active.measure.slug}`,
            reports: {
              vote: control('member_vote', active),
              label: control('measure_label', active),
            },
            signedIn: report.signedIn,
            supportHref: report.supportHref,
            share: sharesOpen ? voteShare(active, t('common:ui.actions.share'), close) : null,
            labelled: active.topic !== null,
            testID: testIDs.detail,
          })}
        />
      ),
    dropped: presented.reduce((sum, entry) => sum + entry.dropped, 0),
  };
}

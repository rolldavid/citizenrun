import type { PersonVoteRow } from '@citizenrun/shared';
import { useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Link } from '@/ui/components/link';
import { VoteRow } from '@/ui/components/vote-row';
import { VoteRowDetail } from '@/ui/components/vote-row-detail';
import { presentVoteRow, presentVoteRowDetail } from '@/ui/present/present-record';
import { reportControl } from '@/ui/present/present-report-sheet';
import { size, space } from '@/ui/tokens';

import type { RecordReportFlow } from '../view-models/shared.types';

import { afterClosing } from './after-closing';
import { useRecordWords } from './record-words';

// The topic belongs to the vote over it: it takes back the space the row leaves at its foot.
const TOPIC: ViewStyle = { marginTop: -space.x3 };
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
  testIDs: { row: string; topic: string; detail: string };
}): { row: (index: number) => JSX.Element; detail: JSX.Element | null; dropped: number } {
  const { rows, focused = null, report, offline, onOpenLink, testIDs } = input;
  const { t, record: recordT, report: reportT, ctx } = useRecordWords();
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
      const href = rows[index]?.itemUrl;
      return props === undefined || href === undefined ? (
        <View />
      ) : (
        <View>
          <VoteRow {...props} />
          {topic === null ? null : (
            <View style={TOPIC}>
              <Link
                href={href}
                row={TOPIC_LINK}
                line={TOPIC_LINE}
                testID={`${testIDs.topic}-${String(index)}`}
              >
                {t('record:ui.allVotes.topic', { topic: topic.name })}
              </Link>
            </View>
          )}
        </View>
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
            share: null,
            labelled: active.topic !== null,
            testID: testIDs.detail,
          })}
        />
      ),
    dropped: presented.reduce((sum, entry) => sum + entry.dropped, 0),
  };
}

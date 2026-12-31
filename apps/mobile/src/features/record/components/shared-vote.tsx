import type { RecordVoteRow } from '@citizenrun/shared';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { ShareRow } from '@/features/share';
import type { ShareTarget } from '@/features/share';
import { openShare, useShareOffer } from '@/lib/shares-open';
import { VoteRow } from '@/ui/components/vote-row';
import type { VoteRowProps } from '@/ui/components/vote-row';

/**
 * What a share of a vote names; null for a held vote, for one worked out from the result, which the
 * record does not name, and for one with no key.
 */
export function voteShareTarget(row: RecordVoteRow): ShareTarget | null {
  const vote = row.reportTargets.find((target) => target.targetType === 'member_vote');
  return vote === undefined || row.option === null || row.voteBasis === 'tally_derived'
    ? null
    : { type: 'vote', key: vote.targetKey, path: row.itemUrl };
}

/** The share control of an open vote: closes the detail once the window stands. Null while it cannot be shared. */
export function voteShare(
  row: RecordVoteRow,
  label: string,
  close: () => void,
): { label: string; onPress: () => void; onStands: () => void; main: true } | null {
  const target = voteShareTarget(row);
  return target === null
    ? null
    : {
        label,
        main: true,
        onPress: () => {
          openShare(target);
        },
        onStands: close,
      };
}

/**
 * A row of votes as its list draws it. While sharing is open the share icon stands in the line of its
 * receipt under a pointer or the keyboard's focus, and a long press on that line shares it too: the
 * words over it can be selected, which a long press on them does. Sharing often opens once the rows
 * stand already: a row takes the icon in then and stays the same row, with the pointer and the focus
 * on it.
 */
export function SharedVoteRow({ of, ...row }: VoteRowProps & { of: RecordVoteRow }): JSX.Element {
  const target = voteShareTarget(of);
  const { t } = useTranslation('record');
  const { receipt } = row;
  const isOpen = useShareOffer();
  if (target === null || receipt === null) return <VoteRow {...row} />;
  return (
    <ShareRow
      target={target}
      name={t('ui.vote.shareName', {
        identifier: of.measure.identifier,
        motion: of.motion,
        date: of.date,
      })}
      testID={`${row.testID}-share`}
      own={true}
    >
      {({ icon, onLongPress, onFocusChange }) => (
        <VoteRow
          {...row}
          receipt={{
            ...receipt,
            onFocusChange,
            ...(isOpen ? { onLongPress, over: icon } : {}),
          }}
        />
      )}
    </ShareRow>
  );
}

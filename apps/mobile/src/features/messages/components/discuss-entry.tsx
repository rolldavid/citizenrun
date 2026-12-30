import type { TFunction } from '@citizenrun/shared';
import { useCallback, useEffect } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import type { DiscussSlot } from '@/lib/discuss-slot';
import { useScreenFocused } from '@/lib/navigation';
import { noteOpener } from '@/lib/opener';
import { Button } from '@/ui/components/button';
import { IconButton } from '@/ui/components/icon-button';
import { hideToast, showToast } from '@/ui/components/toast';
import { useFocusBackOnReturn } from '@/ui/focus-back';

import { useDiscussEntry } from '../view-models/use-discuss-entry';
import type { DiscussRefusal, DiscussionSubject } from '../view-models/use-discuss-entry';

export type DiscussEntryProps = {
  /** The office or person whose page this is, as the page has them. */
  subject: DiscussionSubject;
  /**
   * 'button' (default): the word, beside Follow. 'icon': the bubble alone, for a bar on a phone that
   * has no room for a third word. Both say the subject's name to a screen reader.
   */
  look?: 'button' | 'icon';
  /** The word's height: 'lg' beside the large Run of a bar. */
  size?: 'md' | 'lg';
  fullWidth?: boolean;
  testID?: string;
};

/** What the entry says, while its page is the one in front. */
const NOTICE = 'discuss.notice';

function sayRefusal(refusal: DiscussRefusal, t: TFunction): void {
  switch (refusal.status) {
    case 'left':
      showToast({
        kind: 'info',
        text: t('campaigns:discussion.left'),
        testID: NOTICE,
        action: {
          label: t('campaigns:discussion.rejoin'),
          onPress: refusal.onAgain,
          testID: 'discuss.rejoin',
        },
      });
      return;
    case 'full':
      showToast({
        kind: 'info',
        text: t('campaigns:discussion.full'),
        testID: NOTICE,
        action: {
          label: t('common:ui.retry'),
          onPress: refusal.onAgain,
          testID: 'discuss.retry',
        },
      });
      return;
    case 'unavailable':
      showToast({
        kind: 'info',
        text: t('campaigns:discussion.unavailable'),
        testID: NOTICE,
      });
      return;
    case 'failed':
      // The one sentence that needs a date this page does not have reads the generic one.
      showToast({
        kind: 'error',
        text: t(
          refusal.code === 'handle_change_too_soon' ? 'errors:generic' : `errors:${refusal.code}`,
        ),
        testID: NOTICE,
      });
  }
}

/**
 * Discuss on the page of an office or a person: one press joins its community discussion and opens
 * it, and Back leads to this page. It never follows, and the page around it never moves.
 */
export function DiscussEntry({
  subject,
  look = 'button',
  size = 'md',
  fullWidth = false,
  testID = 'discuss',
}: DiscussEntryProps): JSX.Element {
  const { t: typed } = useTranslation(['campaigns', 'common', 'errors']);
  // The typed t accepts catalog keys only; the code of an error is a plain string.
  const t = typed as unknown as TFunction;
  const onRefused = useCallback(
    (refusal: DiscussRefusal) => {
      sayRefusal(refusal, t);
    },
    [t],
  );
  const inFront = useScreenFocused();
  const { opening, onPress } = useDiscussEntry(subject, inFront, onRefused);
  useFocusBackOnReturn(inFront);
  // Its buttons act for this page alone.
  useEffect(() => {
    if (!inFront) return undefined;
    return () => {
      hideToast(NOTICE);
    };
  }, [inFront, subject.id]);
  const press = (): void => {
    noteOpener();
    onPress();
  };
  const name = t('campaigns:discussName', { name: subject.name });
  return look === 'icon' ? (
    <IconButton
      icon="chats"
      variant="framed"
      label={name}
      busy={opening}
      onPress={press}
      testID={testID}
    />
  ) : (
    <Button
      variant="secondary"
      size={size}
      label={t('campaigns:discuss')}
      accessibilityLabel={name}
      busy={opening}
      fullWidth={fullWidth}
      onPress={press}
      testID={testID}
    />
  );
}

/** The entry in the slot an office's or a person's page has for it, as the page asks for it. */
export const discussSlot: DiscussSlot = (entry) => <DiscussEntry {...entry} />;

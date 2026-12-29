import { assertNever } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import type { TFunction } from 'i18next';

import type { PendingAction } from '@/lib/pending-action';
import { pendingWords } from '@/ui/components/sign-up-words';

import type { AuthT } from './auth-translation';
import { errorSentence } from './notice-text';

type Words = { t: AuthT; common: TFunction };
type Kind = PendingAction['kind'];

/** What a press that was finished after sign-up says; null where the page it opened is the answer. */
export function finishedText(
  kind: Kind,
  name: string | null,
  { t }: Pick<Words, 't'>,
): string | null {
  switch (kind) {
    case 'run':
      return name === null
        ? t('common:ui.finished.runPlain')
        : t('common:ui.finished.run', { office: name });
    case 'follow_office':
      return name === null
        ? t('common:ui.finished.followOfficePlain')
        : t('common:ui.finished.follow', { name });
    case 'follow_person':
    case 'follow_user':
      return name === null
        ? t('common:ui.finished.followPersonPlain')
        : t('common:ui.finished.follow', { name });
    case 'bookmark_office':
      return t('common:ui.finished.save');
    case 'like_issue':
      return t('common:ui.finished.saveIssue');
    case 'help':
      return name === null
        ? t('common:ui.finished.helpPlain')
        : t('common:ui.finished.help', { name });
    // The page itself shows what came of these: a chat is open, or says how to come back into it.
    case 'like_post':
    case 'comment':
    case 'message':
    case 'discuss_office':
    case 'discuss_person':
      return null;
    default:
      return assertNever(kind);
  }
}

/** What a press that could not be finished says: which one it was, and why. */
export function unfinishedText(
  kind: Kind,
  name: string | null,
  code: ErrorCode,
  { t, common }: Words,
): string {
  if (kind === 'message') {
    return code === 'forbidden'
      ? t('common:ui.finished.messageRefused')
      : t('common:ui.finished.messageFailed');
  }
  if (kind === 'discuss_office' || kind === 'discuss_person') {
    if (code === 'forbidden') return t('common:ui.finished.discussClosed');
    if (code === 'group_full') return t('auth:waiting.discussFull');
    if (code === 'room_paused') return t('auth:waiting.discussPaused');
  }
  if (code === 'not_found') {
    return t('common:ui.finished.gone');
  }
  return t('auth:waiting.failed', {
    action: pendingWords(common, kind, name),
    reason: errorSentence(code, t),
  });
}

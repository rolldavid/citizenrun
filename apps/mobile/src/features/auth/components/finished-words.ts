import { assertNever } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import type { TFunction } from 'i18next';

import type { PendingAction } from '@/lib/pending-action';
import { pendingWords } from '@/ui/components/sign-up-words';

import type { AuthT } from './auth-translation';
import { errorSentence } from './notice-text';

type Words = { t: AuthT; common: TFunction<'common'> };
type Kind = PendingAction['kind'];

/** What a press that was finished after sign-up says; null where the page it opened is the answer. */
export function finishedText(kind: Kind, name: string | null, { common }: Words): string | null {
  switch (kind) {
    case 'run':
      return name === null
        ? common('ui.finished.runPlain')
        : common('ui.finished.run', { office: name });
    case 'follow_office':
      return name === null
        ? common('ui.finished.followOfficePlain')
        : common('ui.finished.follow', { name });
    case 'follow_person':
    case 'follow_user':
      return name === null
        ? common('ui.finished.followPersonPlain')
        : common('ui.finished.follow', { name });
    case 'bookmark_office':
      return common('ui.finished.save');
    case 'like_post':
    case 'comment':
    case 'message':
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
      ? common('ui.finished.messageRefused')
      : common('ui.finished.messageFailed');
  }
  if (code === 'not_found') {
    return common('ui.finished.gone');
  }
  return t('auth:waiting.failed', {
    action: pendingWords(common, kind, name),
    reason: errorSentence(code, t),
  });
}

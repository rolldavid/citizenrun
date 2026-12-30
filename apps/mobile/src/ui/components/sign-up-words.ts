import { assertNever } from '@citizenrun/shared';
import type { TFunction } from 'i18next';

/** What a visitor pressed that needs an account; the kinds the pending action has. */
export type AccountActionKind =
  | 'run'
  | 'follow_office'
  | 'bookmark_office'
  | 'follow_person'
  | 'discuss_office'
  | 'discuss_person'
  | 'follow_user'
  | 'message'
  | 'help'
  | 'like_issue';

/** What the sign-up prompt says of an action: its heading, and what happens after. */
export function signUpWords(
  t: TFunction,
  kind: AccountActionKind,
  name: string,
  /** Discussions can be joined: following an office or a person then adds its discussion to Chats. */
  joinsOpen: boolean,
): { title: string; body: string } {
  const follows = joinsOpen ? t('ui.signUp.followChatBody') : t('ui.signUp.followBody');
  switch (kind) {
    case 'run':
      return { title: t('ui.signUp.run'), body: t('ui.signUp.runBody') };
    case 'follow_office':
      return { title: t('ui.signUp.followOffice'), body: follows };
    case 'bookmark_office':
      return { title: t('ui.signUp.saveOffice'), body: t('ui.signUp.saveBody') };
    case 'follow_person':
      return { title: t('ui.signUp.followCandidate'), body: follows };
    case 'discuss_office':
    case 'discuss_person':
      return { title: t('ui.signUp.discuss'), body: t('ui.signUp.discussBody') };
    case 'follow_user':
      return { title: t('ui.signUp.followUser', { name }), body: t('ui.signUp.followBody') };
    case 'message':
      return { title: t('ui.signUp.message', { name }), body: t('ui.signUp.messageBody') };
    case 'help':
      return { title: t('ui.signUp.help', { name }), body: t('ui.signUp.helpBody') };
    case 'like_issue':
      return { title: t('ui.signUp.saveIssue'), body: t('ui.signUp.saveBody') };
    default:
      return assertNever(kind);
  }
}

/** The kept action in a few words. `name` is the office's title or the person's; null where it is not known. */
export function pendingWords(t: TFunction, kind: AccountActionKind, name: string | null): string {
  switch (kind) {
    case 'run':
      return name === null ? t('ui.pending.runPlain') : t('ui.pending.run', { office: name });
    case 'follow_office':
      return name === null
        ? t('ui.pending.followOfficePlain')
        : t('ui.pending.followOffice', { office: name });
    case 'bookmark_office':
      return name === null
        ? t('ui.pending.saveOfficePlain')
        : t('ui.pending.saveOffice', { office: name });
    case 'follow_person':
    case 'follow_user':
      return name === null
        ? t('ui.pending.followPersonPlain')
        : t('ui.pending.followPerson', { name });
    case 'discuss_office':
    case 'discuss_person':
      return name === null ? t('ui.pending.discussPlain') : t('ui.pending.discuss', { name });
    case 'message':
      return name === null ? t('ui.pending.messagePlain') : t('ui.pending.message', { name });
    case 'help':
      return name === null ? t('ui.pending.helpPlain') : t('ui.pending.help', { name });
    case 'like_issue':
      return t('ui.pending.saveIssue');
    default:
      return assertNever(kind);
  }
}

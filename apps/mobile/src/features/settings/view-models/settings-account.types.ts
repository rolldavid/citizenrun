import type { ErrorCode, Me } from '@citizenrun/shared';

import type { ReauthViewModel, SignInViewModel, WayChange, WaysIn } from '@/features/auth';
import type { KeepFirst } from '@/lib/use-keep-first';
import type { ViewState } from '@/lib/view-state';

/** One passkey; `onRemove` is null where it cannot be taken off here, as the last way in cannot. */
export type PasskeyRow = {
  id: string;
  manager: string | null;
  createdAt: string;
  onRemove: (() => void) | null;
};

// SCR-settings-account
export type SettingsAccountViewModel = ViewState<{
  me: Me;
  addEmail: {
    stage: 'closed' | 'email' | 'code';
    email: SignInViewModel['email'];
    code: SignInViewModel['code'];
  };
  /** The ways in and what changes them (D-1231): each null where this page cannot do it. */
  ways: {
    passkeys: readonly PasskeyRow[];
    onAddPasskey: (() => void) | null;
    onRemoveEmail: (() => void) | null;
    onRemoveGoogle: (() => void) | null;
    change: WayChange | null;
    error: WaysIn['error'];
    /** What was taken off last: a short line says so. */
    removed: WaysIn['removed'];
    /** A passkey was added and keeps no private chats; `onAgain` is null where it never can. */
    notKept: { onAgain: (() => void) | null } | null;
    /** A new way in that does not work yet (D-1235). */
    waiting: { kind: 'passkey' | 'email'; startsAt: string; onCancel: () => void } | null;
  };
  reauth: ReauthViewModel;
  logoutAll: {
    status: 'idle' | 'sending';
    errorCode: ErrorCode | null;
    othersOut: boolean;
    /** One other device is still logged in, until when; `onTouch` is null where no passkey can be used here. */
    stays: { until: string; onTouch: (() => void) | null } | null;
  };
  /** What logging out everywhere does to private chats on other devices; null where there are none. */
  chatsElsewhere: 'removed' | 'needPasskey' | null;
  /** Asks in place of the plain question; `onAsk` only where a passkey can still keep those chats. */
  keepFirst: { vm: KeepFirst; onAsk: (() => void) | null } | null;
  onOpenAddEmail: () => void;
  onCloseAddEmail: () => void;
  onLogoutAll: () => void;
}>;

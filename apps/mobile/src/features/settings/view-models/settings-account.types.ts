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
    onAskRemovePasskey: () => void;
    onRemoveEmail: (() => void) | null;
    onRemoveGoogle: (() => void) | null;
    change: WayChange | null;
    errorCode: WaysIn['errorCode'];
  };
  reauth: ReauthViewModel;
  logoutAll: { status: 'idle' | 'sending'; errorCode: ErrorCode | null };
  /** What logging out everywhere does to private chats on other devices; null where there are none. */
  chatsElsewhere: 'removed' | 'needPasskey' | null;
  /** Asks in place of the plain question; `onAsk` only where a passkey can still keep those chats. */
  keepFirst: { vm: KeepFirst; onAsk: (() => void) | null } | null;
  onOpenAddEmail: () => void;
  onCloseAddEmail: () => void;
  onLogoutAll: () => void;
}>;

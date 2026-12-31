import type { ErrorCode, Me } from '@citizenrun/shared';

import type { ReauthViewModel, SignInViewModel } from '@/features/auth';
import type { ViewState } from '@/lib/view-state';

// SCR-settings-account
export type SettingsAccountViewModel = ViewState<{
  me: Me;
  addEmail: {
    stage: 'closed' | 'email' | 'code';
    email: SignInViewModel['email'];
    code: SignInViewModel['code'];
  };
  reauth: ReauthViewModel;
  logoutAll: { status: 'idle' | 'sending'; errorCode: ErrorCode | null };
  /** What logging out everywhere does to private chats on other devices; null where there are none. */
  chatsElsewhere: 'removed' | null;
  onOpenAddEmail: () => void;
  onCloseAddEmail: () => void;
  onLogoutAll: () => void;
}>;

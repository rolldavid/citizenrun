import type { PendingAction } from '@/lib/pending-action';
import type { SignUpSubject } from '@/lib/view-models/sign-up.types';

/** What a visitor pressed before they signed up, as sign-in and every onboarding step show it. */
export type WaitingActionViewModel = {
  action: PendingAction['kind'];
  /** The office or the person it is about; null until it is known, and for a post. */
  subject: SignUpSubject | null;
  /** True once the hour the device keeps it is over: it will not be done by itself. */
  tooOld: boolean;
};

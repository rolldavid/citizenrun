import type { GroupMember, UserSummary } from '@citizenrun/shared';

import type { ChosenPeople, GroupNameError, PeopleSearch, SheetToast } from './new-chat.types';

/**
 * What stands in the sheet of a group: who is in it, one of them, a question before something that
 * cannot be undone, whom to invite, its name, or who runs it after its owner has left.
 */
export type GroupStep = 'members' | 'person' | 'confirm' | 'invite' | 'name' | 'successor';

/** How the sheet opens: at the members, or for an owner who wants to leave. */
export type GroupEntry = 'members' | 'successor';

/** What is asked before it is done; `handOver` makes somebody the owner and leaves. */
export type GroupQuestion = 'remove' | 'owner' | 'handOver';

/** Somebody in the group, with what the viewer may do about them. */
export type GroupPerson = {
  ref: GroupMember['ref'];
  /** Null for a person who is hidden. */
  user: UserSummary | null;
  role: GroupMember['role'];
  isViewer: boolean;
  /** They have left, and the others' devices have not all taken it in. In a private group alone. */
  isLeaving?: boolean;
  /** They were not let in: the question whether they come in was answered with no. In a private group alone. */
  isDeclined?: boolean;
  /** They said yes, and none of their devices is in the group yet. In a private group alone. */
  isJoining?: boolean;
  /** The question about them that was answered with no and still can be answered with yes. */
  asks?: string;
  can: { setRole: boolean; makeOwner: boolean; remove: boolean };
};

export type SentTo = { id: string; user: UserSummary | null };

export type GroupViewModel = {
  open: boolean;
  step: GroupStep;
  status: 'loading' | 'failed' | 'ready';
  people: readonly GroupPerson[];
  /** Who was invited and has not answered; for those who run the group. */
  invited: readonly SentTo[];
  /** Nobody but its people can read it: whoever is taken out keeps what they have. */
  isSealed?: boolean;
  /** The viewer runs the group: invites, renames, and takes invitations back. */
  runs: boolean;
  /** Whom the step is about. */
  person: GroupPerson | null;
  question: GroupQuestion | null;
  search: PeopleSearch;
  chosen: ChosenPeople;
  name: string;
  nameError: GroupNameError | null;
  busy: boolean;
  onRetry: () => void;
  onPerson: (ref: string) => void;
  onProfile: () => void;
  /** Opens the question about the person of the step once more; in a private group alone. */
  onAnswer?: () => void;
  /** Asks about the person of the step; in a private group alone. */
  onReport?: () => void;
  onSetAdmin: (isAdmin: boolean) => void;
  onAsk: (question: Exclude<GroupQuestion, 'handOver'>) => void;
  onConfirm: () => void;
  onInvite: () => void;
  onSendInvitations: () => void;
  onTakeBack: (invitationId: string) => void;
  onRename: () => void;
  onName: (name: string) => void;
  onSaveName: () => void;
  /** One step back; null on the first one. */
  onBack: (() => void) | null;
  onClose: () => void;
  toast: SheetToast | null;
};

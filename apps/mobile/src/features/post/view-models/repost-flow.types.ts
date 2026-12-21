import type { ErrorCode } from '@citizenrun/shared';

/** What the dialog reposts: always an original post (never a repost's id), or an office. */
export type RepostTarget = { kind: 'post'; postId: string } | { kind: 'office'; officeId: string };

/** The repost dialog of SCR-p-id, opened from a post's control or any share menu (E-POST-07, E-POST-09). */
export type RepostFlow = {
  target: RepostTarget | null; // not null: the dialog is open
  status: 'idle' | 'sending' | 'error';
  errorCode: ErrorCode | null; // set with status 'error'
  notice: { seq: number; kind: 'officeShared' } | null; // a new seq: the visual layer shows its toast once
  onOpen: (target: RepostTarget) => void;
  onConfirm: (note: string | null) => void;
  onClose: () => void;
};

import type { ErrorCode } from '@citizenrun/shared';

import type { RepostFlow, RepostTarget } from './repost-flow.types';

// The repost dialog's state, without React.

export type RepostFlowState = Pick<RepostFlow, 'target' | 'status' | 'errorCode' | 'notice'> & {
  pendingNote: string | null;
};

export const initialRepostFlowState: RepostFlowState = {
  target: null,
  status: 'idle',
  errorCode: null,
  notice: null,
  pendingNote: null,
};

export type RepostFlowAction =
  | { type: 'open'; target: RepostTarget }
  | { type: 'send'; note: string | null }
  | { type: 'succeeded'; kind: RepostTarget['kind'] }
  | { type: 'failed'; code: ErrorCode }
  | { type: 'close' };

export function repostFlowReducer(
  state: RepostFlowState,
  action: RepostFlowAction,
): RepostFlowState {
  switch (action.type) {
    case 'open':
      if (state.status === 'sending') return state;
      return {
        ...state,
        target: action.target,
        status: 'idle',
        errorCode: null,
        pendingNote: null,
      };
    case 'send':
      if (state.target === null || state.status === 'sending') return state;
      return { ...state, status: 'sending', errorCode: null, pendingNote: action.note };
    case 'succeeded':
      return {
        ...state,
        target: null,
        status: 'idle',
        pendingNote: null,
        notice:
          action.kind === 'office'
            ? { seq: (state.notice?.seq ?? 0) + 1, kind: 'officeShared' }
            : state.notice,
      };
    case 'failed':
      // The target and the line stay, so the person can edit it and try again.
      return { ...state, status: 'error', errorCode: action.code };
    case 'close':
      if (state.status === 'sending') return state;
      return { ...initialRepostFlowState, notice: state.notice };
  }
}

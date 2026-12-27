import { assertNever } from '@citizenrun/shared';
import type { SharedThing, SharePreview } from '@citizenrun/shared';

import type { EarlierShare, ShareRefusal, ShareSheetViewModel } from './share-sheet.types';

export type ShareSheetState = {
  shared: SharedThing | null;
  /** The answer of the preview: awaited, here, or not come. */
  preview: 'loading' | 'ready' | 'failed';
  step: ShareSheetViewModel['step'];
  refusal: ShareRefusal | null;
  earlier: EarlierShare | null;
  sending: boolean;
  problem: ShareSheetViewModel['problem'];
};

export type ShareSheetAction =
  | { type: 'preview'; answer: SharePreview }
  | { type: 'previewFailed' }
  | { type: 'retryPreview' }
  | { type: 'askAccount' }
  | { type: 'leaveAccount' }
  | { type: 'send' }
  | { type: 'existing'; earlier: EarlierShare }
  | { type: 'failed'; problem: NonNullable<ShareSheetViewModel['problem']> }
  | { type: 'edited' };

export function initialShareSheetState(known: SharedThing | null): ShareSheetState {
  return {
    shared: known,
    preview: 'loading',
    step: 'share',
    refusal: null,
    earlier: null,
    sending: false,
    problem: null,
  };
}

/** Pure. A thing the page already showed stays when the preview does not come: the API decides at the send. */
export function shareSheetReducer(
  state: ShareSheetState,
  action: ShareSheetAction,
): ShareSheetState {
  switch (action.type) {
    case 'preview': {
      const { shared, refusal, earlier, open } = action.answer;
      return {
        ...state,
        preview: 'ready',
        shared: shared ?? state.shared,
        refusal: refusal ?? (open ? null : 'paused'),
        // The answer to a send is newer than a preview that was on its way.
        earlier: state.earlier ?? earlier,
      };
    }
    case 'previewFailed':
      return { ...state, preview: 'failed' };
    case 'retryPreview':
      return { ...state, preview: 'loading' };
    case 'askAccount':
      return { ...state, step: 'account', sending: false, problem: null };
    case 'leaveAccount':
      return { ...state, step: 'share' };
    case 'send':
      return { ...state, sending: true, problem: null };
    case 'existing':
      return { ...state, sending: false, earlier: action.earlier };
    case 'failed':
      return { ...state, sending: false, problem: action.problem };
    case 'edited':
      return state.problem === null ? state : { ...state, problem: null };
    default:
      return assertNever(action);
  }
}

import { describe, expect, it } from 'vitest';

import { initialRepostFlowState, repostFlowReducer } from './repost-flow.state';
import type { RepostFlowState } from './repost-flow.state';

const POST = { kind: 'post', postId: '01890000-0000-7000-8000-000000000711' } as const;
const OFFICE = { kind: 'office', officeId: '01890000-0000-7000-8000-000000000701' } as const;

const OPEN: RepostFlowState = { ...initialRepostFlowState, target: POST };
const SENDING: RepostFlowState = { ...OPEN, status: 'sending', pendingNote: 'A line' };

describe('repostFlowReducer', () => {
  it('starts closed', () => {
    expect(initialRepostFlowState).toEqual({
      target: null,
      status: 'idle',
      errorCode: null,
      notice: null,
      pendingNote: null,
    });
  });

  it('open sets the target', () => {
    const failed: RepostFlowState = {
      ...OPEN,
      status: 'error',
      errorCode: 'rate_limited',
      pendingNote: 'old',
      notice: { seq: 2, kind: 'officeShared' },
    };
    expect(repostFlowReducer(failed, { type: 'open', target: OFFICE })).toEqual({
      target: OFFICE,
      status: 'idle',
      errorCode: null,
      pendingNote: null,
      notice: { seq: 2, kind: 'officeShared' },
    });
  });

  it('open is ignored while sending', () => {
    expect(repostFlowReducer(SENDING, { type: 'open', target: OFFICE })).toBe(SENDING);
  });

  it('send keeps the note', () => {
    const failed: RepostFlowState = { ...OPEN, status: 'error', errorCode: 'links_not_allowed' };
    expect(repostFlowReducer(failed, { type: 'send', note: 'A line' })).toEqual({
      ...OPEN,
      status: 'sending',
      errorCode: null,
      pendingNote: 'A line',
    });
  });

  it('send is ignored without a target', () => {
    expect(repostFlowReducer(initialRepostFlowState, { type: 'send', note: null })).toBe(
      initialRepostFlowState,
    );
    expect(repostFlowReducer(SENDING, { type: 'send', note: 'again' })).toBe(SENDING);
  });

  it('post success closes and keeps notice', () => {
    const notice = { seq: 3, kind: 'officeShared' } as const;
    expect(repostFlowReducer({ ...SENDING, notice }, { type: 'succeeded', kind: 'post' })).toEqual({
      target: null,
      status: 'idle',
      errorCode: null,
      pendingNote: null,
      notice,
    });
  });

  it('office success raises notice seq', () => {
    const sending: RepostFlowState = { ...SENDING, target: OFFICE };
    const first = repostFlowReducer(sending, { type: 'succeeded', kind: 'office' });
    expect(first.notice).toEqual({ seq: 1, kind: 'officeShared' });
    expect(first.target).toBeNull();
    const second = repostFlowReducer(
      { ...first, target: OFFICE, status: 'sending' },
      { type: 'succeeded', kind: 'office' },
    );
    expect(second.notice).toEqual({ seq: 2, kind: 'officeShared' });
  });

  it('failure keeps target and note', () => {
    expect(repostFlowReducer(SENDING, { type: 'failed', code: 'daily_limit_reached' })).toEqual({
      ...SENDING,
      status: 'error',
      errorCode: 'daily_limit_reached',
    });
  });

  it('close is ignored while sending', () => {
    expect(repostFlowReducer(SENDING, { type: 'close' })).toBe(SENDING);
  });

  it('close keeps notice', () => {
    const notice = { seq: 1, kind: 'officeShared' } as const;
    const failed: RepostFlowState = { ...OPEN, status: 'error', errorCode: 'internal', notice };
    expect(repostFlowReducer(failed, { type: 'close' })).toEqual({
      ...initialRepostFlowState,
      notice,
    });
  });
});

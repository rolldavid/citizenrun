import { ApiError } from '@citizenrun/shared';
import type { MessageInput } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  checkMessageId,
  normaliseMessageInput,
  planFromExisting,
  startLimitRetryAfter,
} from './send.ts';
import type { StartCounts } from './queries.ts';

const NOW = new Date('2027-03-01T12:00:00.000Z');
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const VIEWER = '0195a7e0-0000-7000-8000-000000000001';
const OTHER = '0195a7e0-0000-7000-8000-000000000002';

/** A lower-case version 7 uuid whose embedded time is `at`. */
function idAt(at: number): string {
  const hex = at.toString(16).padStart(12, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-7abc-8def-0123456789ab`;
}

function refusal(run: () => void): ApiError {
  try {
    run();
  } catch (error) {
    if (error instanceof ApiError) {
      return error;
    }
    throw error;
  }
  throw new Error('expected a refusal');
}

describe('checkMessageId', () => {
  it('an id exactly 24 hours old is accepted and one 1 millisecond older is refused', () => {
    const edge = NOW.getTime() - 24 * HOUR_MS;
    expect(() => {
      checkMessageId(idAt(edge), NOW);
    }).not.toThrow();
    const error = refusal(() => {
      checkMessageId(idAt(edge - 1), NOW);
    });
    expect(error.code).toBe('id_out_of_window');
    expect(error.status).toBe(422);
  });

  it('an id exactly 5 minutes ahead is accepted and one 1 millisecond further is refused', () => {
    const edge = NOW.getTime() + 5 * MINUTE_MS;
    expect(() => {
      checkMessageId(idAt(edge), NOW);
    }).not.toThrow();
    expect(
      refusal(() => {
        checkMessageId(idAt(edge + 1), NOW);
      }).code,
    ).toBe('id_out_of_window');
  });

  it('a version 4 uuid and an upper-case uuid are invalid_format', () => {
    const valid = idAt(NOW.getTime());
    const v4 = `${valid.slice(0, 14)}4${valid.slice(15)}`;
    for (const id of [v4, valid.toUpperCase(), 'not-a-uuid']) {
      const error = refusal(() => {
        checkMessageId(id, NOW);
      });
      expect(error.code, id).toBe('invalid_request');
      expect(error.fields, id).toEqual({ id: 'invalid_format' });
    }
  });
});

describe('planFromExisting', () => {
  it('planFromExisting maps each effect', () => {
    expect(planFromExisting('append_active', VIEWER, OTHER)).toEqual({
      resulting: 'active',
      created: false,
      stateChange: null,
    });
    expect(planFromExisting('append_request', VIEWER, OTHER)).toEqual({
      resulting: 'request',
      created: false,
      stateChange: null,
    });
    // The recipient declined: their history is cleared.
    expect(planFromExisting('reset_to_request', VIEWER, OTHER)).toEqual({
      resulting: 'request',
      created: false,
      stateChange: { status: 'request', requestedBy: VIEWER, clearMemberId: OTHER },
    });
    // The viewer declined: the viewer's history is cleared.
    expect(planFromExisting('restart_active', VIEWER, OTHER)).toEqual({
      resulting: 'active',
      created: false,
      stateChange: { status: 'active', requestedBy: VIEWER, clearMemberId: VIEWER },
    });
    expect(planFromExisting('restart_request', VIEWER, OTHER)).toEqual({
      resulting: 'request',
      created: false,
      stateChange: { status: 'request', requestedBy: VIEWER, clearMemberId: VIEWER },
    });
  });
});

describe('normaliseMessageInput', () => {
  it('normaliseMessageInput trims, applies NFC and turns a blank body into null', () => {
    const id = idAt(NOW.getTime());
    // "e" followed by a combining acute accent becomes one code point.
    const decomposed = '  Café \n';
    expect(normaliseMessageInput({ id, body: decomposed })).toEqual({
      id,
      body: 'Café',
      uploadKey: null,
      attachment: null,
      shared: null,
    });
    const shared: MessageInput['shared'] = { type: 'office', id: OTHER };
    expect(normaliseMessageInput({ id, body: ' \n\t ', shared })).toEqual({
      id,
      body: null,
      uploadKey: null,
      attachment: null,
      shared: { type: 'office', id: OTHER },
    });
    const uploadKey = `incoming/${VIEWER}/${OTHER}.jpg`;
    expect(normaliseMessageInput({ id, uploadKey })).toEqual({
      id,
      body: null,
      uploadKey,
      attachment: null,
      shared: null,
    });
    const file = { attachmentUploadId: OTHER, fileName: 'Notes.pdf' };
    expect(normaliseMessageInput({ id, ...file })).toEqual({
      id,
      body: null,
      uploadKey: null,
      attachment: { uploadId: OTHER, fileName: 'Notes.pdf' },
      shared: null,
    });
  });
});

describe('startLimitRetryAfter', () => {
  const none: StartCounts = {
    conversationsStartedLast24h: 0,
    oldestStartedAt: null,
    hiddenOrBlockedLast24h: 0,
    thirdNewestHiddenOrBlockedAt: null,
  };
  const ago = (ms: number) => new Date(NOW.getTime() - ms);

  it('startLimitRetryAfter', () => {
    const started = {
      ...none,
      conversationsStartedLast24h: 30,
      oldestStartedAt: ago(23 * HOUR_MS),
    };
    expect(startLimitRetryAfter(started, false, NOW)).toBe(3_600);
    // A new account reaches its limit of 5 with the same rows.
    expect(startLimitRetryAfter({ ...started, conversationsStartedLast24h: 5 }, true, NOW)).toBe(
      3_600,
    );
    const hits = {
      ...none,
      hiddenOrBlockedLast24h: 3,
      thirdNewestHiddenOrBlockedAt: ago(22 * HOUR_MS),
    };
    expect(startLimitRetryAfter(hits, false, NOW)).toBe(7_200);
    expect(
      startLimitRetryAfter(
        {
          ...started,
          hiddenOrBlockedLast24h: 3,
          thirdNewestHiddenOrBlockedAt: ago(22 * HOUR_MS),
        },
        false,
        NOW,
      ),
    ).toBe(7_200);
    // Less than a second left rounds up; exactly nothing left is still at least 1.
    expect(
      startLimitRetryAfter({ ...started, oldestStartedAt: ago(24 * HOUR_MS - 1) }, false, NOW),
    ).toBe(1);
    expect(
      startLimitRetryAfter({ ...started, oldestStartedAt: ago(24 * HOUR_MS) }, false, NOW),
    ).toBe(1);
    // A count under the limit adds no wait.
    expect(startLimitRetryAfter({ ...started, conversationsStartedLast24h: 29 }, false, NOW)).toBe(
      1,
    );
  });
});

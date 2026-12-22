import { describe, expect, it } from 'vitest';
import type { DmPolicy } from '../schemas/messages.ts';
import { MessageInputSchema } from '../schemas/messages.ts';
import {
  type ContentInput,
  type ExistingInput,
  type StartInput,
  type ViewStateInput,
  decideAction,
  decideContent,
  decideExisting,
  decideStart,
  startMode,
  viewState,
} from './policy.ts';

const NOW = new Date('2027-03-05T12:00:00.000Z');
const HOUR = 3_600_000;

const START: StartInput = {
  dmsOpen: true,
  recipient: 'visible',
  policy: 'everyone',
  recipientFollowsSender: true,
  senderIsNew: false,
  conversationsStartedLast24h: 0,
  hiddenOrBlockedLast24h: 0,
};

const EXISTING: ExistingInput = {
  dmsOpen: true,
  visible: true,
  status: 'active',
  viewerIsRequester: true,
  declinedAt: null,
  now: NOW,
  requesterMessagesSinceStart: 0,
  startModeForViewer: 'active',
  helpGate: false,
  viaStart: false,
};

const CONTENT: ContentInput = {
  resulting: 'active',
  hasBody: true,
  hasPhoto: false,
  hasShared: false,
  bodyHasLink: false,
  senderIsNew: false,
  keywordHit: false,
};

const VIEW: ViewStateInput = {
  isMember: true,
  visible: true,
  status: 'active',
  viewerIsRequester: true,
  helpGate: false,
};

const POLICIES: readonly DmPolicy[] = ['everyone', 'following', 'none'];
const SENDER_AGES = [false, true] as const;

function before(ms: number): Date {
  return new Date(NOW.getTime() - ms);
}

describe('startMode', () => {
  it('maps the six combinations', () => {
    expect(startMode('none', true)).toBe('not_allowed');
    expect(startMode('none', false)).toBe('not_allowed');
    expect(startMode('following', true)).toBe('active');
    expect(startMode('following', false)).toBe('not_allowed');
    expect(startMode('everyone', true)).toBe('active');
    expect(startMode('everyone', false)).toBe('request');
  });
});

describe('viewState', () => {
  it('V-01 an active conversation', () => {
    for (const viewerIsRequester of [true, false]) {
      expect(viewState({ ...VIEW, status: 'active', viewerIsRequester })).toEqual({
        visible: true,
        state: 'active',
        box: 'inbox',
        countedIn: 'messages',
        showsOtherLastRead: true,
        send: 'yes',
      });
      expect(viewState({ ...VIEW, status: 'active', viewerIsRequester, helpGate: true })).toEqual({
        visible: true,
        state: 'active',
        box: 'inbox',
        countedIn: 'messages',
        showsOtherLastRead: true,
        send: 'no',
      });
    }
  });

  it('V-01 with the help gate holding cannot send', () => {
    for (const viewerIsRequester of [true, false]) {
      const view = viewState({ ...VIEW, status: 'active', viewerIsRequester, helpGate: true });
      expect(view.visible && view.send).toBe('no');
      // The gate changes nothing else of the view.
      expect(view).toMatchObject({ visible: true, state: 'active', countedIn: 'messages' });
    }
    // The gate is read only for an active conversation.
    expect(
      viewState({ ...VIEW, status: 'request', viewerIsRequester: true, helpGate: true }),
    ).toEqual(viewState({ ...VIEW, status: 'request', viewerIsRequester: true, helpGate: false }));
  });

  it('V-02 the requester of a request', () => {
    expect(viewState({ ...VIEW, status: 'request', viewerIsRequester: true })).toEqual({
      visible: true,
      state: 'request_outgoing',
      box: 'inbox',
      countedIn: null,
      showsOtherLastRead: false,
      send: 'while_messages_left',
    });
  });

  it('V-03 the recipient of a request', () => {
    expect(viewState({ ...VIEW, status: 'request', viewerIsRequester: false })).toEqual({
      visible: true,
      state: 'request_incoming',
      box: 'requests',
      countedIn: 'requests',
      showsOtherLastRead: false,
      send: 'no',
    });
  });

  it('V-04 a declined conversation looks pending to its requester', () => {
    expect(viewState({ ...VIEW, status: 'declined', viewerIsRequester: true })).toEqual({
      visible: true,
      state: 'request_outgoing',
      box: 'inbox',
      countedIn: null,
      showsOtherLastRead: false,
      send: 'while_messages_left',
    });
  });

  it('V-05 a declined conversation is gone for the decliner', () => {
    expect(viewState({ ...VIEW, status: 'declined', viewerIsRequester: false })).toEqual({
      visible: false,
    });
  });

  it('V-06 a non-member or an invisible conversation', () => {
    for (const status of ['active', 'request', 'declined'] as const) {
      for (const viewerIsRequester of [true, false]) {
        expect(viewState({ ...VIEW, status, viewerIsRequester, isMember: false })).toEqual({
          visible: false,
        });
        expect(viewState({ ...VIEW, status, viewerIsRequester, visible: false })).toEqual({
          visible: false,
        });
      }
    }
  });
});

describe('decideStart (a suspended sender is refused by the auth middleware, proved by the endpoint tests)', () => {
  const unseen: readonly [string, string][] = [
    ['S-02', 'refuses a user who does not exist'],
    ['S-03', 'refuses a suspended recipient'],
    ['S-04', 'refuses a recipient whose account is being deleted'],
    ['S-05', 'refuses a recipient whose sign-up is unfinished'],
    ['S-06', 'refuses a recipient the sender blocks'],
    ['S-07', 'refuses a recipient who blocks the sender'],
  ];

  for (const policy of POLICIES) {
    it(`S-01 (${policy}) refuses the sender themself`, () => {
      for (const senderIsNew of SENDER_AGES) {
        for (const recipientFollowsSender of [true, false]) {
          expect(
            decideStart({
              ...START,
              recipient: 'self',
              policy,
              senderIsNew,
              recipientFollowsSender,
            }),
          ).toEqual({ ok: false, code: 'cannot_message_self' });
        }
      }
    });
  }

  for (const [row, behaviour] of unseen) {
    for (const policy of POLICIES) {
      it(`${row} (${policy}) ${behaviour}`, () => {
        for (const senderIsNew of SENDER_AGES) {
          for (const recipientFollowsSender of [true, false]) {
            expect(
              decideStart({
                ...START,
                recipient: 'not_visible',
                policy,
                senderIsNew,
                recipientFollowsSender,
              }),
            ).toEqual({ ok: false, code: 'not_found' });
          }
        }
      });
    }
  }

  it('S-08 starts active when the recipient follows (policy everyone)', () => {
    for (const senderIsNew of SENDER_AGES) {
      expect(
        decideStart({ ...START, policy: 'everyone', recipientFollowsSender: true, senderIsNew }),
      ).toEqual({ ok: true, status: 'active' });
    }
  });

  it('S-09 starts active when the recipient follows (policy following)', () => {
    for (const senderIsNew of SENDER_AGES) {
      expect(
        decideStart({ ...START, policy: 'following', recipientFollowsSender: true, senderIsNew }),
      ).toEqual({ ok: true, status: 'active' });
    }
  });

  it('S-10 policy none refuses even a followed sender', () => {
    for (const senderIsNew of SENDER_AGES) {
      expect(
        decideStart({ ...START, policy: 'none', recipientFollowsSender: true, senderIsNew }),
      ).toEqual({ ok: false, code: 'messages_not_allowed' });
    }
  });

  it('S-11 starts a request when the recipient does not follow (policy everyone)', () => {
    for (const senderIsNew of SENDER_AGES) {
      expect(
        decideStart({ ...START, policy: 'everyone', recipientFollowsSender: false, senderIsNew }),
      ).toEqual({ ok: true, status: 'request' });
    }
  });

  it('S-12 policy following refuses a sender the recipient does not follow', () => {
    for (const senderIsNew of SENDER_AGES) {
      expect(
        decideStart({ ...START, policy: 'following', recipientFollowsSender: false, senderIsNew }),
      ).toEqual({ ok: false, code: 'messages_not_allowed' });
    }
  });

  it('S-13 policy none refuses a sender the recipient does not follow', () => {
    for (const senderIsNew of SENDER_AGES) {
      expect(
        decideStart({ ...START, policy: 'none', recipientFollowsSender: false, senderIsNew }),
      ).toEqual({ ok: false, code: 'messages_not_allowed' });
    }
  });

  for (const policy of POLICIES) {
    it(`S-14 (${policy}) the kill switch refuses every start`, () => {
      for (const senderIsNew of SENDER_AGES) {
        for (const recipient of ['self', 'not_visible', 'visible'] as const) {
          for (const recipientFollowsSender of [true, false]) {
            expect(
              decideStart({
                ...START,
                dmsOpen: false,
                recipient,
                policy,
                senderIsNew,
                recipientFollowsSender,
              }),
            ).toEqual({ ok: false, code: 'dms_paused' });
          }
        }
      }
    });
  }

  it("L-01 a new account's 5th conversation in 24 hours is allowed", () => {
    expect(decideStart({ ...START, senderIsNew: true, conversationsStartedLast24h: 4 })).toEqual({
      ok: true,
      status: 'active',
    });
  });

  it("L-02 a new account's 6th conversation is refused", () => {
    expect(decideStart({ ...START, senderIsNew: true, conversationsStartedLast24h: 5 })).toEqual({
      ok: false,
      code: 'daily_limit_reached',
    });
    expect(decideStart({ ...START, senderIsNew: true, conversationsStartedLast24h: 6 })).toEqual({
      ok: false,
      code: 'daily_limit_reached',
    });
  });

  it("L-03 an established account's 30th conversation is allowed", () => {
    expect(decideStart({ ...START, senderIsNew: false, conversationsStartedLast24h: 29 })).toEqual({
      ok: true,
      status: 'active',
    });
  });

  it("L-04 an established account's 31st conversation is refused", () => {
    expect(decideStart({ ...START, senderIsNew: false, conversationsStartedLast24h: 30 })).toEqual({
      ok: false,
      code: 'daily_limit_reached',
    });
    expect(decideStart({ ...START, senderIsNew: true, conversationsStartedLast24h: 29 })).toEqual({
      ok: false,
      code: 'daily_limit_reached',
    });
  });

  it('L-05 two hidden or blocked messages do not stop a start', () => {
    for (const senderIsNew of SENDER_AGES) {
      expect(decideStart({ ...START, senderIsNew, hiddenOrBlockedLast24h: 2 })).toEqual({
        ok: true,
        status: 'active',
      });
    }
  });

  it('L-06 three hidden or blocked messages stop new conversations', () => {
    for (const senderIsNew of SENDER_AGES) {
      for (const hiddenOrBlockedLast24h of [3, 4]) {
        expect(decideStart({ ...START, senderIsNew, hiddenOrBlockedLast24h })).toEqual({
          ok: false,
          code: 'daily_limit_reached',
        });
      }
    }
  });

  it('the kill switch wins over self', () => {
    expect(decideStart({ ...START, dmsOpen: false, recipient: 'self' })).toEqual({
      ok: false,
      code: 'dms_paused',
    });
  });

  it('self wins over the policy', () => {
    expect(decideStart({ ...START, recipient: 'self', policy: 'none' })).toEqual({
      ok: false,
      code: 'cannot_message_self',
    });
  });

  it('not visible wins over the policy', () => {
    expect(decideStart({ ...START, recipient: 'not_visible', policy: 'none' })).toEqual({
      ok: false,
      code: 'not_found',
    });
  });

  it('the policy wins over the limits', () => {
    expect(
      decideStart({
        ...START,
        policy: 'following',
        recipientFollowsSender: false,
        senderIsNew: true,
        conversationsStartedLast24h: 9,
        hiddenOrBlockedLast24h: 9,
      }),
    ).toEqual({ ok: false, code: 'messages_not_allowed' });
  });
});

describe('decideExisting', () => {
  const STATUSES = ['active', 'request', 'declined'] as const;

  it('X-01 the kill switch refuses every send', () => {
    for (const status of STATUSES) {
      for (const viewerIsRequester of [true, false]) {
        expect(
          decideExisting({
            ...EXISTING,
            dmsOpen: false,
            status,
            viewerIsRequester,
            declinedAt: status === 'declined' ? before(721 * HOUR) : null,
            viaStart: true,
          }),
        ).toEqual({ ok: false, code: 'dms_paused' });
      }
    }
  });

  it('X-02 an invisible conversation is not found', () => {
    for (const status of STATUSES) {
      for (const viewerIsRequester of [true, false]) {
        expect(
          decideExisting({
            ...EXISTING,
            visible: false,
            status,
            viewerIsRequester,
            declinedAt: status === 'declined' ? before(721 * HOUR) : null,
            viaStart: true,
          }),
        ).toEqual({ ok: false, code: 'not_found' });
      }
    }
  });

  it('X-03 an active conversation accepts', () => {
    for (const viewerIsRequester of [true, false]) {
      expect(decideExisting({ ...EXISTING, status: 'active', viewerIsRequester })).toEqual({
        ok: true,
        effect: 'append_active',
      });
    }
  });

  it('X-04 the help gate holds the sender', () => {
    for (const viewerIsRequester of [true, false]) {
      expect(
        decideExisting({ ...EXISTING, status: 'active', viewerIsRequester, helpGate: true }),
      ).toEqual({ ok: false, code: 'awaiting_reply' });
    }
  });

  it('X-05 a requester under the cap appends', () => {
    for (const requesterMessagesSinceStart of [0, 2]) {
      for (const startModeForViewer of ['active', 'request'] as const) {
        expect(
          decideExisting({
            ...EXISTING,
            status: 'request',
            viewerIsRequester: true,
            requesterMessagesSinceStart,
            startModeForViewer,
          }),
        ).toEqual({ ok: true, effect: 'append_request' });
      }
    }
  });

  it('X-06 the fourth request message waits', () => {
    for (const startModeForViewer of ['active', 'request'] as const) {
      expect(
        decideExisting({
          ...EXISTING,
          status: 'request',
          viewerIsRequester: true,
          requesterMessagesSinceStart: 3,
          startModeForViewer,
        }),
      ).toEqual({ ok: false, code: 'awaiting_reply' });
    }
  });

  it("X-07 a request the recipient's setting now refuses waits", () => {
    expect(
      decideExisting({
        ...EXISTING,
        status: 'request',
        viewerIsRequester: true,
        requesterMessagesSinceStart: 0,
        startModeForViewer: 'not_allowed',
      }),
    ).toEqual({ ok: false, code: 'awaiting_reply' });
  });

  it('X-08 the recipient accepts before replying', () => {
    for (const viaStart of [false, true]) {
      expect(
        decideExisting({ ...EXISTING, status: 'request', viewerIsRequester: false, viaStart }),
      ).toEqual({ ok: false, code: 'request_not_accepted' });
    }
  });

  it('X-09 a declined requester waits whatever the count', () => {
    for (const declinedAt of [before(1 * HOUR), before(720 * HOUR - 1)]) {
      for (const requesterMessagesSinceStart of [0, 3]) {
        expect(
          decideExisting({
            ...EXISTING,
            status: 'declined',
            viewerIsRequester: true,
            declinedAt,
            requesterMessagesSinceStart,
          }),
        ).toEqual({ ok: false, code: 'awaiting_reply' });
      }
    }
    expect(
      decideExisting({
        ...EXISTING,
        status: 'declined',
        viewerIsRequester: true,
        declinedAt: null,
      }),
    ).toEqual({ ok: false, code: 'awaiting_reply' });
  });

  it('X-10 after 30 days the request reopens though the recipient follows', () => {
    expect(
      decideExisting({
        ...EXISTING,
        status: 'declined',
        viewerIsRequester: true,
        declinedAt: before(721 * HOUR),
        startModeForViewer: 'active',
      }),
    ).toEqual({ ok: true, effect: 'reset_to_request' });
  });

  it('X-11 after 30 days the request reopens', () => {
    for (const requesterMessagesSinceStart of [0, 3]) {
      expect(
        decideExisting({
          ...EXISTING,
          status: 'declined',
          viewerIsRequester: true,
          declinedAt: before(721 * HOUR),
          startModeForViewer: 'request',
          requesterMessagesSinceStart,
        }),
      ).toEqual({ ok: true, effect: 'reset_to_request' });
    }
  });

  it('X-12 after 30 days a refusing setting refuses', () => {
    expect(
      decideExisting({
        ...EXISTING,
        status: 'declined',
        viewerIsRequester: true,
        declinedAt: before(721 * HOUR),
        startModeForViewer: 'not_allowed',
      }),
    ).toEqual({ ok: false, code: 'messages_not_allowed' });
  });

  it('X-13 the decliner cannot send into the declined thread', () => {
    for (const startModeForViewer of ['active', 'request', 'not_allowed'] as const) {
      expect(
        decideExisting({
          ...EXISTING,
          status: 'declined',
          viewerIsRequester: false,
          declinedAt: before(1 * HOUR),
          viaStart: false,
          startModeForViewer,
        }),
      ).toEqual({ ok: false, code: 'not_found' });
    }
  });

  it('X-14 the decliner restarts as active', () => {
    expect(
      decideExisting({
        ...EXISTING,
        status: 'declined',
        viewerIsRequester: false,
        declinedAt: before(1 * HOUR),
        viaStart: true,
        startModeForViewer: 'active',
      }),
    ).toEqual({ ok: true, effect: 'restart_active' });
  });

  it('X-15 the decliner restarts as a request', () => {
    expect(
      decideExisting({
        ...EXISTING,
        status: 'declined',
        viewerIsRequester: false,
        declinedAt: before(1 * HOUR),
        viaStart: true,
        startModeForViewer: 'request',
      }),
    ).toEqual({ ok: true, effect: 'restart_request' });
  });

  it("X-16 the decliner's restart is refused by the setting", () => {
    expect(
      decideExisting({
        ...EXISTING,
        status: 'declined',
        viewerIsRequester: false,
        declinedAt: before(1 * HOUR),
        viaStart: true,
        startModeForViewer: 'not_allowed',
      }),
    ).toEqual({ ok: false, code: 'messages_not_allowed' });
  });

  it('X-17 exactly 30 days is enough', () => {
    expect(
      decideExisting({
        ...EXISTING,
        status: 'declined',
        viewerIsRequester: true,
        declinedAt: before(720 * HOUR),
        startModeForViewer: 'active',
      }),
    ).toEqual({ ok: true, effect: 'reset_to_request' });
    expect(
      decideExisting({
        ...EXISTING,
        status: 'declined',
        viewerIsRequester: true,
        declinedAt: before(720 * HOUR - 1),
        startModeForViewer: 'active',
      }),
    ).toEqual({ ok: false, code: 'awaiting_reply' });
  });
});

describe('decideContent', () => {
  const MESSAGE_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f60';

  it('C-01 text in an active conversation is sent', () => {
    for (const senderIsNew of SENDER_AGES) {
      expect(decideContent({ ...CONTENT, senderIsNew })).toEqual({ ok: true, status: 'sent' });
    }
  });

  it("C-02 a new account's link in an active conversation is sent", () => {
    expect(decideContent({ ...CONTENT, bodyHasLink: true, senderIsNew: true })).toEqual({
      ok: true,
      status: 'sent',
    });
  });

  it('C-03 a photo is processing', () => {
    for (const senderIsNew of SENDER_AGES) {
      expect(decideContent({ ...CONTENT, hasBody: false, hasPhoto: true, senderIsNew })).toEqual({
        ok: true,
        status: 'processing',
      });
    }
  });

  it('C-04 a photo with text is processing', () => {
    for (const senderIsNew of SENDER_AGES) {
      expect(decideContent({ ...CONTENT, hasBody: true, hasPhoto: true, senderIsNew })).toEqual({
        ok: true,
        status: 'processing',
      });
    }
  });

  it('C-05 a shared item is sent', () => {
    for (const senderIsNew of SENDER_AGES) {
      expect(decideContent({ ...CONTENT, hasBody: false, hasShared: true, senderIsNew })).toEqual({
        ok: true,
        status: 'sent',
      });
    }
  });

  it('C-06 a shared item with text is sent', () => {
    for (const senderIsNew of SENDER_AGES) {
      expect(decideContent({ ...CONTENT, hasBody: true, hasShared: true, senderIsNew })).toEqual({
        ok: true,
        status: 'sent',
      });
    }
  });

  it('C-07 plain text in a request is sent', () => {
    for (const senderIsNew of SENDER_AGES) {
      expect(decideContent({ ...CONTENT, resulting: 'request', senderIsNew })).toEqual({
        ok: true,
        status: 'sent',
      });
    }
  });

  it("C-08 an established sender's link in a request is sent", () => {
    expect(
      decideContent({ ...CONTENT, resulting: 'request', bodyHasLink: true, senderIsNew: false }),
    ).toEqual({ ok: true, status: 'sent' });
  });

  it("C-09 a new account's link in a request is refused", () => {
    for (const keywordHit of [false, true]) {
      expect(
        decideContent({
          ...CONTENT,
          resulting: 'request',
          bodyHasLink: true,
          senderIsNew: true,
          keywordHit,
        }),
      ).toEqual({ ok: false, code: 'links_not_allowed' });
    }
  });

  it('C-10 a keyword hit in a request is hidden', () => {
    for (const senderIsNew of SENDER_AGES) {
      expect(
        decideContent({ ...CONTENT, resulting: 'request', keywordHit: true, senderIsNew }),
      ).toEqual({ ok: true, status: 'hidden' });
    }
  });

  it("C-11 an established sender's link with a keyword hit is hidden", () => {
    expect(
      decideContent({
        ...CONTENT,
        resulting: 'request',
        bodyHasLink: true,
        senderIsNew: false,
        keywordHit: true,
      }),
    ).toEqual({ ok: true, status: 'hidden' });
  });

  it('C-12 a photo in a request is refused', () => {
    for (const hasBody of [false, true]) {
      for (const keywordHit of [false, true]) {
        for (const senderIsNew of SENDER_AGES) {
          expect(
            decideContent({
              ...CONTENT,
              resulting: 'request',
              hasBody,
              hasPhoto: true,
              keywordHit,
              senderIsNew,
            }),
          ).toEqual({ ok: false, code: 'request_text_only' });
        }
      }
    }
    expect(
      decideContent({
        ...CONTENT,
        resulting: 'request',
        hasBody: true,
        hasPhoto: true,
        bodyHasLink: true,
        senderIsNew: true,
      }),
    ).toEqual({ ok: false, code: 'request_text_only' });
  });

  it('C-13 a shared item in a request is refused', () => {
    for (const hasBody of [false, true]) {
      expect(decideContent({ ...CONTENT, resulting: 'request', hasBody, hasShared: true })).toEqual(
        { ok: false, code: 'request_text_only' },
      );
    }
  });

  it('C-14 nothing to send is refused by the schema', () => {
    const result = MessageInputSchema.safeParse({ id: MESSAGE_ID });
    expect(result.success).toBe(false);
    expect(result.error?.issues).toHaveLength(1);
    expect(result.error?.issues[0]).toMatchObject({ path: ['body'], params: { code: 'required' } });
    expect(() =>
      decideContent({ ...CONTENT, hasBody: false, hasPhoto: false, hasShared: false }),
    ).toThrow('content input failed the schema');
  });

  it('C-15 a photo and a shared item together are refused by the schema', () => {
    const result = MessageInputSchema.safeParse({
      id: MESSAGE_ID,
      uploadKey:
        'incoming/0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f61/0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f62.jpg',
      shared: { type: 'post', id: '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f63' },
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues).toHaveLength(1);
    expect(result.error?.issues[0]).toMatchObject({
      path: ['shared'],
      params: { code: 'not_allowed' },
    });
    for (const resulting of ['active', 'request'] as const) {
      expect(() =>
        decideContent({ ...CONTENT, resulting, hasPhoto: true, hasShared: true }),
      ).toThrow('content input failed the schema');
    }
  });

  it('an active conversation is never keyword-checked', () => {
    expect(decideContent({ ...CONTENT, resulting: 'active', keywordHit: true })).toEqual({
      ok: true,
      status: 'sent',
    });
    expect(
      decideContent({
        ...CONTENT,
        resulting: 'active',
        keywordHit: true,
        bodyHasLink: true,
        senderIsNew: true,
      }),
    ).toEqual({ ok: true, status: 'sent' });
  });
});

describe('decideAction', () => {
  const activeRequester = { visible: true, status: 'active', viewerIsRequester: true } as const;
  const activeOther = { visible: true, status: 'active', viewerIsRequester: false } as const;
  const requestRequester = { visible: true, status: 'request', viewerIsRequester: true } as const;
  const requestRecipient = { visible: true, status: 'request', viewerIsRequester: false } as const;
  const declinedRequester = { visible: true, status: 'declined', viewerIsRequester: true } as const;
  const invisible = { visible: false, status: 'active', viewerIsRequester: true } as const;
  const declinedDecliner = { visible: true, status: 'declined', viewerIsRequester: false } as const;

  it('A-01 accept', () => {
    expect(decideAction('accept', activeRequester)).toEqual({ ok: true, effect: 'none' });
    expect(decideAction('accept', activeOther)).toEqual({ ok: true, effect: 'none' });
    expect(decideAction('accept', requestRequester)).toEqual({ ok: false, code: 'forbidden' });
    expect(decideAction('accept', requestRecipient)).toEqual({ ok: true, effect: 'activate' });
    expect(decideAction('accept', declinedRequester)).toEqual({ ok: false, code: 'forbidden' });
    expect(decideAction('accept', invisible)).toEqual({ ok: false, code: 'not_found' });
    expect(decideAction('accept', declinedDecliner)).toEqual({ ok: false, code: 'not_found' });
  });

  it('A-02 decline', () => {
    expect(decideAction('decline', activeRequester)).toEqual({ ok: false, code: 'not_a_request' });
    expect(decideAction('decline', activeOther)).toEqual({ ok: false, code: 'not_a_request' });
    expect(decideAction('decline', requestRequester)).toEqual({ ok: false, code: 'forbidden' });
    expect(decideAction('decline', requestRecipient)).toEqual({ ok: true, effect: 'decline' });
    expect(decideAction('decline', declinedRequester)).toEqual({ ok: false, code: 'forbidden' });
    expect(decideAction('decline', invisible)).toEqual({ ok: false, code: 'not_found' });
    expect(decideAction('decline', declinedDecliner)).toEqual({ ok: false, code: 'not_found' });
  });

  it('A-03 read', () => {
    expect(decideAction('read', activeRequester)).toEqual({ ok: true, effect: 'read' });
    expect(decideAction('read', activeOther)).toEqual({ ok: true, effect: 'read' });
    expect(decideAction('read', requestRequester)).toEqual({ ok: true, effect: 'read' });
    expect(decideAction('read', requestRecipient)).toEqual({ ok: true, effect: 'read' });
    expect(decideAction('read', declinedRequester)).toEqual({ ok: true, effect: 'read' });
    expect(decideAction('read', invisible)).toEqual({ ok: false, code: 'not_found' });
    expect(decideAction('read', declinedDecliner)).toEqual({ ok: false, code: 'not_found' });
  });

  it('A-04 mute', () => {
    expect(decideAction('mute', activeRequester)).toEqual({ ok: true, effect: 'mute' });
    expect(decideAction('mute', activeOther)).toEqual({ ok: true, effect: 'mute' });
    expect(decideAction('mute', requestRequester)).toEqual({ ok: true, effect: 'mute' });
    expect(decideAction('mute', requestRecipient)).toEqual({ ok: true, effect: 'mute' });
    expect(decideAction('mute', declinedRequester)).toEqual({ ok: true, effect: 'mute' });
    expect(decideAction('mute', invisible)).toEqual({ ok: false, code: 'not_found' });
    expect(decideAction('mute', declinedDecliner)).toEqual({ ok: false, code: 'not_found' });
  });

  it('A-05 delete for me', () => {
    expect(decideAction('clear', activeRequester)).toEqual({ ok: true, effect: 'clear' });
    expect(decideAction('clear', activeOther)).toEqual({ ok: true, effect: 'clear' });
    expect(decideAction('clear', requestRequester)).toEqual({ ok: true, effect: 'clear' });
    expect(decideAction('clear', requestRecipient)).toEqual({ ok: true, effect: 'decline' });
    expect(decideAction('clear', declinedRequester)).toEqual({ ok: true, effect: 'clear' });
    expect(decideAction('clear', invisible)).toEqual({ ok: false, code: 'not_found' });
    expect(decideAction('clear', declinedDecliner)).toEqual({ ok: false, code: 'not_found' });
  });

  it('A-06 remove own message', () => {
    expect(decideAction('remove_own', activeRequester)).toEqual({ ok: true, effect: 'remove' });
    expect(decideAction('remove_own', activeOther)).toEqual({ ok: true, effect: 'remove' });
    expect(decideAction('remove_own', requestRequester)).toEqual({ ok: true, effect: 'remove' });
    expect(decideAction('remove_own', requestRecipient)).toEqual({ ok: true, effect: 'remove' });
    expect(decideAction('remove_own', declinedRequester)).toEqual({ ok: true, effect: 'remove' });
    expect(decideAction('remove_own', invisible)).toEqual({ ok: false, code: 'not_found' });
    expect(decideAction('remove_own', declinedDecliner)).toEqual({ ok: false, code: 'not_found' });
  });

  it("A-07 remove another member's message", () => {
    expect(decideAction('remove_other', activeRequester)).toEqual({ ok: false, code: 'forbidden' });
    expect(decideAction('remove_other', activeOther)).toEqual({ ok: false, code: 'forbidden' });
    expect(decideAction('remove_other', requestRequester)).toEqual({
      ok: false,
      code: 'forbidden',
    });
    expect(decideAction('remove_other', requestRecipient)).toEqual({
      ok: false,
      code: 'forbidden',
    });
    expect(decideAction('remove_other', declinedRequester)).toEqual({
      ok: false,
      code: 'forbidden',
    });
    expect(decideAction('remove_other', invisible)).toEqual({ ok: false, code: 'not_found' });
    expect(decideAction('remove_other', declinedDecliner)).toEqual({
      ok: false,
      code: 'not_found',
    });
  });
});

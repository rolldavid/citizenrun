import {
  UNREAD_COUNT_CAP,
  UNREAD_NOTIFICATIONS_CAP,
  WS_PING_ID_MAX,
  WsServerFrameSchema,
} from '@citizenrun/shared';
import { expect, it } from 'vitest';

import { serverFrameOf } from './frame';

const ID = '01890000-0000-7000-8000-000000009901';
const TYPES = [
  ...['message', 'read', 'request', 'notification', 'unread', 'resync', 'pong'],
  ...['ping', 'session_ended', 'Message', '', 7, null, undefined],
];
const IDS = [ID, ID.toUpperCase(), 'none', '', 7, null, undefined];
const COUNTS = [0, 1, -1, 1.5, '1', null, undefined, Number.NaN, Infinity];

it('reads every frame as its schema does', () => {
  const caps = [UNREAD_COUNT_CAP, UNREAD_NOTIFICATIONS_CAP, WS_PING_ID_MAX].flatMap((cap) => [
    cap,
    cap + 1,
  ]);
  const raws: unknown[] = [null, undefined, 'message', 7, [], {}, [{ type: 'resync' }]];
  for (const type of TYPES) {
    for (const conversationId of IDS) {
      for (const messageId of IDS) {
        raws.push({ type, conversationId, messageId, added: true });
      }
    }
    for (const first of [...COUNTS, ...caps]) {
      raws.push({ type, unreadNotifications: first }, { type, id: first });
      for (const second of [...COUNTS, ...caps]) {
        raws.push({ type, messages: first, requests: second });
      }
    }
  }
  let read = 0;
  for (const raw of raws) {
    const parsed = WsServerFrameSchema.safeParse(raw);
    if (parsed.success) read += 1;
    expect(serverFrameOf(raw), JSON.stringify(raw)).toEqual(parsed.success ? parsed.data : null);
  }
  expect(read).toBeGreaterThan(20);
});

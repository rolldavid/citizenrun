import type { StoredMessageStatus } from '@citizenrun/db';
import { captureOsEvents, getTestDb } from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import { describe, expect, it, onTestFinished } from 'vitest';
import { emitMessageRemoved } from './message-frames.ts';

// Row E-06 for a removed message: `message` to the sender always, to the other member only when
// the message was delivered. Ids only, sent at commit.

class Rollback extends Error {}

function removedMessage(status: StoredMessageStatus) {
  return {
    id: newId(),
    conversationId: newId(),
    senderId: newId(),
    otherId: newId(),
    status,
  };
}

async function framesOf(status: StoredMessageStatus) {
  const capture = await captureOsEvents(getTestDb());
  onTestFinished(() => capture.stop());
  const m = removedMessage(status);
  await getTestDb().transaction(async (tx) => {
    await emitMessageRemoved(tx, m);
  });
  await capture.flush();
  return { m, events: [...capture.events], invalid: [...capture.invalidPayloads] };
}

describe('emitMessageRemoved', () => {
  it.each(['sent', 'hidden'] as const)(
    'a %s message tells the sender and the other member',
    async (status) => {
      const { m, events, invalid } = await framesOf(status);
      expect(events).toEqual([
        { u: m.senderId, t: 'message', c: m.conversationId, m: m.id },
        { u: m.otherId, t: 'message', c: m.conversationId, m: m.id },
      ]);
      expect(invalid).toEqual([]);
    },
  );

  it.each(['processing', 'blocked'] as const)(
    'a %s message tells the sender only',
    async (status) => {
      const { m, events, invalid } = await framesOf(status);
      expect(events).toEqual([{ u: m.senderId, t: 'message', c: m.conversationId, m: m.id }]);
      expect(invalid).toEqual([]);
    },
  );

  it('sends nothing when the transaction rolls back', async () => {
    const capture = await captureOsEvents(getTestDb());
    onTestFinished(() => capture.stop());
    await expect(
      getTestDb().transaction(async (tx) => {
        await emitMessageRemoved(tx, removedMessage('sent'));
        throw new Rollback('roll back');
      }),
    ).rejects.toBeInstanceOf(Rollback);
    await capture.flush();
    expect(capture.payloads).toEqual([]);
  });
});

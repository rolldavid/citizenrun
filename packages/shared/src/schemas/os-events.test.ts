import { describe, expect, it } from 'vitest';
import { OsEventSchema } from './os-events.ts';

const U = '01890a5d-ac96-774b-bcce-b302099a8057';
const C = '01890a5d-ac96-774b-bcce-b302099a8058';
const M = '01890a5d-ac96-774b-bcce-b302099a8059';
const S = '01890a5d-ac96-774b-bcce-b302099a805a';

describe('OsEvent', () => {
  it('os events serialise in the fixed key order', () => {
    expect(JSON.stringify(OsEventSchema.parse({ m: M, c: C, t: 'message', u: U }))).toBe(
      '{"u":"01890a5d-ac96-774b-bcce-b302099a8057","t":"message","c":"01890a5d-ac96-774b-bcce-b302099a8058","m":"01890a5d-ac96-774b-bcce-b302099a8059"}',
    );
    expect(JSON.stringify(OsEventSchema.parse({ c: C, t: 'request', u: U }))).toBe(
      '{"u":"01890a5d-ac96-774b-bcce-b302099a8057","t":"request","c":"01890a5d-ac96-774b-bcce-b302099a8058"}',
    );
  });

  it('os events drop unknown keys', () => {
    expect(
      JSON.stringify(OsEventSchema.parse({ u: U, t: 'message', c: C, m: M, body: 'hello' })),
    ).toBe(
      '{"u":"01890a5d-ac96-774b-bcce-b302099a8057","t":"message","c":"01890a5d-ac96-774b-bcce-b302099a8058","m":"01890a5d-ac96-774b-bcce-b302099a8059"}',
    );
  });

  it('session_ended takes an optional session', () => {
    expect(JSON.stringify(OsEventSchema.parse({ s: S, t: 'session_ended', u: U }))).toBe(
      '{"u":"01890a5d-ac96-774b-bcce-b302099a8057","t":"session_ended","s":"01890a5d-ac96-774b-bcce-b302099a805a"}',
    );
    expect(JSON.stringify(OsEventSchema.parse({ t: 'session_ended', u: U }))).toBe(
      '{"u":"01890a5d-ac96-774b-bcce-b302099a8057","t":"session_ended"}',
    );
  });

  it('an unknown event or a missing id fails', () => {
    expect(OsEventSchema.safeParse({ u: U, t: 'resync' }).success).toBe(false);
    expect(OsEventSchema.safeParse({ u: U, t: 'message', c: C }).success).toBe(false);
    expect(OsEventSchema.safeParse({ u: 'x', t: 'unread' }).success).toBe(false);
  });

  it('a change of a room names nobody', () => {
    expect(JSON.stringify(OsEventSchema.parse({ v: 4, r: C, t: 'room', u: U, m: M }))).toBe(
      `{"t":"room","r":"${C}","v":4}`,
    );
  });

  it('a place in a protected chat names two people at most', () => {
    const event = { h: 7, q: M, u: [U, C], t: 'chat_queue', text: 'x' };
    expect(JSON.stringify(OsEventSchema.parse(event))).toBe(
      `{"u":["${U}","${C}"],"t":"chat_queue","q":"${M}","h":7}`,
    );
    expect(OsEventSchema.safeParse({ ...event, u: [U, C, S] }).success).toBe(false);
    expect(OsEventSchema.parse({ ...event, o: U })).toEqual({
      u: [U, C],
      t: 'chat_queue',
      q: M,
      h: 7,
      o: U,
    });
  });

  it('the largest payload is under 160 bytes', () => {
    const events = [
      { u: U, t: 'message', c: C, m: M },
      { u: U, t: 'read', c: C, m: M },
      { u: U, t: 'request', c: C },
      { u: U, t: 'notification' },
      { u: U, t: 'unread' },
      { u: U, t: 'session_ended', s: S },
      { t: 'room', r: C, v: Number.MAX_SAFE_INTEGER, g: 1, z: 1 },
      { u: U, t: 'room_reply', r: C, v: Number.MAX_SAFE_INTEGER },
      { u: U, t: 'room_out', r: C },
      { t: 'room_shut', r: C },
      { u: U, t: 'rooms_reset' },
      { u: null, t: 'chat_queue', q: M, h: Number.MAX_SAFE_INTEGER, o: U },
      { u: U, t: 'chat_devices' },
      { u: U, t: 'chat_out', q: C },
      { u: U, t: 'chat_read', q: C, m: M, o: false },
      { u: U, t: 'chat_cleared', q: C, h: Number.MAX_SAFE_INTEGER },
    ];
    for (const event of events) {
      const bytes = new TextEncoder().encode(JSON.stringify(OsEventSchema.parse(event))).length;
      expect(bytes, event.t).toBeLessThan(160);
    }
  });
});

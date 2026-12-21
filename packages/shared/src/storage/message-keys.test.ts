import { describe, expect, it } from 'vitest';
import { messageMediaKeys } from './message-keys.ts';

const CONVERSATION = '0195a7e0-0000-7000-8000-000000000011';
const MESSAGE = '0195a7e0-0000-7000-8000-000000000012';

describe('L-object-keys for messages', () => {
  it('message media keys derive from the two ids', () => {
    expect(messageMediaKeys(CONVERSATION, MESSAGE)).toEqual({
      prefix: `messages/${CONVERSATION}/${MESSAGE}/`,
      full: `messages/${CONVERSATION}/${MESSAGE}/1080.jpg`,
      thumb: `messages/${CONVERSATION}/${MESSAGE}/320.jpg`,
    });
  });

  it('refuses an id that is not a lower-case uuid', () => {
    expect(() => messageMediaKeys(CONVERSATION.toUpperCase(), MESSAGE)).toThrow(RangeError);
    expect(() => messageMediaKeys(CONVERSATION, '../x')).toThrow(RangeError);
  });
});

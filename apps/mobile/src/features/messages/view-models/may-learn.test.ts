import { expect, it } from 'vitest';

import { mayLearnOfMe } from './may-learn';

const answered = { isRequest: false };

it.each([
  ['a chat both are in', { chat: answered, isUnsure: false, state: 'active' }, true],
  ['one that the server has not named yet', { chat: answered, isUnsure: false, state: null }, true],
  ['a request', { chat: { isRequest: true }, isUnsure: false, state: 'active' }, false],
  [
    'a request by the word of the server',
    { chat: answered, isUnsure: false, state: 'request_incoming' },
    false,
  ],
  ['one of before', { chat: null, isUnsure: false, state: 'active' }, true],
  ['a request of before', { chat: null, isUnsure: false, state: 'request_incoming' }, false],
  ['nothing known yet', { chat: null, isUnsure: false, state: null }, false],
  [
    'one that may be with somebody else',
    { chat: answered, isUnsure: true, state: 'active' },
    false,
  ],
] as const)('says of %s whether the other person may learn something', (_, asked, may) => {
  expect(mayLearnOfMe(asked)).toBe(may);
});

import { describe, expect, it } from 'vitest';
import { ConfirmsSchema } from './auth.ts';
import { WaitForWayInBodySchema } from './passkey.ts';

describe('ConfirmsSchema', () => {
  it.each(['account', 'email', 'google', 'passkey:a2V5LWE_-'])('takes %s', (value) => {
    expect(ConfirmsSchema.parse(value)).toBe(value);
  });

  it.each(['', 'apple', 'passkey', 'passkey:', 'passkey:a b', 'account ', 'x-account'])(
    'refuses %j',
    (value) => {
      expect(ConfirmsSchema.safeParse(value).success).toBe(false);
    },
  );
});

describe('WaitForWayInBodySchema', () => {
  const code = { pendingToken: 'A'.repeat(43), code: '012345' };

  it('takes the code sent to an address', () => {
    expect(WaitForWayInBodySchema.parse(code)).toEqual(code);
  });

  it.each([
    ['neither of the two', {}],
    ['a code without its token', { code: '012345' }],
    ['the address itself', { ...code, email: 'someone@example.test' }],
    ['what a passkey gives', { ...code, clientExtensionResults: { prf: {} } }],
  ])('refuses %s', (_, body) => {
    expect(WaitForWayInBodySchema.safeParse(body).success).toBe(false);
  });
});

import { describe, expect, it, vi } from 'vitest';

import { fixtureMe } from '@/lib/view-models/__fixtures__/common';

import { buildSuspended } from './suspended.build';

const SINCE = '2027-02-01T00:00:00.000Z';

function suspendedMe(reason: 'content_policy' | 'legal' = 'content_policy') {
  return fixtureMe({ status: 'suspended', suspension: { reason, since: SINCE } });
}

function inputs(supportEmail: string | null) {
  return { supportEmail, onContinue: vi.fn(), openMail: vi.fn() };
}

describe('buildSuspended', () => {
  it('no screen for an active account', () => {
    expect(buildSuspended(fixtureMe(), inputs('support@example.test'))).toBeNull();
    // A status without its suspension draws nothing either.
    expect(
      buildSuspended(fixtureMe({ status: 'suspended', suspension: null }), inputs(null)),
    ).toBeNull();
  });

  it('appeal needs a support address', () => {
    expect(buildSuspended(suspendedMe(), inputs(null))?.onAppeal).toBeNull();
    expect(buildSuspended(suspendedMe(), inputs(''))?.onAppeal).toBeNull();
  });

  it('appeal opens the support address', () => {
    const input = inputs('support@example.test');
    const vm = buildSuspended(suspendedMe(), input);
    expect(vm).not.toBeNull();
    vm?.onAppeal?.();
    expect(input.openMail).toHaveBeenCalledTimes(1);
    expect(input.openMail).toHaveBeenCalledWith('support@example.test');
    vm?.onContinue();
    expect(input.onContinue).toHaveBeenCalledTimes(1);
  });

  it('the reason is passed as stored', () => {
    expect(buildSuspended(suspendedMe('legal'), inputs(null))).toMatchObject({
      reason: 'legal',
      since: SINCE,
    });
    expect(buildSuspended(suspendedMe(), inputs(null))?.reason).toBe('content_policy');
  });
});

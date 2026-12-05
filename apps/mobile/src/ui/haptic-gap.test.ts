import { describe, expect, it } from 'vitest';

import { hapticsFake } from '@/test/platform/haptics';

import { playHaptic } from './haptic';

// The two cases run one straight after the other, well inside the 100 ms gap: each plays its
// haptic because a test starts with no last haptic.
describe('the haptic gap between tests', () => {
  it('a first test plays its haptic', () => {
    playHaptic('selection');
    expect(hapticsFake.calls).toEqual([{ method: 'selection' }]);
  });

  it('the next test plays its own at once', () => {
    playHaptic('selection');
    expect(hapticsFake.calls).toEqual([{ method: 'selection' }]);
  });
});

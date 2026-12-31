import { describe, expect, it } from 'vitest';

import { afterOffer } from './help-offer';

describe('help offers', () => {
  it('afterOffer opens the thread when a conversation exists', () => {
    expect(afterOffer('u1', 'c1')).toBe('/chats/dm/to-u1');
  });

  it('afterOffer stays when no conversation was opened', () => {
    expect(afterOffer('u1', null)).toBeNull();
  });
});

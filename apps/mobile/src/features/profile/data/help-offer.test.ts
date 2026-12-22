import { describe, expect, it } from 'vitest';

import { afterOffer, helpPressEvent } from './help-offer';

describe('help offers', () => {
  it('afterOffer opens the thread when a conversation exists', () => {
    expect(afterOffer('c1')).toBe('/messages/c1');
  });

  it('afterOffer stays when no conversation was opened', () => {
    expect(afterOffer(null)).toBeNull();
  });

  it('helpPressEvent reports help only at a press that makes an offer', () => {
    expect(helpPressEvent({ offered: false, sending: false, signedIn: true })).toBe('help');
    expect(helpPressEvent({ offered: true, sending: false, signedIn: true })).toBeNull();
    expect(helpPressEvent({ offered: false, sending: true, signedIn: true })).toBeNull();
    expect(helpPressEvent({ offered: false, sending: false, signedIn: false })).toBeNull();
  });
});

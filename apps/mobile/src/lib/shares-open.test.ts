import { afterEach, describe, expect, it } from 'vitest';

import { setSharesOpen, sharesOpen, showSharesOpen } from './shares-open';

afterEach(() => {
  setSharesOpen(false);
  showSharesOpen(null);
});

describe('whether sharing is open', () => {
  it('is closed until the account says otherwise', () => {
    expect(sharesOpen()).toBe(false);
    setSharesOpen(true);
    expect(sharesOpen()).toBe(true);
    setSharesOpen(false);
    expect(sharesOpen()).toBe(false);
  });

  it('a development screen draws it either way, whatever the account says', () => {
    showSharesOpen(true);
    setSharesOpen(false);
    expect(sharesOpen()).toBe(true);
    showSharesOpen(false);
    setSharesOpen(true);
    expect(sharesOpen()).toBe(false);
    showSharesOpen(null);
    expect(sharesOpen()).toBe(true);
  });
});

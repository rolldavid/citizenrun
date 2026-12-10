import { afterEach, describe, expect, it } from 'vitest';

import { hasContinued, markContinued, resetSuspensionVisit } from './suspension-visit';

const AMES = '0b6f3a52-8c1d-4e7a-9f20-3d5c6b7a8e91';
const BELL = '5e2d9c41-7b3a-4f60-8e1d-2c4b6a8f0d13';

afterEach(() => {
  resetSuspensionVisit();
});

describe('the suspension visit', () => {
  it('continuing hides the screen for that account only', () => {
    expect(hasContinued(AMES)).toBe(false);
    markContinued(AMES);
    expect(hasContinued(AMES)).toBe(true);
    expect(hasContinued(BELL)).toBe(false);
    // Another account signing in on the same visit sees the screen again.
    markContinued(BELL);
    expect(hasContinued(BELL)).toBe(true);
    expect(hasContinued(AMES)).toBe(false);
  });

  it('reset shows it again', () => {
    markContinued(AMES);
    resetSuspensionVisit();
    expect(hasContinued(AMES)).toBe(false);
  });
});

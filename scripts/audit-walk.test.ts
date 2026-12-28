import { describe, expect, it } from 'vitest';

import { parseAriaLine } from '../apps/mobile/e2e/audit/aria-line.ts';
import { standsRound } from '../apps/mobile/e2e/audit/frame-place.ts';

// The fixture audit names each Tab stop from the first line of its accessibility snapshot.

describe('parseAriaLine', () => {
  it('reads a role and a name', () => {
    expect(parseAriaLine('- button "Run for this office"')).toEqual({
      role: 'button',
      name: 'Run for this office',
    });
  });

  it('reads the first line of a subtree', () => {
    expect(parseAriaLine('- link "Home":\n  - img')).toEqual({ role: 'link', name: 'Home' });
  });

  it('reads a control with a state', () => {
    expect(parseAriaLine('- checkbox "I filed for this office" [checked]')).toEqual({
      role: 'checkbox',
      name: 'I filed for this office',
    });
  });

  it('unescapes quotes', () => {
    expect(parseAriaLine('- button "Say \\"hi\\""')).toEqual({
      role: 'button',
      name: 'Say "hi"',
    });
  });

  it('reads a line whose key is quoted', () => {
    // YAML quotes a key that holds a colon and a space, and doubles an apostrophe inside it.
    expect(parseAriaLine("- 'link \"Deadline: Durham''s seat\" [active]':\n  - img")).toEqual({
      role: 'link',
      name: "Deadline: Durham's seat",
    });
  });

  it('returns an empty name for an unnamed control', () => {
    expect(parseAriaLine('- button')).toEqual({ role: 'button', name: '' });
  });

  it('returns generic for an empty snapshot', () => {
    expect(parseAriaLine('')).toEqual({ role: 'generic', name: '' });
  });
});

// The studio draws the frame of the chosen box apart from the box's control.

describe('standsRound', () => {
  const control = { x: 100, y: 200, width: 160, height: 60 };

  it('knows the frame round the control', () => {
    expect(standsRound(control, control)).toBe(true);
    expect(standsRound({ x: 100.4, y: 199.8, width: 160, height: 60 }, control)).toBe(true);
    // The control of a small box is a full target round it.
    const target = { x: 100, y: 200, width: 160, height: 44 };
    expect(standsRound({ x: 100, y: 210, width: 160, height: 24 }, target)).toBe(true);
  });

  it('refuses a frame round another box, and none', () => {
    expect(standsRound({ ...control, y: 320 }, control)).toBe(false);
    expect(standsRound({ ...control, x: 104 }, control)).toBe(false);
    // One middle, and another box: larger, or smaller by more than a target.
    expect(standsRound({ x: 80, y: 180, width: 200, height: 100 }, control)).toBe(false);
    expect(standsRound({ x: 150, y: 200, width: 60, height: 60 }, control)).toBe(false);
    expect(standsRound(null, control)).toBe(false);
    expect(standsRound(control, null)).toBe(false);
  });
});

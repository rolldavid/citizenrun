import { describe, expect, it } from 'vitest';

import { parseAriaLine } from '../apps/mobile/e2e/audit/aria-line.ts';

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

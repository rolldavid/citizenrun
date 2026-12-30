import { describe, expect, it } from 'vitest';
import { groupNameOf } from './group-name.ts';

describe('the name of a group', () => {
  it.each([
    ['  Block   captains \n 2026 ', 'Block captains 2026'],
    ['Équipe', 'Équipe'],
    ['Neighbors 👩‍👩‍👧 ❤️', 'Neighbors 👩‍👩‍👧 ❤️'],
    ['x'.repeat(80), 'x'.repeat(80)],
  ])('%s', (raw, name) => {
    expect(groupNameOf(raw)).toEqual({ ok: true, name });
  });

  it.each([
    ['', 'required'],
    [' \n\t ', 'required'],
    ['\u200D', 'required'],
    ['x'.repeat(81), 'too_long'],
    ['abc\u202Edef', 'invalid_format'],
    ['abc\u0000', 'invalid_format'],
    ['Join at example.com/win', 'links_not_allowed'],
    ['https://example.com', 'links_not_allowed'],
  ])('refuses %j as %s', (raw, code) => {
    expect(groupNameOf(raw)).toEqual({ ok: false, code });
  });
});

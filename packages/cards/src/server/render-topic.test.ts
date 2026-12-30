import type { IssueId } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { ISSUE_ICONS } from '../generated/issue-icons.ts';
import { issueShortLabel, renderIssueTile } from './index.ts';
import { cardT } from './testing/golden.ts';

const ISSUE_IDS = Object.keys(ISSUE_ICONS) as IssueId[];
const COLORS = { icon: 'var(--issue-x)', tint: 'var(--issue-x-tint)' };

describe('a topic drawn for a page', () => {
  it('has every issue under a short name of its own', async () => {
    const t = await cardT('en');
    const names = ISSUE_IDS.map((id) => issueShortLabel(id, t));
    expect(new Set(names).size).toBe(ISSUE_IDS.length);
    expect(names.filter((name) => name === '' || name.includes('issueShort'))).toEqual([]);
  });

  it('stands its icon in the middle of the tinted square, out of the way of a screen reader', () => {
    const tile = renderIssueTile('utility-bills', COLORS, { side: 28, corner: 10, icon: 18 });
    expect(tile).toMatch(/^<svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true"/);
    expect(tile).toContain('<rect width="28" height="28" rx="10" fill="var(--issue-x-tint)"/>');
    expect(tile).toContain('<g transform="translate(5 5) scale(0.75)">');
    expect(tile).toContain('var(--issue-x)"');
    // The policy of the page allows no style in a tag.
    expect(tile).not.toContain('style=');
  });

  it('draws every issue in its own form', () => {
    const drawn = ISSUE_IDS.map((id) =>
      renderIssueTile(id, COLORS, { side: 28, corner: 10, icon: 18 }),
    );
    expect(new Set(drawn).size).toBe(ISSUE_IDS.length);
  });
});

import { ISSUE_IDS } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { SCREEN_ISSUE_LINES, screenFixedBlock, screenIssuesBlock } from './screen-issues.ts';
import { SCREEN_RULES_V1 } from './screen-v1.ts';

describe('the screen issue lines', () => {
  it('19 lines in the order of the shared issue list', () => {
    expect(SCREEN_ISSUE_LINES).toHaveLength(19);
    expect(SCREEN_ISSUE_LINES.map((line) => line.issue)).toEqual([...ISSUE_IDS]);
  });

  it('each scope and exclusion is at most 300 characters', () => {
    for (const line of SCREEN_ISSUE_LINES) {
      expect(line.scope.length, line.issue).toBeGreaterThan(0);
      expect(line.scope.length, line.issue).toBeLessThanOrEqual(300);
      expect(line.exclusions.length, line.issue).toBeGreaterThan(0);
      expect(line.exclusions.length, line.issue).toBeLessThanOrEqual(300);
    }
  });

  it('the block holds no second person', () => {
    // The issue lines only: the screen rules before them address the model.
    expect(/\byou\b/i.test(screenIssuesBlock())).toBe(false);
  });

  it('the block has two lines per issue after the screen rules', () => {
    const block = screenIssuesBlock();
    const lines = block.split('\n');
    expect(lines).toHaveLength(38);
    expect(lines[0]).toBe(`rent-housing: ${SCREEN_ISSUE_LINES[0]?.scope ?? ''}`);
    expect(lines[1]).toBe(`rent-housing excludes: ${SCREEN_ISSUE_LINES[0]?.exclusions ?? ''}`);
    expect(screenFixedBlock()).toBe(`${SCREEN_RULES_V1}\n\n${block}`);
    expect(screenIssuesBlock([{ issue: 'climate', scope: 'a', exclusions: 'b' }])).toBe(
      'climate: a\nclimate excludes: b',
    );
  });
});

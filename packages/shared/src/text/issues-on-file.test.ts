import { describe, expect, it } from 'vitest';
import { issuesOnFile } from './issues-on-file.ts';

describe('issuesOnFile', () => {
  it('is true of an office with an issue it decides, and false of one with none', () => {
    expect(issuesOnFile({ issues: [{ issueId: 'housing', relevance: 1 }] })).toBe(true);
    expect(issuesOnFile({ issues: [] })).toBe(false);
  });
});

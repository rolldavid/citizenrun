import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { useIssueSelection } from './use-issue-selection';
import type { IssueSource } from './use-issue-selection';

const IDS = ['a', 'b', 'c', 'd', 'e'];
const ISSUES = IDS.map((id, sort) => ({ id, name: id, icon: id, sort }));
const saved = (starred: readonly string[]): IssueSource => ({
  issues: ISSUES,
  initial: IDS.map((issueId) => ({ issueId, starred: starred.includes(issueId) })),
});

function open(source: IssueSource) {
  return renderHook(({ now }) => useIssueSelection(now, true), { initialProps: { now: source } });
}

describe('useIssueSelection', () => {
  it('says that the stars are too many when another device set some, and lets the first one set here go', () => {
    const hook = open(saved(['a']));
    act(() => {
      hook.result.current.onToggleStar('d');
    });
    act(() => {
      hook.result.current.onToggleStar('e');
    });
    expect(hook.result.current.selection.starred).toEqual(['a', 'd', 'e']);
    hook.rerender({ now: saved(['a', 'b']) });
    expect(hook.result.current.selection.starred).toEqual(['a', 'b', 'e']);
    expect(hook.result.current.limitHit).toBe('starred');
    hook.rerender({ now: saved(['a', 'b', 'c']) });
    expect(hook.result.current.selection.starred).toEqual(['a', 'b', 'c']);
  });

  it('keeps what was starred here while there is room for it', () => {
    const hook = open(saved(['a']));
    act(() => {
      hook.result.current.onToggleStar('d');
    });
    hook.rerender({ now: saved(['a', 'b']) });
    expect(hook.result.current.selection.starred).toEqual(['a', 'b', 'd']);
    expect(hook.result.current.limitHit).toBeNull();
  });
});

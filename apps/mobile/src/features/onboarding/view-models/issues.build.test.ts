import { describe, expect, it } from 'vitest';

import { fixtureMe } from '@/lib/view-models/__fixtures__/common';

import { FIXTURE_ISSUES } from './__fixtures__/issues';
import { buildIssuesStep, issueChanges, issuesBody } from './issues.build';

function pick(issueId: string, starred = false): { issueId: string; starred: boolean } {
  return { issueId, starred };
}

describe('buildIssuesStep', () => {
  it('keeps the grid in sort order', () => {
    const shuffled = [...FIXTURE_ISSUES].reverse();
    const step = buildIssuesStep({ issues: shuffled, me: fixtureMe(), place: 'signUp' });
    expect(step.issues.map((issue) => issue.sort)).toEqual(
      Array.from({ length: 19 }, (_, index) => index + 1),
    );
    expect(step.limits).toEqual({ min: 3, max: 10, maxStarred: 3 });
  });

  it('asks for three to ten at sign-up and takes any number in Settings', () => {
    const limitsAt = (place: 'signUp' | 'settings') =>
      buildIssuesStep({ issues: FIXTURE_ISSUES, me: fixtureMe(), place }).limits;
    expect(limitsAt('signUp')).toEqual({ min: 3, max: 10, maxStarred: 3 });
    expect(limitsAt('settings')).toEqual({ min: 0, max: FIXTURE_ISSUES.length, maxStarred: 3 });
  });

  it('starts from the saved picks', () => {
    const saved = [pick('schools', true), pick('climate'), pick('transit')];
    const initialOf = (me: ReturnType<typeof fixtureMe>) =>
      buildIssuesStep({ issues: FIXTURE_ISSUES, me, place: 'signUp' }).initial;
    expect(initialOf(fixtureMe())).toEqual([]);
    expect(initialOf(fixtureMe({ issues: saved }))).toEqual(saved);
  });
});

describe('issueChanges', () => {
  it('names a new like, a lost one and a star that changed, and nothing else', () => {
    const saved = [pick('schools', true), pick('climate'), pick('transit')];
    expect(issueChanges(saved, saved, FIXTURE_ISSUES)).toEqual([]);
    expect(
      issueChanges(
        [pick('schools'), pick('climate'), pick('rent-housing', true)],
        saved,
        FIXTURE_ISSUES,
      ),
    ).toEqual([
      { issueId: 'rent-housing', liked: true, starred: true },
      { issueId: 'schools', liked: true, starred: false },
      { issueId: 'transit', liked: false },
    ]);
  });

  it('leaves a saved issue alone that this build does not list', () => {
    expect(issueChanges([], [pick('of-a-later-app')], FIXTURE_ISSUES)).toEqual([]);
  });
});

describe('issuesBody', () => {
  it('sends the picks in sort order', () => {
    expect(
      issuesBody([pick('schools', true), pick('rent-housing'), pick('climate')], FIXTURE_ISSUES),
    ).toEqual([pick('rent-housing'), pick('climate'), pick('schools', true)]);
  });

  it('refuses two and eleven picks and four stars', () => {
    expect(issuesBody([pick('schools'), pick('climate')], FIXTURE_ISSUES)).toBeNull();
    expect(
      issuesBody(
        FIXTURE_ISSUES.slice(0, 11).map((issue) => pick(issue.id)),
        FIXTURE_ISSUES,
      ),
    ).toBeNull();
    expect(
      issuesBody(
        FIXTURE_ISSUES.slice(0, 5).map((issue, index) => pick(issue.id, index < 4)),
        FIXTURE_ISSUES,
      ),
    ).toBeNull();
  });

  it('accepts three and ten picks with three stars', () => {
    const three = FIXTURE_ISSUES.slice(0, 3).map((issue) => pick(issue.id, true));
    expect(issuesBody(three, FIXTURE_ISSUES)).toEqual(three);
    const ten = FIXTURE_ISSUES.slice(0, 10).map((issue, index) => pick(issue.id, index < 3));
    expect(issuesBody([...ten].reverse(), FIXTURE_ISSUES)).toEqual(ten);
  });

  it('keeps one of a repeated issue', () => {
    expect(
      issuesBody(
        [pick('climate', true), pick('schools'), pick('climate'), pick('transit')],
        FIXTURE_ISSUES,
      ),
    ).toEqual([pick('climate', true), pick('schools'), pick('transit')]);
    expect(
      issuesBody([pick('climate'), pick('climate'), pick('schools')], FIXTURE_ISSUES),
    ).toBeNull();
  });

  it('the fixture issues are the nineteen of the issue list', () => {
    expect(new Set(FIXTURE_ISSUES.map((issue) => issue.id)).size).toBe(19);
    expect(FIXTURE_ISSUES.map((issue) => issue.sort)).toEqual(
      Array.from({ length: 19 }, (_, index) => index + 1),
    );
    expect(FIXTURE_ISSUES[0]?.id).toBe('rent-housing');
    expect(FIXTURE_ISSUES[18]?.id).toBe('foreign-wars');
    for (const issue of FIXTURE_ISSUES) {
      expect(issue.icon).toBe(issue.id);
    }
  });
});

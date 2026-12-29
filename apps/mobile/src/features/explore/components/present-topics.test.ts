import { createI18n, ISSUE_IDS } from '@citizenrun/shared';
import type { Issue, TFunction } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { exploreGrid } from '../view-models/explore.fixtures';

import { presentTopics } from './present-topics';

const t = createI18n().getFixedT('en') as unknown as TFunction;
const { issues, viewerIssueIds } = exploreGrid.data;
const catalog = [...issues].sort((a, b) => a.sort - b.sort).map((each) => each.id);

function idsFor(liked: readonly string[], from: readonly Issue[] = issues): string[] {
  return presentTopics(from, liked, t).map((topic) => topic.id);
}

describe('presentTopics', () => {
  it('begins with all issues, then the liked ones, then the rest, each in the catalog order', () => {
    const liked = catalog.filter((id) => viewerIssueIds.includes(id));
    const rest = catalog.filter((id) => !viewerIssueIds.includes(id));
    expect(liked).toHaveLength(3);
    expect(idsFor(viewerIssueIds)).toEqual(['all', ...liked, ...rest]);
    // Whatever order the two lists arrive in.
    expect(idsFor([...viewerIssueIds].reverse(), [...issues].reverse())).toEqual(
      idsFor(viewerIssueIds),
    );
  });

  it('holds every issue once, with no like, one, more than ten and all of them', () => {
    expect(issues).toHaveLength(ISSUE_IDS.length);
    for (const count of [0, 1, 11, catalog.length]) {
      const liked = catalog.slice(-count || catalog.length);
      const ids = idsFor(count === 0 ? [] : liked);
      expect(ids).toHaveLength(catalog.length + 1);
      expect(new Set(ids).size).toBe(ids.length);
      const topics = presentTopics(issues, count === 0 ? [] : liked, t);
      expect(topics.filter((topic) => topic.heart?.liked === true)).toHaveLength(count);
    }
  });

  it('takes an issue this build has no short name for, and a like of one it does not list', () => {
    const added: Issue = { ...(issues[0] as Issue), id: 'new-topic', name: 'New topic', sort: 999 };
    const topics = presentTopics([...issues, added], ['new-topic', 'gone-topic'], t);
    expect(topics).toHaveLength(issues.length + 2);
    expect(topics[1]).toMatchObject({ id: 'new-topic', name: 'New topic', heart: { liked: true } });
    expect(topics.map((topic) => topic.id)).not.toContain('gone-topic');
  });

  it('names the two controls of a topic apart, and gives all issues no heart', () => {
    const [all, ...topics] = presentTopics(issues, ['schools'], t);
    expect(all).toMatchObject({ name: 'All issues', filterLabel: 'All issues', heart: null });
    const schools = topics.find((topic) => topic.id === 'schools');
    expect(schools).toMatchObject({
      filterLabel: 'Filter by Schools',
      heart: { liked: true, label: 'Unlike Schools' },
    });
    const transit = topics.find((topic) => topic.id === 'transit');
    expect(transit?.heart).toEqual({ liked: false, label: 'Like Transit' });
  });
});

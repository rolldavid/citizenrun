import type { FollowListItem, OfficeSummary } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { noop } from '@/lib/view-models/__fixtures__/common';
import { fixtureUser } from '@/lib/view-models/__fixtures__/social';
import type { OfficeEntry } from '@/lib/view-models/common.types';

import { buildFollowerEntries, buildFollowingEntries, isCapped } from './follow-list.build';
import { fixturePersonSummary } from './__fixtures__/profile-parts';

const VIEWER_ID = '01890000-0000-7000-8000-000000000001';
const AMES = fixtureUser();
const CRUZ = fixtureUser({
  id: '01890000-0000-7000-8000-000000000705',
  handle: 'test_cruz',
  name: 'Cruz Fixture',
  claimedPerson: { id: '01890000-0000-7000-8000-000000000703', slug: 'cruz-fixture' },
});
const OFFICE = fixtureOfficeSummary({ slug: 'zz-fixture-county-county-treasurer' });

function officeEntry(office: OfficeSummary): OfficeEntry {
  return {
    office,
    href: `/office/${office.slug}`,
    actions: {
      runState: 'idle',
      runUnavailable: null,
      following: true,
      bookmarked: false,
      onRun: noop,
      onToggleFollow: noop,
      onToggleBookmark: noop,
    },
    itemKey: `office:${office.id}`,
  };
}

const FOLLOWED_AT = '2027-01-10T12:00:00.000Z';

describe('the follow list builders', () => {
  it('a claimed follower links to the person', () => {
    const entries = buildFollowerEntries([AMES, CRUZ], {
      viewerId: VIEWER_ID,
      onToggleFollow: noop,
    });
    expect(entries.map((each) => each.kind)).toEqual(['user', 'user']);
    const hrefs = entries.map((each) => (each.kind === 'user' ? each.entry.href : null));
    expect(hrefs).toEqual(['/u/test_ames', '/c/cruz-fixture']);

    const following = buildFollowingEntries(
      [{ targetType: 'user', followedAt: FOLLOWED_AT, user: CRUZ }],
      { viewerId: VIEWER_ID, onToggleFollow: noop, officeEntry },
    );
    expect(following).toEqual([
      { kind: 'user', entry: expect.objectContaining({ user: CRUZ, href: '/c/cruz-fixture' }) },
    ]);
  });

  it('a roster-only person has no link', () => {
    const listed = fixturePersonSummary({ slug: 'lane-fixture' });
    const rosterOnly = fixturePersonSummary({
      id: '01890000-0000-7000-8000-000000009099',
      slug: 'roster-fixture',
      rosterOnly: true,
    });
    const items: FollowListItem[] = [
      { targetType: 'person', followedAt: FOLLOWED_AT, person: listed },
      { targetType: 'person', followedAt: FOLLOWED_AT, person: rosterOnly },
    ];
    const entries = buildFollowingEntries(items, {
      viewerId: VIEWER_ID,
      onToggleFollow: noop,
      officeEntry,
    });
    expect(entries).toEqual([
      { kind: 'person', entry: { person: listed, href: '/c/lane-fixture', onToggleFollow: null } },
      { kind: 'person', entry: { person: rosterOnly, href: null, onToggleFollow: null } },
    ]);
  });

  it('offices become office entries', () => {
    const items: FollowListItem[] = [
      { targetType: 'office', followedAt: FOLLOWED_AT, office: OFFICE },
      { targetType: 'user', followedAt: FOLLOWED_AT, user: AMES },
    ];
    const entries = buildFollowingEntries(items, {
      viewerId: VIEWER_ID,
      onToggleFollow: noop,
      officeEntry,
    });
    expect(entries.map((each) => each.kind)).toEqual(['office', 'user']);
    expect(entries[0]).toEqual({ kind: 'office', entry: officeEntry(OFFICE) });
  });

  it("the viewer's own row has no follow control", () => {
    const toggle = vi.fn();
    const own = fixtureUser({ id: VIEWER_ID, handle: 'test_fixture' });
    const [ownRow, otherRow] = buildFollowerEntries([own, AMES], {
      viewerId: VIEWER_ID,
      onToggleFollow: toggle,
    });
    expect(ownRow?.kind === 'user' ? ownRow.entry.onToggleFollow : 'missing').toBeNull();
    const follow = otherRow?.kind === 'user' ? otherRow.entry.onToggleFollow : null;
    expect(follow).not.toBeNull();
    follow?.();
    expect(toggle.mock.calls).toEqual([[AMES]]);

    // A visitor follows no one from a list.
    const [visitorRow] = buildFollowerEntries([AMES], { viewerId: null, onToggleFollow: toggle });
    expect(visitorRow?.kind === 'user' ? visitorRow.entry.onToggleFollow : 'missing').toBeNull();
  });

  it('capped only for others at 1,000', () => {
    expect(isCapped({ isSelf: false, loaded: 1000, nextCursor: null })).toBe(true);
    expect(isCapped({ isSelf: false, loaded: 999, nextCursor: null })).toBe(false);
    expect(isCapped({ isSelf: true, loaded: 1000, nextCursor: null })).toBe(false);
    expect(isCapped({ isSelf: false, loaded: 1000, nextCursor: 'next' })).toBe(false);
  });
});

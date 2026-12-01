import type { OfficeListPage, OfficeSummary } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';

import { buildHomeOffices, homeScopeOf, officeEntryOf, pagedStatusOf } from './home.build';

const SET_LOCATION = {
  isSet: true,
  precision: 'exact',
  districtCount: 4,
  bbox: null,
  placeName: 'Fixture City',
  officeCount: 3,
  needsConfirmation: false,
} as const;

function office(n: number, viewer: Partial<OfficeSummary['viewer']> = {}): OfficeSummary {
  const base = fixtureOfficeSummary();
  return {
    ...base,
    id: `01890000-0000-7000-8000-${String(400 + n).padStart(12, '0')}`,
    slug: `zz-fixture-office-${String(n)}`,
    viewer: { ...base.viewer, ...viewer },
  };
}

function page(items: OfficeSummary[], nextCursor: string | null = null): OfficeListPage {
  return { items, nextCursor, total: null };
}

function toggles() {
  return { setFollowing: vi.fn(), setBookmarked: vi.fn() };
}

function build(pages: OfficeListPage[], me = fixtureMe({ location: SET_LOCATION })) {
  const t = toggles();
  const data = buildHomeOffices({
    me,
    pages,
    status: 'end',
    toggles: t,
    run: vi.fn(),
    onEndReached: () => undefined,
    onRetryMore: () => undefined,
    onRefresh: () => undefined,
  });
  return { data, toggles: t };
}

describe('the Home builder', () => {
  it("chooses the scope from the viewer's location", () => {
    expect(homeScopeOf(fixtureMe({ location: SET_LOCATION }))).toBe('mine');
    expect(homeScopeOf(fixtureMe())).toBe('nation');
    expect(build([page([])]).data.scope).toBe('mine');
    expect(build([page([])], fixtureMe()).data.scope).toBe('nation');
  });

  it('maps the list status', () => {
    const none = {
      hasPages: true,
      isFetchingNextPage: false,
      nextPageFailed: false,
      hasNextPage: false,
    };
    expect(pagedStatusOf({ ...none, hasPages: false, isFetchingNextPage: true })).toBe('loading');
    expect(pagedStatusOf({ ...none, isFetchingNextPage: true, nextPageFailed: true })).toBe(
      'loadingMore',
    );
    expect(pagedStatusOf({ ...none, nextPageFailed: true, hasNextPage: true })).toBe('moreFailed');
    expect(pagedStatusOf({ ...none, hasNextPage: true })).toBe('ready');
    expect(pagedStatusOf(none)).toBe('end');
  });

  it('builds an office entry', () => {
    const followed = office(1, { following: true, bookmarked: true });
    const entry = officeEntryOf(followed, toggles(), vi.fn());
    expect(entry.office).toBe(followed);
    expect(entry.href).toBe('/office/zz-fixture-office-1');
    expect(entry.itemKey).toBe(`office:${followed.id}`);
    expect(entry.actions).toMatchObject({
      runState: 'idle',
      runUnavailable: null,
      following: true,
      bookmarked: true,
    });
  });

  it('Home offices can be run', () => {
    const open = office(2);
    const run = vi.fn();
    const t = toggles();
    const entry = officeEntryOf(open, t, run);
    expect(entry.actions.runState).toBe('idle');
    entry.actions.onRun();
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith(open, { openPlan: true });
    expect(t.setFollowing).not.toHaveBeenCalled();
    // A closed office says why it cannot be run.
    const closed = officeEntryOf({ ...open, filingStatus: 'closed' }, t, run);
    expect(closed.actions).toMatchObject({ runState: 'unavailable', runUnavailable: 'closed' });
  });

  it('keeps the first of a repeated office', () => {
    const first = office(1);
    const repeated = { ...office(1), title: 'Fixture repeat' };
    const { data } = build([page([first, office(2)], 'next'), page([repeated, office(3)])]);
    expect(data.offices.items.map((item) => item.office.id)).toEqual([
      office(1).id,
      office(2).id,
      office(3).id,
    ]);
    expect(data.offices.items[0]?.office).toBe(first);
  });

  it("passes the viewer's issues", () => {
    const me = fixtureMe({
      location: SET_LOCATION,
      issues: [
        { issueId: 'schools', starred: false },
        { issueId: 'property-taxes', starred: true },
        { issueId: 'transit', starred: false },
      ],
    });
    const { data } = build([page([])], me);
    expect(data.viewerIssueIds).toEqual(['schools', 'property-taxes', 'transit']);
    expect(data.setLocationHref).toBe('/settings/location');
    expect(data.kind).toBe('offices');
  });

  it('wires the toggles to the office', () => {
    const second = office(2);
    const bookmarked = office(3, { bookmarked: true });
    const { data, toggles: t } = build([page([office(1), second, bookmarked])]);

    data.offices.items[1]?.actions.onToggleFollow();
    expect(t.setFollowing).toHaveBeenCalledTimes(1);
    expect(t.setFollowing).toHaveBeenCalledWith(second.id, true);

    data.offices.items[2]?.actions.onToggleBookmark();
    expect(t.setBookmarked).toHaveBeenCalledTimes(1);
    expect(t.setBookmarked).toHaveBeenCalledWith(bookmarked.id, false);
    expect(t.setFollowing).toHaveBeenCalledTimes(1);
  });
});

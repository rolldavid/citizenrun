import { describe, expect, it } from 'vitest';

import {
  fixtureDeclarationDetail,
  fixtureOfficeSummary,
} from '@/lib/view-models/__fixtures__/civic';
import { noop } from '@/lib/view-models/__fixtures__/common';
import type { OfficeActions } from '@/lib/view-models/common.types';

import {
  OWN_PROFILE_TABS,
  bookmarkEntry,
  defaultTab,
  pagedStatus,
  runningEntry,
} from './own-profile.build';
import type { PagedQueryFacts } from './own-profile.build';

const OFFICE = fixtureOfficeSummary({ slug: 'fixture-county-treasurer' });

const ACTIONS: OfficeActions = {
  runState: 'idle',
  runUnavailable: null,
  following: false,
  bookmarked: true,
  onRun: noop,
  onToggleFollow: noop,
  onToggleBookmark: noop,
};

const LOADED: PagedQueryFacts = {
  hasData: true,
  isError: false,
  isFetchingNextPage: false,
  isFetchNextPageError: false,
  hasNextPage: true,
};

describe('the own profile builder', () => {
  it('opens Running for a runner and Posts otherwise', () => {
    expect(OWN_PROFILE_TABS).toEqual(['posts', 'running', 'bookmarks']);
    expect(defaultTab(['running', 'bookmarks'], true)).toBe('running');
    expect(defaultTab(['running', 'bookmarks'], false)).toBe('running');
    expect(defaultTab(['posts', 'running', 'bookmarks'], false)).toBe('posts');
    expect(defaultTab(['posts', 'running', 'bookmarks'], true)).toBe('running');
  });

  it('a running entry opens its run plan', () => {
    const declaration = fixtureDeclarationDetail(OFFICE).declaration;
    const entry = runningEntry(declaration);
    expect(entry.href).toBe('/office/fixture-county-treasurer/run');
    expect(entry.declaration).toBe(declaration);
  });

  it('a bookmark entry opens its office', () => {
    const entry = bookmarkEntry(OFFICE, ACTIONS);
    expect(entry).toEqual({
      office: OFFICE,
      href: '/office/fixture-county-treasurer',
      actions: ACTIONS,
      itemKey: `office:${OFFICE.id}`,
    });
  });

  it('keeps a retired office and a placeholder', () => {
    const retired = fixtureOfficeSummary({ retiredAt: '2027-01-01T00:00:00.000Z' });
    const placeholder = fixtureOfficeSummary({ placeholder: true });
    expect(bookmarkEntry(retired, ACTIONS).office).toBe(retired);
    expect(bookmarkEntry(placeholder, ACTIONS).office).toBe(placeholder);
  });

  it('paging status', () => {
    expect(pagedStatus({ ...LOADED, hasData: false })).toBe('loading');
    expect(pagedStatus({ ...LOADED, hasData: false, isError: true })).toBe('moreFailed');
    expect(pagedStatus({ ...LOADED, isFetchingNextPage: true })).toBe('loadingMore');
    expect(pagedStatus({ ...LOADED, isFetchNextPageError: true, isError: true })).toBe(
      'moreFailed',
    );
    expect(pagedStatus({ ...LOADED, hasNextPage: false })).toBe('end');
    expect(pagedStatus(LOADED)).toBe('ready');
  });
});

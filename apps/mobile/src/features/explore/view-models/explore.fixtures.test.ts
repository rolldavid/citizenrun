import { describe, expect, it } from 'vitest';

import * as fixtures from './explore.fixtures';
import type { ExploreViewModel } from './explore.types';
import { FIXTURE_BROKEN_MAP_VERSION, FIXTURE_LIVE_MAP_VERSION } from './live-map-sentinels';

// Every constant is a view-model: the module as a whole must type as a record of them.
const ALL: Readonly<Record<string, ExploreViewModel>> = fixtures;

/** A web address on any host but example.test. */
const REAL_URL = /https?:\/\/(?!.*example\.test)/;

/** Every string a value holds, however deep. */
function stringsOf(value: unknown, seen = new Set<object>()): string[] {
  if (typeof value === 'string') return [value];
  if (typeof value !== 'object' || value === null || seen.has(value)) return [];
  seen.add(value);
  return Object.values(value).flatMap((child) => stringsOf(child, seen));
}

function readyData(vm: ExploreViewModel): Extract<ExploreViewModel, { status: 'ready' }>['data'] {
  if (vm.status !== 'ready') throw new Error('not a ready fixture');
  return vm.data;
}

describe('the Explore fixtures', () => {
  it('exports exactly one constant per state of the screen', () => {
    expect(Object.keys(ALL).sort()).toEqual(
      [
        'exploreLoading',
        'exploreGrid',
        'exploreGridPosts',
        'exploreGridFiltered',
        'exploreNoResults',
        'exploreLocationOff',
        'exploreMapLoading',
        'exploreMap',
        'exploreMapSelected',
        'exploreMapOpenedOnOffice',
        'exploreMapClearedFromOffice',
        'exploreMapSheetLoading',
        'exploreMapSheetEmpty',
        'exploreMapSheetTooLarge',
        'exploreMapOffline',
        'exploreMapZoomIn',
        'exploreMapUnsupported',
        'exploreMapError',
        'exploreNearMeDenied',
        'exploreNearMeBlocked',
        'exploreNearMeServicesOff',
        'exploreNearMeFailed',
        'exploreNearMeOutside',
        'exploreNearMeNotCovered',
        'exploreSearch',
        'exploreSearchAccounts',
        'exploreSearchEmpty',
        'exploreSearchLoading',
        'exploreFiltersOpen',
        'exploreAllUnknown',
        'exploreError',
        'exploreOffline',
        'exploreStale',
      ].sort(),
    );
  });

  it('asks for no focus of the search field in any ready fixture', () => {
    const ready = Object.values(ALL).filter((vm) => vm.status === 'ready');
    expect(ready.length).toBeGreaterThan(20);
    for (const vm of ready) {
      expect(readyData(vm).search.focusSeq).toBe(0);
    }
  });

  it('names no web address but example.test ones', () => {
    for (const [name, vm] of Object.entries(ALL)) {
      const found = stringsOf(vm).filter((text) => REAL_URL.test(text));
      expect({ name, found }).toEqual({ name, found: [] });
    }
  });

  it('draws the map from a sentinel tile version, never a real one', () => {
    const versions = new Set(
      Object.values(ALL).flatMap((vm) =>
        vm.status === 'ready' && vm.data.map.props !== null
          ? [vm.data.map.props.meta.tileVersion]
          : [],
      ),
    );
    expect([...versions].sort()).toEqual([FIXTURE_BROKEN_MAP_VERSION, FIXTURE_LIVE_MAP_VERSION]);
    expect(readyData(fixtures.exploreMapError).map.props?.meta.tileVersion).toBe(
      FIXTURE_BROKEN_MAP_VERSION,
    );
  });

  it('gives each state the values its row names', () => {
    const grid = readyData(fixtures.exploreGrid).grid.items;
    expect(grid).toHaveLength(11);
    expect(grid.map((cell) => cell.kind)).toEqual([
      'office',
      'office',
      'office',
      'office',
      'office',
      'post',
      'office',
      'office',
      'office',
      'post',
      'post',
    ]);
    // One of the three posts is a clip, drawn by its poster.
    const posts = grid.flatMap((cell) => (cell.kind === 'post' ? [cell] : []));
    expect(posts.map((cell) => cell.post.media[0]?.kind)).toEqual(['image', 'video', 'image']);
    expect(posts.every((cell) => cell.href === `/p/${cell.post.id}`)).toBe(true);
    const gridPosts = readyData(fixtures.exploreGridPosts).grid.items;
    expect(gridPosts.filter((cell) => cell.kind === 'office')).toHaveLength(6);
    expect(gridPosts.filter((cell) => cell.kind === 'post')).toHaveLength(6);
    const accounts = readyData(fixtures.exploreSearchAccounts).search;
    expect(accounts.offices).toHaveLength(2);
    expect(accounts.users.map((entry) => [entry.href, entry.onToggleFollow === null])).toEqual([
      ['/u/test_bell', false],
      ['/c/cruz-fixture', false],
      ['/u/test_fixture', true],
    ]);
    expect(accounts.users[0]?.user.viewer.following).toBe(true);
    expect(readyData(fixtures.exploreGrid).issues).toHaveLength(19);
    expect(readyData(fixtures.exploreGrid).viewerIssueIds).toHaveLength(3);
    expect(readyData(fixtures.exploreGridFiltered).grid.items).toHaveLength(5);
    expect(readyData(fixtures.exploreGridFiltered).activeFilterCount).toBe(2);
    expect(readyData(fixtures.exploreNoResults).activeFilterCount).toBe(3);
    expect(readyData(fixtures.exploreLocationOff).hasLocation).toBe(false);
    const selected = readyData(fixtures.exploreMapSelected).map;
    expect(selected.sheet?.offices.items).toHaveLength(6);
    expect(selected.sheet?.place).toEqual({
      name: 'Fixture County',
      officeCount: 6,
      position: 1,
      of: 6,
    });
    expect(selected.props?.selection).toMatchObject({ kind: 'district', name: 'Fixture County' });
    expect(readyData(fixtures.exploreMapSheetTooLarge).map.sheet?.errorCode).toBe('area_too_large');
    expect(readyData(fixtures.exploreMapZoomIn).map.props?.sessionViewport?.zoom).toBe(5);
    const unknownIds = readyData(fixtures.exploreAllUnknown).grid.items.map((cell) =>
      cell.kind === 'office' ? cell.office.office.id : cell.post.id,
    );
    expect(new Set(unknownIds).size).toBe(4);
    expect(fixtures.exploreStale).toEqual({ ...fixtures.exploreGrid, stale: true });
  });
});

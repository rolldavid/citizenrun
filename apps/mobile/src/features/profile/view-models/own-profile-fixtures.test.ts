import { localDateTimeIn } from '@citizenrun/shared';
import { describe, expect, expectTypeOf, it } from 'vitest';

import * as ownProfileFixtures from './own-profile.fixtures';
import type { OwnProfileViewModel } from './own-profile.types';

const DAY_MS = 86_400_000;

function dateFromToday(dayOffset: number): string {
  const [year, month, day] = localDateTimeIn('America/New_York', new Date())
    .date.split('-')
    .map(Number);
  const midnight = Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1);
  return new Date(midnight + dayOffset * DAY_MS).toISOString().slice(0, 10);
}

function dataOf(vm: OwnProfileViewModel) {
  if (vm.status !== 'ready') throw new Error(`expected ready, got ${vm.status}`);
  return vm.data;
}

const READY = [
  ownProfileFixtures.ownProfileStale,
  ownProfileFixtures.ownProfileRunning,
  ownProfileFixtures.ownProfileRunningEmpty,
  ownProfileFixtures.ownProfileBookmarksRows,
  ownProfileFixtures.ownProfileBookmarksGrid,
  ownProfileFixtures.ownProfileBookmarksEmpty,
  ownProfileFixtures.ownProfileNoPhotoNoName,
  ownProfileFixtures.ownProfileAvatarPending,
  ownProfileFixtures.ownProfileLongText,
];

describe('the own profile fixtures', () => {
  it('exports exactly the named fixtures', () => {
    expect(Object.keys(ownProfileFixtures).sort()).toEqual(
      [
        'ownProfileLoading',
        'ownProfileError',
        'ownProfileOffline',
        'ownProfileStale',
        'ownProfileRunning',
        'ownProfileRunningEmpty',
        'ownProfileBookmarksRows',
        'ownProfileBookmarksGrid',
        'ownProfileBookmarksEmpty',
        'ownProfileNoPhotoNoName',
        'ownProfileAvatarPending',
        'ownProfileLongText',
      ].sort(),
    );
  });

  it('every fixture is an OwnProfileViewModel', () => {
    expectTypeOf(ownProfileFixtures.ownProfileLoading).toExtend<OwnProfileViewModel>();
    expectTypeOf(ownProfileFixtures.ownProfileError).toExtend<OwnProfileViewModel>();
    expectTypeOf(ownProfileFixtures.ownProfileOffline).toExtend<OwnProfileViewModel>();
    for (const fixture of READY) {
      expectTypeOf(fixture).toExtend<OwnProfileViewModel>();
      expect(fixture.status).toBe('ready');
      const data = dataOf(fixture);
      expect(data.tabs).toEqual(['running', 'bookmarks']);
      expect(data.running.status).toBe('end');
      expect(data.bookmarks.status).toBe('end');
    }
    expect(ownProfileFixtures.ownProfileLoading.status).toBe('loading');
    expect(ownProfileFixtures.ownProfileError).toMatchObject({
      status: 'error',
      code: 'unavailable',
    });
    expect(ownProfileFixtures.ownProfileOffline.status).toBe('offline');
    expect(ownProfileFixtures.ownProfileStale.stale).toBe(true);
    expect(dataOf(ownProfileFixtures.ownProfileStale).running).toEqual(
      dataOf(ownProfileFixtures.ownProfileRunning).running,
    );
  });

  it('the running fixture covers the four lines', () => {
    const data = dataOf(ownProfileFixtures.ownProfileRunning);
    expect(data.tab).toBe('running');
    const lines = data.running.items.map(({ declaration }) => {
      if (declaration.candidacyId !== null) return 'filed';
      if (!declaration.isPublic) return 'private';
      return declaration.publicListed ? 'public' : 'publicUnlisted';
    });
    expect(lines).toEqual(['private', 'public', 'publicUnlisted', 'filed']);
    for (const entry of data.running.items) {
      expect(entry.declaration.endedAt).toBeNull();
      expect(entry.href).toBe(`/office/${entry.declaration.office.slug}/run`);
      expect(entry.declaration.office.title.startsWith('Fixture')).toBe(true);
      expect(entry.declaration.office.state).toBe('ZZ');
    }
    expect(data.bookmarks.items).toHaveLength(2);
  });

  it('the tabs and their counts are as named', () => {
    expect(dataOf(ownProfileFixtures.ownProfileRunningEmpty).running.items).toEqual([]);
    expect(dataOf(ownProfileFixtures.ownProfileBookmarksRows)).toMatchObject({ tab: 'bookmarks' });
    expect(dataOf(ownProfileFixtures.ownProfileBookmarksRows).bookmarks.items).toHaveLength(2);
    const grid = dataOf(ownProfileFixtures.ownProfileBookmarksGrid);
    expect(grid.tab).toBe('bookmarks');
    expect(grid.bookmarks.items).toHaveLength(7);
    const offices = grid.bookmarks.items.map((entry) => entry.office);
    expect(offices.filter((office) => office.retiredAt !== null)).toHaveLength(1);
    expect(offices.filter((office) => office.filingDeadline === null)).toHaveLength(1);
    expect(offices.some((office) => office.filingDeadline?.date === dateFromToday(3))).toBe(true);
    for (const entry of grid.bookmarks.items) {
      expect(entry.actions.bookmarked).toBe(true);
      expect(entry.itemKey).toBe(`office:${entry.office.id}`);
    }
    const retired = grid.bookmarks.items.find((entry) => entry.office.retiredAt !== null);
    expect(retired?.actions).toMatchObject({ runState: 'unavailable', runUnavailable: 'retired' });
    expect(dataOf(ownProfileFixtures.ownProfileBookmarksEmpty).bookmarks.items).toEqual([]);
  });

  it('the header fixtures', () => {
    expect(dataOf(ownProfileFixtures.ownProfileRunning).me).toMatchObject({
      handle: 'test_fixture',
      name: 'Fixture Person',
      bio: 'Night shift, day questions.',
      link: null,
    });
    expect(dataOf(ownProfileFixtures.ownProfileNoPhotoNoName).me).toMatchObject({
      name: null,
      avatar: null,
      bio: null,
    });
    const pending = dataOf(ownProfileFixtures.ownProfileAvatarPending).me;
    expect(pending.avatarPending).toBe(true);
    expect(pending.avatar).not.toBeNull();
    const long = dataOf(ownProfileFixtures.ownProfileLongText);
    expect(long.me.name).toHaveLength(50);
    expect(long.me.bio).toHaveLength(160);
    expect(long.me.link?.startsWith('https://example.test/')).toBe(true);
    expect(long.me.link?.slice('https://example.test/'.length)).toHaveLength(60);
    expect(long.running.items).toHaveLength(2);
    for (const entry of long.running.items) {
      expect(entry.declaration.office.title).toHaveLength(120);
    }
  });

  it('dates are relative to today', () => {
    const [privateRow, publicRow, unlistedRow, filedRow] = dataOf(
      ownProfileFixtures.ownProfileRunning,
    ).running.items;
    expect(privateRow?.declaration.office.filingDeadline?.date).toBe(dateFromToday(20));
    expect(publicRow?.declaration.office.filingDeadline?.date).toBe(dateFromToday(5));
    expect(unlistedRow?.declaration.office.filingDeadline?.date).toBe(dateFromToday(-20));
    expect(filedRow?.declaration.office.filingDeadline?.date).toBe(dateFromToday(40));
  });
});

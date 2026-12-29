import { describe, expect, it } from 'vitest';

import { MOVED_PAGES, START_PATH, movedPath } from './moved-paths.ts';
import { routeClassOf } from './route-classes.ts';

const ID = '01890000-0000-7000-8000-000000000001';

describe('movedPath', () => {
  it.each([
    ['/', '/explore'],
    ['/messages', '/chats'],
    ['/messages/', '/chats'],
    ['/messages?share=1', '/chats?share=1'],
    ['/messages/requests', '/chats/requests'],
    [`/messages/${ID}`, `/chats/dm/${ID}`],
    [`/messages/to-${ID}`, `/chats/dm/to-${ID}`],
    [`/messages/${ID}?from=push#last`, `/chats/dm/${ID}?from=push#last`],
    ['/create', '/explore'],
    ['/profile?list=following', '/campaigns'],
  ])('%s leads to %s', (from, to) => {
    expect(movedPath(from)).toBe(to);
  });

  it.each([
    '/explore',
    '/explore?view=map&office=mayor-of-cedar-bend',
    '/campaigns',
    '/chats',
    `/chats/dm/${ID}`,
    '/profile',
    '/profile?list=followers',
    `/p/${ID}`,
    '/office/mayor-of-cedar-bend',
    '/messages/a/b',
    '/messagesx',
    '/createx',
    '/sign-in',
    '',
    'messages',
    '//messages',
  ])('%s stays', (path) => {
    expect(movedPath(path)).toBeNull();
  });

  it('honours the page an old start address names', () => {
    expect(movedPath('/?next=%2Fcampaigns')).toBe('/campaigns');
    expect(movedPath('/?next=%2Foffice%2Fmayor')).toBe('/office/mayor');
    expect(movedPath('/?utm_source=mail&next=%2Fsettings%2Fexport')).toBe('/settings/export');
  });

  it('leads an old start address to where its page is now, in one step', () => {
    expect(movedPath(`/?next=${encodeURIComponent(`/messages/${ID}`)}`)).toBe(`/chats/dm/${ID}`);
    expect(movedPath('/?next=%2Fcreate')).toBe('/explore');
    expect(movedPath('/?next=%2F')).toBe('/explore');
    expect(movedPath(`/?next=${encodeURIComponent('/?next=/activity')}`)).toBe('/explore');
  });

  it.each([
    'https://example.org/',
    '//example.org',
    '/\\example.org',
    'javascript:alert(1)',
    '/sign-in',
    '/onboarding/photo',
    '/welcome',
    '/no-such-page',
    '%',
  ])('never follows %s', (next) => {
    expect(movedPath(`/?next=${encodeURIComponent(next)}`)).toBe('/explore');
  });

  it('keeps the office of a map link and drops every other query of the page it names', () => {
    const map = '/explore?view=map&office=mayor-of-cedar-bend';
    expect(movedPath(`/?next=${encodeURIComponent(map)}`)).toBe(map);
    expect(movedPath(`/?next=${encodeURIComponent('/campaigns?q=harbor')}`)).toBe('/campaigns');
  });

  it('answers a broken address without throwing', () => {
    expect(movedPath('/?next=%E0%A4%A')).toBe('/explore');
  });

  it('never leads to a page that has moved itself, or to none at all', () => {
    for (const { from } of MOVED_PAGES) {
      const to = movedPath(from.replace(':id', ID));
      expect(to).not.toBeNull();
      expect(movedPath(to ?? '')).toBeNull();
      expect(routeClassOf(to ?? '')).not.toBe('unknown');
    }
    expect(movedPath(START_PATH)).toBeNull();
  });
});

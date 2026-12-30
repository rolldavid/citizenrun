import { createI18n } from '@citizenrun/shared';
import type { PersonSummary, SharedItem, TFunction } from '@citizenrun/shared';
import { createElement, isValidElement } from 'react';
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import type { SharedWords } from '@/features/share';
import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { fixtureSharePost, sharedVote } from '@/ui/present/shared-thing.fixtures';
import { fixturePost, fixtureUser } from '@/lib/view-models/__fixtures__/social';
import { Avatar } from '@/ui/components/avatar';
import { OfficeTile } from '@/ui/components/office-tile';
import { SharedItemThumb } from '@/ui/components/shared-item-card';
import { presentRowCard } from '@/ui/present/present-row-card';

import { presentSharedItem } from './present-shared-item';

// The parts a card is drawn with load modules only a page or a phone can, and this project has
// neither; the presenter only names them.
vi.mock('@/ui/components/flag', () => ({ Flag: (): null => null }));
vi.mock('@/ui/components/text', () => ({ Text: (): null => null }));
vi.mock('@/ui/components/office-tile', () => ({ OfficeTile: (): null => null }));
vi.mock('@/ui/components/avatar', () => ({ Avatar: (): null => null }));
vi.mock('@/ui/components/icon', () => ({ Icon: (): null => null }));
vi.mock('@/ui/components/shared-item-card', () => ({
  SharedItemCard: (): null => null,
  SharedItemThumb: (): null => null,
}));

// The typed t accepts catalog keys only; the presenter passes each key as a plain string.
const t = createI18n().getFixedT('en') as unknown as TFunction;
const ctx = { locale: 'en', now: new Date('2026-11-16T17:00:00.000Z') };

const GONE = 'No longer available.';

const PERSON: PersonSummary = {
  id: '01890000-0000-7000-8000-000000002810',
  slug: 'cruz-fixture',
  name: 'Cruz Fixture',
  party: null,
  partyLabel: {
    kind: 'unknown',
    key: null,
    name: null,
    lines: [],
    sourceUrl: null,
    asOf: null,
    stale: false,
    conflict: false,
  },
  photo: null,
  photoCredit: null,
  claimed: false,
  rosterOnly: false,
  retiredAt: null,
  viewer: { following: false },
};

/** The props an element was made with. */
function propsOf(element: ReactElement): Record<string, unknown> {
  return element.props as Record<string, unknown>; // the presenter's own elements
}

describe('presentSharedItem', () => {
  it('an office is its row card, leading where the message says', () => {
    const office = fixtureOfficeSummary();
    const card = presentSharedItem({ type: 'office', office }, '/office/elsewhere', t, ctx);
    const row = presentRowCard(office, t, ctx);
    expect(card.kind).toBe('office');
    expect(card.title).toBe(office.title);
    expect(card.lines).toEqual(row.lines);
    expect(card.leading.type).toBe(OfficeTile);
    // The address is the message's, not the row card's own.
    expect(card.href).toBe('/office/elsewhere');
    expect(card.testID).toBe('messages.shared');
    expect(card.unavailableText ?? null).toBeNull();
  });

  it('a post is its first photo, its author and the first line of its caption', () => {
    const post = fixturePost({
      author: fixtureUser({ handle: 'test_bell', name: 'Bell Fixture', avatar: null }),
      caption: '  The first line.  \nA second line nobody sees here.',
    });
    const first = post.media[0];
    if (first === undefined) throw new Error('the fixture post has a photo');
    const card = presentSharedItem({ type: 'post', post }, `/p/${post.id}`, t, ctx);
    expect(card.kind).toBe('post');
    expect(card.title).toBe('@test_bell');
    expect(card.lines).toEqual(['The first line.']);
    expect(card.href).toBe(`/p/${post.id}`);
    expect(isValidElement(card.leading)).toBe(true);
    expect(card.leading.type).toBe(SharedItemThumb);
    const picture = first.display.thumb ?? first.display;
    expect(propsOf(card.leading)).toEqual({
      image: { key: picture.key, url: picture.url, blurhash: first.display.blurhash },
      alt: 'Photo from Bell Fixture',
    });
  });

  it('a post with no caption has no line, and one with no media leads with its author', () => {
    const author = fixtureUser({ handle: 'test_bell', name: null, avatar: null });
    const bare = fixturePost({ author, caption: null, media: [], mediaCount: 0 });
    const card = presentSharedItem({ type: 'post', post: bare }, null, t, ctx);
    expect(card.lines).toEqual([]);
    expect(card.leading.type).toBe(Avatar);
    expect(propsOf(card.leading)).toMatchObject({ size: 'md', name: null, handle: 'test_bell' });
    // An empty first line is no line.
    const blank = fixturePost({ author, caption: '\nOnly a second line.' });
    expect(presentSharedItem({ type: 'post', post: blank }, null, t, ctx).lines).toEqual([]);
    // Without a name the photo is named by the handle.
    const named = presentSharedItem({ type: 'post', post: blank }, null, t, ctx);
    expect(propsOf(named.leading)['alt']).toBe('Photo from test_bell');
  });

  it("a post that shares a thing is the thing's words, with who shared it where a line is left", () => {
    const author = fixtureUser({ handle: 'test_bell', name: 'Bell Fixture', avatar: null });
    const leading = createElement('i');
    const words = (lines: readonly string[]): SharedWords => ({
      alt: () => 'read aloud',
      row: () => ({ title: 'Voted yes on SB 12', lines, leading }),
    });
    const post = fixtureSharePost(fixturePost().id, sharedVote, { author, caption: 'Look.' });
    const present = (known: SharedWords | null) =>
      presentSharedItem({ type: 'post', post }, `/p/${post.id}`, t, ctx, known);
    expect(present(words(['Fixture Holder', 'Candidate for Mayor']))).toMatchObject({
      kind: 'person',
      title: 'Voted yes on SB 12',
      lines: ['Fixture Holder', 'Candidate for Mayor', 'Shared by @test_bell'],
      leading,
      href: `/p/${post.id}`,
    });
    // What makes the words true is never given up for who shared them.
    const three = ['Fixture Holder', 'Candidate for Mayor', 'Through Sep 30, 2026'];
    expect(present(words(three)).lines).toEqual(three);
    // Until the words have loaded it is a post like any other.
    expect(present(null)).toMatchObject({ title: '@test_bell', lines: ['Look.'] });
  });

  it('a person is an avatar and a name', () => {
    const card = presentSharedItem({ type: 'person', person: PERSON }, '/c/cruz-fixture', t, ctx);
    expect(card).toMatchObject({
      kind: 'person',
      title: 'Cruz Fixture',
      lines: [],
      href: '/c/cruz-fixture',
      testID: 'messages.shared',
    });
    expect(card.leading.type).toBe(Avatar);
    expect(propsOf(card.leading)).toMatchObject({ size: 'md', image: null, name: 'Cruz Fixture' });
  });

  it('an account is its name over its handle', () => {
    const user = fixtureUser({ handle: 'carol.wynn', name: 'Carol Wynn', avatar: null });
    const card = presentSharedItem({ type: 'user', user }, '/u/carol.wynn', t, ctx);
    expect(card).toMatchObject({
      kind: 'user',
      title: 'Carol Wynn',
      lines: ['@carol.wynn'],
      href: '/u/carol.wynn',
    });
    expect(card.leading.type).toBe(Avatar);
  });

  it('the user without a name', () => {
    const user = fixtureUser({ handle: 'test_river', name: null, avatar: null });
    const card = presentSharedItem({ type: 'user', user }, '/u/test_river', t, ctx);
    expect(card.title).toBe('@test_river');
    expect(card.lines).toEqual([]);
  });

  it.each<SharedItem>([
    { type: 'post', post: null },
    { type: 'office', office: null },
    { type: 'person', person: null },
    { type: 'user', user: null },
  ])('the unavailable form of a shared $type', (shared) => {
    // Even with somewhere to lead, an item that is gone opens nothing.
    const card = presentSharedItem(shared, '/somewhere', t, ctx);
    expect(card.kind).toBe(shared.type);
    expect(card.href).toBeNull();
    expect(card.unavailableText).toBe(GONE);
    expect(card.title).toBe('');
    expect(card.lines).toEqual([]);
    expect(card.testID).toBe('messages.shared');
  });

  it('says a type it does not know in one sentence and throws nothing', () => {
    const later = { type: 'vote', vote: {} } as unknown as SharedItem; // what a newer server may send
    const card = presentSharedItem(later, null, t, ctx);
    expect(card.unavailableText).toBe('This version of the app cannot show this yet.');
    expect(card.href).toBeNull();
    expect(card.title).toBe('');
  });
});

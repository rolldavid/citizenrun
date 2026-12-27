import type { CardType, FeedItem, RepostEntry, UserSummary } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { FEED_ITEM_FIXTURES } from '../__fixtures__/feed-items.fixtures.ts';
import { t } from '../regions/testing/support.ts';
import { officeShareHeaderLine, repostHeaderLine } from './repost.ts';

function fixture<T extends CardType>(type: T): Extract<FeedItem, { type: T }> {
  const item = FEED_ITEM_FIXTURES[type];
  if (item.type !== type) {
    throw new Error(`The ${type} fixture changed its type.`);
  }
  return item as Extract<FeedItem, { type: T }>;
}

const repost = fixture('repost');

/** The one entry of the repost fixture. */
function fixtureEntry(): RepostEntry {
  const [entry] = repost.reposts;
  if (entry === undefined) {
    throw new Error('The repost fixture has an entry.');
  }
  return entry;
}

const ENTRY = fixtureEntry();

function by(name: string | null, handle: string): RepostEntry {
  const author: UserSummary = { ...ENTRY.author, name, handle };
  return { ...ENTRY, author };
}

const ALDER = by('Fixture Alder', 'fixture.alder');
const BIRCH = by('Fixture Birch', 'fixture.birch');
const CEDAR = by('Fixture Cedar', 'fixture.cedar');

describe('CARD-repost', () => {
  it('one repost names its author', () => {
    expect(repostHeaderLine(repost, t)).toBe('Reposted by Fixture Alder');
    expect(repostHeaderLine({ reposts: [ALDER], repostCount: 1 }, t)).toBe(
      'Reposted by Fixture Alder',
    );
  });

  it('two reposts name both, in the order given', () => {
    expect(repostHeaderLine({ reposts: [ALDER, BIRCH], repostCount: 2 }, t)).toBe(
      'Reposted by Fixture Alder and Fixture Birch',
    );
    expect(repostHeaderLine({ reposts: [BIRCH, ALDER], repostCount: 2 }, t)).toBe(
      'Reposted by Fixture Birch and Fixture Alder',
    );
  });

  it('more name the first and count the rest', () => {
    expect(repostHeaderLine({ reposts: [ALDER, BIRCH, CEDAR], repostCount: 5 }, t)).toBe(
      'Reposted by Fixture Alder and 4 others',
    );
    expect(repostHeaderLine({ reposts: [ALDER, BIRCH, CEDAR], repostCount: 3 }, t)).toBe(
      'Reposted by Fixture Alder and 2 others',
    );
    // Two reposts with only one of them at hand: the other is counted, not named.
    expect(repostHeaderLine({ reposts: [ALDER], repostCount: 2 }, t)).toBe(
      'Reposted by Fixture Alder and 1 other',
    );
  });

  it('a user with no name is drawn as their handle', () => {
    const nameless = by(null, 'fixture.alder');
    expect(repostHeaderLine({ reposts: [nameless], repostCount: 1 }, t)).toBe(
      'Reposted by @fixture.alder',
    );
    expect(repostHeaderLine({ reposts: [ALDER, nameless], repostCount: 2 }, t)).toBe(
      'Reposted by Fixture Alder and @fixture.alder',
    );
    expect(repostHeaderLine({ reposts: [nameless, BIRCH], repostCount: 7 }, t)).toBe(
      'Reposted by @fixture.alder and 6 others',
    );
  });

  it('with nobody to name there is no line', () => {
    expect(repostHeaderLine({ reposts: [], repostCount: 0 }, t)).toBe('');
    expect(repostHeaderLine({ reposts: [], repostCount: 3 }, t)).toBe('');
  });
});

describe('CARD-office-share', () => {
  it('names who shared the office', () => {
    const { post } = fixture('office_share');
    expect(officeShareHeaderLine(post, t)).toBe('Fixture River shared an office');
    expect(officeShareHeaderLine({ ...post, author: { ...post.author, name: null } }, t)).toBe(
      '@fixture.river shared an office',
    );
  });
});

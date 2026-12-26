import type { CandidacyStatus, PersonDetail, UserSummary } from '@citizenrun/shared';
import type { HelpOfferView } from '@citizenrun/shared/api';
import { describe, expect, it } from 'vitest';

import {
  fixtureDeclarationDetail,
  fixtureOfficeSummary,
} from '@/lib/view-models/__fixtures__/civic';
import { noop } from '@/lib/view-models/__fixtures__/common';
import { fixtureUser, fixtureUserProfile } from '@/lib/view-models/__fixtures__/social';
import type { OfficeActions } from '@/lib/view-models/common.types';

import {
  OWN_PROFILE_TABS,
  bookmarkEntry,
  claimedFor,
  defaultTab,
  pagedStatus,
  runningEntry,
  supporterRecipients,
  supportersFor,
} from './own-profile.build';
import { personClaimed } from './person.fixtures';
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

const ANN: UserSummary = fixtureUser({ id: 'u1', handle: 'test_ann', claimedPerson: null });
const CAROL_OWNER: UserSummary = fixtureUser({
  id: 'u3',
  handle: 'test_carol',
  claimedPerson: { id: 'p3', slug: 'carol-wynn' },
});

function offer(user: UserSummary, conversationId: string | null): HelpOfferView {
  return { user, offeredAt: '2027-04-12T15:00:00.000Z', conversationId };
}

function page(items: HelpOfferView[]) {
  return { items, nextCursor: null };
}

describe('supporters', () => {
  it('supportersFor returns null for an empty page', () => {
    expect(supportersFor(page([]), true)).toBeNull();
  });

  it('supportersFor links a claimed offerer to the person page', () => {
    expect(supportersFor(page([offer(CAROL_OWNER, null)]), true)?.[0]?.profileHref).toBe(
      '/c/carol-wynn',
    );
  });

  it('supportersFor links an account to its handle', () => {
    expect(supportersFor(page([offer(ANN, null)]), true)?.[0]?.profileHref).toBe('/u/test_ann');
  });

  it('supportersFor opens the existing conversation', () => {
    expect(supportersFor(page([offer(ANN, 'c9')]), true)?.[0]?.messageHref).toBe('/messages/c9');
  });

  it('supportersFor starts a new pair without a conversation', () => {
    expect(supportersFor(page([offer(ANN, null)]), true)?.[0]?.messageHref).toBe('/messages/to-u1');
  });

  it('supportersFor gives no message link while messaging is off', () => {
    const rows = supportersFor(page([offer(ANN, 'c9'), offer(CAROL_OWNER, null)]), false);
    expect(rows?.map((row) => row.messageHref)).toEqual([null, null]);
  });

  it('supporterRecipients lists only new pairs', () => {
    const u2 = fixtureUser({ id: 'u2', handle: 'test_bo' });
    const rows = [
      { offer: offer(ANN, 'c9'), profileHref: '/u/test_ann', messageHref: '/messages/c9' },
      { offer: offer(u2, null), profileHref: '/u/test_bo', messageHref: '/messages/to-u2' },
      { offer: offer(CAROL_OWNER, null), profileHref: '/c/carol-wynn', messageHref: null },
    ];
    expect(supporterRecipients(rows)).toEqual([u2]);
    expect(supporterRecipients(null)).toEqual([]);
  });
});

describe('the claimed state', () => {
  const DANA: PersonDetail = (() => {
    if (personClaimed.status !== 'ready') throw new Error('the fixture is not a ready state');
    return personClaimed.data.person;
  })();
  const CLAIMED = fixtureUserProfile({ claimedPerson: { id: DANA.id, slug: 'dana-okafor' } });

  function withStatuses(statuses: readonly CandidacyStatus[]): PersonDetail {
    const [first] = DANA.candidacies;
    if (first === undefined) throw new Error('the fixture has a candidacy');
    return { ...DANA, candidacies: statuses.map((status) => ({ ...first, status })) };
  }

  it('claimedFor returns null for an unclaimed user', () => {
    expect(claimedFor(fixtureUserProfile({ claimedPerson: null }), DANA, NOW)).toBeNull();
    expect(claimedFor(null, DANA, NOW)).toBeNull();
  });

  const NOW = new Date('2026-08-01T12:00:00.000Z');

  it("claimedFor reads the status of the race stood in now, else the newest one's", () => {
    expect(claimedFor(CLAIMED, withStatuses(['qualified', 'lost']), NOW)).toEqual({
      href: '/c/dana-okafor',
      currentStatus: 'qualified',
    });
    const [first] = DANA.candidacies;
    if (first === undefined) throw new Error('the fixture has a candidacy');
    const races = [
      { ...first, status: 'committee_registered' as const, electionDate: '2030-11-05' },
      { ...first, status: 'on_ballot' as const, electionDate: '2026-11-03' },
    ];
    const both = { ...DANA, candidacies: races };
    expect(claimedFor(CLAIMED, both, NOW)?.currentStatus).toBe('on_ballot');
    const after = new Date('2027-02-01T12:00:00.000Z');
    expect(claimedFor(CLAIMED, both, after)?.currentStatus).toBe('committee_registered');
  });

  it('claimedFor has no status before the person loads or without a candidacy', () => {
    expect(claimedFor(CLAIMED, null, NOW)?.currentStatus).toBeNull();
    expect(claimedFor(CLAIMED, withStatuses([]), NOW)?.currentStatus).toBeNull();
  });
});

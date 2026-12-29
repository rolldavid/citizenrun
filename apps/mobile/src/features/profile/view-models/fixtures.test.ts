import { describe, expect, it } from 'vitest';

import * as personFixtures from './person.fixtures';
import type { PersonViewModel } from './person.types';
import * as userFixtures from './user-profile.fixtures';
import type { UserProfileViewModel } from './user-profile.types';

function userData(vm: UserProfileViewModel) {
  if (vm.status !== 'ready') throw new Error(`expected ready, got ${vm.status}`);
  return vm.data;
}

function personData(vm: PersonViewModel) {
  if (vm.status !== 'ready') throw new Error(`expected ready, got ${vm.status}`);
  return vm.data;
}

const USER_STATES: Readonly<Record<string, UserProfileViewModel>> = userFixtures;
const PERSON_STATES: Readonly<Record<string, PersonViewModel>> = personFixtures;

describe("a user's profile fixtures", () => {
  it('exports exactly the named states', () => {
    expect(Object.keys(userFixtures).sort()).toEqual(
      [
        'userLoading',
        'userDefault',
        'userRunning',
        'userOwn',
        'userBlocked',
        'userNoPosts',
        'userNotFound',
        'userFollowers',
        'userFollowersCapped',
        'userFollowersEmpty',
        'userFollowing',
        'userFollowingOwner',
        'userSignedOut',
        'userLoggedOut',
        'userReportOpen',
        'userReportSending',
        'userReportSent',
        'userReportRateLimited',
        'userBlockOpen',
        'userBlockSending',
        'userBlockError',
        'userShareMenu',
        'userCanMessage',
        'userError',
        'userOffline',
        'userStale',
        'userAllUnknown',
        'userLongText',
        'userShares',
        'userHelp',
        'userHelpOffered',
        'userHelpError',
      ].sort(),
    );
  });

  it('the default profile', () => {
    const data = userData(userFixtures.userDefault);
    expect(data.profile).toMatchObject({
      handle: 'test_bell',
      name: 'Bell Fixture',
      isSelf: false,
      viewer: { following: false },
      counts: { posts: 18, followers: 1204, following: 87 },
    });
    expect(data.profile.bio).toHaveLength(140);
    expect(data.profile.bio).toContain('https://example.test');
    const kinds = data.posts.items.map((cell) => cell.post.media[0]?.kind);
    expect(kinds.filter((kind) => kind === 'image')).toHaveLength(9);
    expect(kinds.filter((kind) => kind === 'video')).toHaveLength(1);
    for (const cell of data.posts.items) {
      expect(cell.href).toBe(`/p/${cell.post.id}`);
    }
    expect(data.menu.onReport).not.toBeNull();
    expect(data.menu.onBlock).not.toBeNull();
    expect(data.editHref).toBeNull();
    expect(data.report.target).toBeNull();
    expect(data.block.target).toBeNull();
    expect(data.shareMenu.open).toBe(false);
    expect(data.followList).toBeNull();
  });

  it('running, own, blocked and empty', () => {
    const running = userData(userFixtures.userRunning).running;
    expect(running).toHaveLength(2);
    expect(running.map((row) => row.entry.filed)).toEqual([false, true]);
    for (const row of running) {
      expect(row.officeHref).toBe(`/office/${row.entry.office.slug}`);
    }

    const own = userData(userFixtures.userOwn);
    expect(own.profile.isSelf).toBe(true);
    expect(own.editHref).toBe('/settings/profile');
    expect(own.onToggleFollow).toBeNull();
    expect(own.menu.onReport).toBeNull();
    expect(own.menu.onBlock).toBeNull();

    expect(userData(userFixtures.userBlocked).blockedByViewer).toBe(true);
    expect(userData(userFixtures.userNoPosts).posts).toMatchObject({ items: [], status: 'end' });
    expect(userFixtures.userNotFound).toMatchObject({ status: 'error', code: 'not_found' });
    expect(userFixtures.userError).toMatchObject({ status: 'error', code: 'unavailable' });
    expect(userFixtures.userOffline.status).toBe('offline');
    expect(userFixtures.userStale.stale).toBe(true);
    expect(userFixtures.userLoading.status).toBe('loading');
  });

  it('the lists', () => {
    const followers = userData(userFixtures.userFollowers).followList;
    expect(followers?.which).toBe('followers');
    expect(followers?.capped).toBe(false);
    expect(followers?.list.items).toHaveLength(8);
    const hrefs = followers?.list.items.map((row) => (row.kind === 'user' ? row.entry.href : ''));
    expect(hrefs?.filter((href) => href.startsWith('/c/'))).toEqual(['/c/cruz-fixture']);

    expect(userData(userFixtures.userFollowersCapped).followList).toMatchObject({
      capped: true,
      list: { status: 'end' },
    });
    expect(userData(userFixtures.userFollowersEmpty).followList?.list.items).toEqual([]);

    const others = userData(userFixtures.userFollowing).followList;
    expect(others?.which).toBe('following');
    const otherKinds = others?.list.items.map((row) => row.kind);
    expect(otherKinds).not.toContain('office');
    const people = others?.list.items.flatMap((row) => (row.kind === 'person' ? [row.entry] : []));
    expect(people?.map((entry) => entry.person.claimed)).toEqual([true]);
    expect(people?.[0]?.href).toBe('/c/cruz-fixture');

    const owner = userData(userFixtures.userFollowingOwner);
    expect(owner.profile.isSelf).toBe(true);
    const ownerItems = owner.followList?.list.items ?? [];
    expect(ownerItems.filter((row) => row.kind === 'office')).toHaveLength(2);
    const ownerPeople = ownerItems.flatMap((row) => (row.kind === 'person' ? [row.entry] : []));
    expect(ownerPeople.map((entry) => entry.person.claimed)).toEqual([false]);
  });

  it('a visitor gets no follow, no lists and only Share', () => {
    const data = userData(userFixtures.userSignedOut);
    expect(data.onToggleFollow).toBeNull();
    expect(data.onOpenFollowers).toBeNull();
    expect(data.onOpenFollowing).toBeNull();
    expect(data.menu.onReport).toBeNull();
    expect(data.menu.onBlock).toBeNull();
    expect(data.menu.onShare).not.toBeNull();
  });

  it('a web visitor with no session gets the public footer, Share and Follow to sign-in', () => {
    const data = userData(userFixtures.userLoggedOut);
    expect(data.onToggleFollow).not.toBeNull();
    expect(data.onOpenFollowers).toBeNull();
    expect(data.onOpenFollowing).toBeNull();
    expect(data.followList).toBeNull();
    expect(data.messageHref).toBeNull();
    expect(data.help).toBeNull();
    expect(data.editHref).toBeNull();
    expect(data.menu.onReport).toBeNull();
    expect(data.publicPage?.signUpHref).toBe(`/sign-in?next=${encodeURIComponent('/u/test_bell')}`);
    expect(data.publicPage?.qr).toMatchObject({ appStoreUrl: null, playStoreUrl: null });
    for (const [name, state] of Object.entries(USER_STATES)) {
      if (name === 'userLoggedOut' || state.status !== 'ready') continue;
      expect(state.data.publicPage, name).toBeNull();
    }
  });

  it('the overlays over the ready profile, one flow at a time', () => {
    const target = { type: 'user', id: userData(userFixtures.userDefault).profile.id };
    expect(userData(userFixtures.userReportOpen).report).toMatchObject({ target, status: 'idle' });
    expect(userData(userFixtures.userReportSending).report).toMatchObject({
      target,
      status: 'sending',
    });
    expect(userData(userFixtures.userReportSent).report).toMatchObject({ target, status: 'sent' });
    expect(userData(userFixtures.userReportRateLimited).report).toMatchObject({
      target,
      status: 'error',
      errorCode: 'rate_limited',
    });
    const blockTarget = { userId: target.id, handle: 'test_bell' };
    expect(userData(userFixtures.userBlockOpen).block).toMatchObject({
      target: blockTarget,
      status: 'idle',
    });
    expect(userData(userFixtures.userBlockSending).block.status).toBe('sending');
    expect(userData(userFixtures.userBlockError).block.status).toBe('error');
    for (const name of ['userReportOpen', 'userReportSending', 'userReportSent']) {
      const state = USER_STATES[name];
      if (state === undefined) throw new Error(name);
      expect(userData(state).block.target, name).toBeNull();
    }
    for (const name of ['userBlockOpen', 'userBlockSending', 'userBlockError']) {
      const state = USER_STATES[name];
      if (state === undefined) throw new Error(name);
      expect(userData(state).report.target, name).toBeNull();
    }
    const shareMenu = userData(userFixtures.userShareMenu).shareMenu;
    expect(shareMenu).toMatchObject({ open: true, items: ['shareLink', 'copyLink'] });
    expect(shareMenu.extraItems.map((item) => item.id)).toEqual(['sendInMessage']);
  });

  it('Message: only where the account may be messaged', () => {
    const can = userData(userFixtures.userCanMessage);
    expect(can.profile.canMessage).toBe(true);
    expect(can.messageHref).toBe(`/chats/dm/to-${can.profile.id}`);
    expect(userData(userFixtures.userShareMenu)).toMatchObject({
      profile: { canMessage: true },
      messageHref: can.messageHref,
    });
    for (const [name, vm] of Object.entries(USER_STATES)) {
      if (vm.status !== 'ready' || name === 'userCanMessage' || name === 'userShareMenu') continue;
      expect(vm.data.profile.canMessage, name).toBe(false);
      expect(vm.data.messageHref, name).toBeNull();
    }
  });

  it('long text', () => {
    const profile = userData(userFixtures.userLongText).profile;
    expect(profile.name).toHaveLength(50);
    expect(profile.bio).toHaveLength(160);
    expect(profile.linkDomain?.length).toBeGreaterThan(60);
    expect(profile.counts.followers).toBeGreaterThanOrEqual(1_000_000);
  });
});

describe("a person's page fixtures", () => {
  it('exports exactly the named states', () => {
    expect(Object.keys(personFixtures).sort()).toEqual(
      [
        'personLoading',
        'personError',
        'personOffline',
        'personOfficeholder',
        'personSeatMap',
        'personSeatMapLoading',
        'personSeatMapApproximate',
        'personNoCurrentSeat',
        'personGovernmentEnded',
        'personNameChecked',
        'personNameDisputed',
        'personSeveralOffices',
        'personFactOne',
        'personFacts',
        'personFactsLong',
        'personRoleStale',
        'personFirstRace',
        'personNameAged',
        'personNameResult',
        'personTermEnded',
        'personSeatNotKnown',
        'personStale',
        'personNotFound',
        'personNoPhoto',
        'personPhotoCredit',
        'personWholePhoto',
        'personFromFilings',
        'personRetired',
        'personAllUnknown',
        'personLongName',
        'personLongText',
        'personTextScale',
        'personPosts',
        'personNoPosts',
        'personReportSheet',
        'personShareMenu',
        'personMessage',
        'personUnclaimed',
        'personLoggedOut',
        'personClaimed',
        'personClaimedOffered',
        'personHelpError',
        'personOwn',
        'personOwnPhotoPending',
        'personOwnPhotoUploading',
        'personOwnPhotoFailed',
        'personOwnLinksSaving',
        'personOwnLinksError',
        'personClaimForm',
        'personClaimSending',
        'personClaimMismatch',
        'personClaimSent',
        'personClaimError',
        'personClaimPending',
        'personClaimRejected',
        'personCommitteeOnly',
        'personToolsOff',
        'personPartyKnown',
        'personPartyConflict',
        'personNonpartisanJudge',
        'personFusion',
        'personTermEnds',
        'personPresident',
        'personPositions',
        'personPositionsNone',
        'personSupportLinks',
      ].sort(),
    );
  });

  it('every ready state offers Share and Report and never Block', () => {
    for (const [name, vm] of Object.entries(PERSON_STATES)) {
      if (vm.status !== 'ready') continue;
      expect(vm.data.menu.onShare, name).not.toBeNull();
      expect(vm.data.menu.onReport, name).not.toBeNull();
      expect(vm.data.menu.onBlock, name).toBeNull();
      expect(vm.data.share, name).not.toBeNull();
    }
  });

  it('a page made from a filing keeps the name as the filing writes it', () => {
    const { person } = personData(personFixtures.personFromFilings);
    expect(person.origin).toBe('filing');
    expect(person.nameAsFiled).toBe('WYNN, CAROL');
    expect(personData(personFixtures.personOfficeholder).person.nameAsFiled).toBeNull();
  });

  it('the posts that tag the person', () => {
    const posts = personData(personFixtures.personPosts).posts;
    expect(posts?.items).toHaveLength(6);
    for (const cell of posts?.items ?? []) {
      expect(cell.post.media.length).toBeGreaterThan(0);
      expect(cell.href).toBe(`/p/${cell.post.id}`);
    }
    expect(personData(personFixtures.personNoPosts).posts).toMatchObject({
      items: [],
      status: 'end',
    });
    // No post tags the person of the other states either.
    expect(personData(personFixtures.personOfficeholder).posts?.items).toEqual([]);
  });

  it('the report sheet and the share menu', () => {
    const data = personData(personFixtures.personReportSheet);
    expect(data.report).toMatchObject({
      target: { type: 'person', id: data.person.id },
      status: 'idle',
    });
    expect(personData(personFixtures.personShareMenu).shareMenu).toMatchObject({
      open: true,
      items: ['shareLink', 'copyLink'],
    });
  });

  it('the Message slot is set only in personMessage and where a claimed owner may be messaged', () => {
    const message = personData(personFixtures.personMessage);
    expect(message.messageHref).toMatch(/^\/chats\/dm\/to-[0-9a-f-]{36}$/);
    expect(message.person).toEqual(personData(personFixtures.personOfficeholder).person);
    const toOwner = [
      'personClaimed',
      'personClaimedOffered',
      'personFirstRace',
      'personHelpError',
      'personToolsOff',
    ];
    for (const [name, vm] of Object.entries(PERSON_STATES)) {
      if (vm.status !== 'ready' || name === 'personMessage') continue;
      if (toOwner.includes(name)) {
        // A claimed profile's owner, never the viewer's own profile.
        expect(vm.data.person.viewer.isOwner, name).toBe(false);
        expect(vm.data.messageHref, name).toBe(
          `/chats/dm/to-${vm.data.person.claimedBy?.id ?? ''}`,
        );
      } else {
        expect(vm.data.messageHref, name).toBeNull();
      }
    }
  });
});

import { feedCardCanvases, illustrationFor } from '@citizenrun/cards';
import { createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { expect, it } from 'vitest';
import {
  deadlineItem,
  fixtureFeedOffice,
  fixtureFeedPerson,
  fixtureFeedUser,
  setLocationItem,
} from '@/lib/optimistic-feed.fixtures';
import type { SuggestionEntry } from '@/lib/view-models/common.types';
import {
  canvasCloses,
  presentHomeToast,
  presentItemReason,
  presentReasonLabel,
  suggestionLine,
  suggestionRows,
  suggestionToggle,
  suggestionsTitle,
} from './present-home';

const i18n = createI18n();
const t = i18n.t.bind(i18n) as unknown as TFunction;
it('uses only available reason parameters and falls back for missing or future reasons', () => {
  const reason = setLocationItem(0).reason;
  for (const [field, label] of [
    ['name', 'followUser'],
    ['name', 'followPerson'],
    ['office', 'deadline'],
    ['office', 'followOffice'],
    ['state', 'state'],
    ['place', 'district'],
    ['issue', 'issue'],
  ] as const) {
    const labelKey = 'feed:why.' + label;
    expect(
      presentReasonLabel(
        { ...reason, labelKey, params: { ...reason.params, [field]: 'Sample' } },
        t,
      ),
    ).toContain('Sample');
    expect(
      presentReasonLabel({ ...reason, labelKey, params: { ...reason.params, [field]: null } }, t),
    ).toBe(t('feed:why.popular'));
  }
  expect(presentReasonLabel({ ...reason, labelKey: 'future' }, t)).toBe(t('feed:why.popular'));
});
it('checks the reminder election independently of the next election and keeps other reasons', () => {
  const item = deadlineItem(0, fixtureFeedOffice(1));
  const reason = {
    code: 'deadline' as const,
    labelKey: 'feed:why.deadline',
    params: { ...item.reason.params, office: item.office.title },
  };
  const election = {
    ...item.election,
    filingDeadline: { date: '2026-11-20', time: '17:00', timezone: 'America/Chicago' },
  };
  const ctx = { now: new Date('2026-11-20T23:00:00Z'), locale: 'en' };
  expect(presentItemReason({ ...item, election, reason }, t, ctx)).toBe(
    'Filing closed Fri, Nov 20.',
  );
  expect(presentItemReason({ ...item, election }, t, ctx)).toBe(
    "It's in Fixture County, one of your districts",
  );
  expect(presentItemReason({ ...item, reason }, t, ctx)).toContain('is coming up');
  expect(
    presentItemReason({ ...item, reason, election: { ...election, filingDeadline: null } }, t, ctx),
  ).toBe('Filing deadline not known yet. Confirm with your election office.');
});
it('the two location cards share a reason, and the card of a person who has a location says to confirm it', () => {
  const base = setLocationItem(0);
  const item = { ...base, reason: { ...base.reason, labelKey: 'feed:why.setLocation' } };
  const ctx = { now: new Date('2026-11-20T23:00:00Z'), locale: 'en' };
  expect(presentItemReason(item, t, ctx)).toBe('Add your location to see your own offices');
  expect(presentItemReason({ ...item, type: 'confirm_districts' }, t, ctx)).toBe(
    'Confirm your location',
  );
});
it('uses translated suggestion reasons and a stable toast target', () => {
  for (const reason of [
    'co_follow',
    'declared_in_district',
    'posts_in_district',
    'candidate_in_district',
    'candidate_on_issue',
    'similar_office',
  ] as const)
    expect(suggestionLine(reason, t)).not.toMatch(/:|\{\{/);
  expect(presentHomeToast({ kind: 'hidden', seq: 1 }, t)).toEqual({
    kind: 'success',
    text: t('feed:hide.done'),
    testID: 'feed.toast',
  });
  expect(presentHomeToast({ kind: 'approximate', seq: 2 }, t).kind).toBe('warning');
  expect(presentHomeToast({ kind: 'location', failure: 'services_off', seq: 3 }, t).text).toBe(
    t('common:device.location.servicesOff'),
  );
  expect(presentHomeToast({ kind: 'notCovered', territory: 'PR', seq: 4 }, t).text).toContain(
    t('common:state.pr'),
  );
});

type Person = Extract<SuggestionEntry, { kind: 'person' }>;
const noop = (): void => undefined;

/** A suggested candidate as Home's binders hand one over. */
function suggestedPerson(
  number: number,
  changes: { following?: boolean; rosterOnly?: boolean; canFollow?: boolean } = {},
): Person {
  const { following = false, rosterOnly = false, canFollow = true } = changes;
  const person = { ...fixtureFeedPerson(number), rosterOnly, viewer: { following } };
  return {
    kind: 'person',
    reason: 'candidate_in_district',
    entry: {
      person,
      href: rosterOnly ? null : `/c/${person.slug}`,
      onToggleFollow: canFollow ? noop : null,
    },
  };
}

it('suggestion lines', () => {
  expect(
    (
      [
        'co_follow',
        'declared_in_district',
        'posts_in_district',
        'candidate_in_district',
        'candidate_on_issue',
        'similar_office',
      ] as const
    ).map((reason) => suggestionLine(reason, t)),
  ).toEqual([
    'Followed by people you follow',
    "Says they're running near you",
    'Posts about offices near you',
    'Candidate near you',
    'Candidate for an office on your issues',
    'Similar to your offices',
  ]);
});

it('gives a suggested person a follow control only where the entry can follow', () => {
  const open = suggestedPerson(1);
  const followed = suggestedPerson(2, { following: true });
  const closed = suggestedPerson(3, { canFollow: false });
  const closedFollowed = suggestedPerson(4, { following: true, canFollow: false });
  const rows = suggestionRows([open, followed, closed, closedFollowed], t);
  expect(rows.map((row) => [row.kind, row.id, row.following, row.canFollow])).toEqual([
    ['person', open.entry.person.id, false, true],
    ['person', followed.entry.person.id, true, true],
    ['person', closed.entry.person.id, false, false],
    // The follow state is the person's own, with or without a control.
    ['person', closedFollowed.entry.person.id, true, false],
  ]);
  expect(rows[0]).toEqual({
    kind: 'person',
    id: open.entry.person.id,
    image: null,
    illustration: null,
    name: open.entry.person.name,
    handle: null,
    line: t('feed:suggestion.candidateInDistrict'),
    href: `/c/${open.entry.person.slug}`,
    following: false,
    canFollow: true,
  });
});

it('keeps an account row as it was and leaves a roster-only person out', () => {
  const user = fixtureFeedUser(7);
  const account: SuggestionEntry = {
    kind: 'user',
    reason: 'co_follow',
    entry: { user, href: `/u/${user.handle}`, onToggleFollow: noop },
  };
  const own: SuggestionEntry = { ...account, entry: { ...account.entry, onToggleFollow: null } };
  const roster = suggestedPerson(5, { rosterOnly: true });
  const listed = suggestedPerson(6);
  const rows = suggestionRows([account, roster, listed, own], t);
  const accountRow = {
    kind: 'user',
    id: user.id,
    image: user.avatar ? { key: user.avatar.key, url: user.avatar.url } : null,
    illustration: null,
    name: user.name,
    handle: user.handle,
    line: t('feed:suggestion.coFollow'),
    href: `/u/${user.handle}`,
    following: user.viewer.following,
    canFollow: true,
  };
  expect(rows).toHaveLength(3);
  expect(rows[0]).toEqual(accountRow);
  expect(rows[1]?.id).toBe(listed.entry.person.id);
  expect(rows[2]).toEqual({ ...accountRow, canFollow: false });
  expect(rows.some((row) => row.id === roster.entry.person.id)).toBe(false);
});

type Office = Extract<SuggestionEntry, { kind: 'office' }>;

/** A suggested office as Home's binders hand one over. */
function suggestedOffice(number: number, following = false): Office {
  const base = fixtureFeedOffice(number);
  const office = {
    ...base,
    title: 'Fixture Town Council',
    jurisdiction: { ...base.jurisdiction, name: 'Fixture Second County' },
    viewer: { ...base.viewer, following },
  };
  return {
    kind: 'office',
    reason: 'similar_office',
    entry: {
      office,
      href: `/office/${office.slug}`,
      actions: {
        runState: 'idle',
        runUnavailable: null,
        following,
        bookmarked: false,
        onRun: noop,
        onToggleFollow: noop,
        onToggleBookmark: noop,
      },
      itemKey: `office:${office.id}`,
    },
  };
}

/** A suggested account. */
function suggestedUser(number: number): Extract<SuggestionEntry, { kind: 'user' }> {
  const user = fixtureFeedUser(number);
  return {
    kind: 'user',
    reason: 'co_follow',
    entry: { user, href: `/u/${user.handle}`, onToggleFollow: noop },
  };
}

/** An office, an account and a candidate, in that order. */
function mixedModule(): readonly SuggestionEntry[] {
  return [suggestedOffice(21), suggestedUser(22), suggestedPerson(23)];
}

it('office rows', () => {
  const people = mixedModule();
  const [first] = people;
  if (first?.kind !== 'office') throw new Error('not an office');
  const { office } = first.entry;
  const rows = suggestionRows(people, t);
  expect(rows.map((row) => row.kind)).toEqual(['office', 'user', 'person']);
  expect(rows[0]).toEqual({
    kind: 'office',
    id: office.id,
    image: null,
    illustration: illustrationFor(office.officeTypeId),
    name: 'Fixture Town Council, Fixture Second County',
    handle: null,
    line: 'Similar to your offices',
    href: `/office/${office.slug}`,
    following: false,
  });
  // An office can always be followed: the row leaves the default in place.
  expect(Object.hasOwn(rows[0] ?? {}, 'canFollow')).toBe(false);
  // The follow state is the entry's own, which the optimistic patch turns at once.
  expect(suggestionRows([suggestedOffice(24, true)], t)[0]?.following).toBe(true);
});

it('the module title', () => {
  const people = mixedModule();
  const peopleOnly = suggestionRows(
    people.filter((entry) => entry.kind !== 'office'),
    t,
  );
  expect(peopleOnly).toHaveLength(2);
  expect(suggestionsTitle(peopleOnly, 'feed', t)).toBe(t('cards:suggestions.label'));
  expect(suggestionsTitle(peopleOnly, 'aside', t)).toBe(t('feed:aside.people'));
  expect(suggestionsTitle(peopleOnly, 'feed', t)).toBe('People in your races');
  expect(suggestionsTitle(peopleOnly, 'aside', t)).toBe('People in your races');
  expect(suggestionsTitle([], 'aside', t)).toBe('People in your races');
  const mixed = suggestionRows(people, t);
  expect(suggestionsTitle(mixed, 'feed', t)).toBe('Suggested follows');
  expect(suggestionsTitle(mixed, 'aside', t)).toBe('Suggested follows');
});

it('the toggle of a row', () => {
  const [office, user] = mixedModule();
  if (office?.kind !== 'office' || user?.kind !== 'user') throw new Error('missing entries');
  const followUser = (): void => undefined;
  const followOffice = (): void => undefined;
  const closed = suggestedPerson(8, { canFollow: false });
  const people: SuggestionEntry[] = [
    {
      ...office,
      entry: {
        ...office.entry,
        actions: { ...office.entry.actions, onToggleFollow: followOffice },
      },
    },
    { ...user, entry: { ...user.entry, onToggleFollow: followUser } },
    closed,
  ];
  expect(suggestionToggle(people, 'user', user.entry.user.id)).toBe(followUser);
  expect(suggestionToggle(people, 'person', closed.entry.person.id)).toBeNull();
  expect(suggestionToggle(people, 'office', office.entry.office.id)).toBe(followOffice);
  expect(suggestionToggle(people, 'office', 'unknown')).toBeNull();
  // A row is found by its kind and its id together: an account's id names no office.
  expect(suggestionToggle(people, 'office', user.entry.user.id)).toBeNull();
  expect(suggestionToggle(people, 'user', office.entry.office.id)).toBeNull();
});
it('reads from a canvas whether it states the closing date', () => {
  const ctx = { now: new Date('2026-11-15T17:00:00Z'), locale: 'en' };
  const item = deadlineItem(0, fixtureFeedOffice(1));
  const [page] = feedCardCanvases(item, t, ctx, {
    stickerAllowed: false,
    photoHrefFor: () => null,
  });
  if (page === undefined) throw new Error('a deadline item draws one canvas');
  const due = item.election.filingDeadline;
  expect(canvasCloses(page, { ...item.office, filingDeadline: due }, 'en')).toBe('dateAndTime');
  // Another day than the one it counts to, and none at all.
  expect(
    canvasCloses(
      page,
      { ...item.office, filingDeadline: { date: '2027-06-30', time: null, timezone: null } },
      'en',
    ),
  ).toBeNull();
  expect(canvasCloses(page, { ...item.office, filingDeadline: null }, 'en')).toBeNull();
});

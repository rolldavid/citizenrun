import { illustrationFor } from '@citizenrun/cards';
import { createI18n, relativeAge } from '@citizenrun/shared';
import type {
  ActivityOfficeRef,
  ActivityPostRef,
  ActivityRoomRef,
  NotificationView,
  PersonSummary,
  TFunction,
  UserSummary,
} from '@citizenrun/shared';
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { activityHref, isShownInActivity } from '../view-models/activity.build';
import type { ActivityRow } from '../view-models/activity.types';

import { presentActivityRow } from './present-activity-row';
import type { ActivityRowCtx } from './present-activity-row';
import type { SentencePart } from './rich-sentence';

// The words are pure. The text a sentence is drawn in loads modules only a page or a phone can, and
// this project has neither; the words need none of them.
vi.mock('@/ui/components/text', () => ({ Text: (): null => null }));

const t = createI18n().getFixedT('en') as unknown as TFunction;
/** 10:00 on Friday 5 March 2027 in New York. */
const NOW = new Date('2027-03-05T15:00:00Z');
// No address to appeal to, as the build stands (OI-support-email).
const ctx: ActivityRowCtx = {
  locale: 'en',
  now: NOW,
  zone: 'America/New_York',
  supportEmail: null,
};
/** 09:04 the same morning in New York: 56 minutes before. */
const CREATED = '2027-03-05T14:04:00Z';

const AMES: UserSummary = {
  id: '01890000-0000-7000-8000-000000001751',
  handle: 'test_ames',
  name: 'Ames Fixture',
  avatar: null,
  claimedPerson: null,
  viewer: { following: false },
};

const BELL: UserSummary = {
  ...AMES,
  id: '01890000-0000-7000-8000-000000001752',
  handle: 'test_bell',
  name: 'Bell Fixture',
};

const CRUZ: UserSummary = {
  ...AMES,
  id: '01890000-0000-7000-8000-000000001753',
  handle: 'test_cruz',
  name: null,
};

const POST: ActivityPostRef = {
  id: '01890000-0000-7000-8000-000000001770',
  kind: 'post',
  thumb: null,
};

const COMMENT = {
  id: '01890000-0000-7000-8000-000000001771',
  postId: POST.id,
  excerpt: 'A fixture comment, kept short.',
};

const PARENT_COMMENT_ID = '01890000-0000-7000-8000-000000001772';
const ROOM_ID = '01890000-0000-7000-8000-000000001774';
const REPORT_ID = '01890000-0000-7000-8000-000000001773';

const TREASURER: ActivityOfficeRef = {
  id: '01890000-0000-7000-8000-000000001760',
  slug: 'fixture-county-treasurer',
  title: 'Fixture County Treasurer',
  jurisdictionName: 'Fixture County',
  officeTypeId: 'county-treasurer',
};

const DISCUSSION: ActivityRoomRef = {
  id: ROOM_ID,
  kind: 'discussion',
  name: null,
  subject: {
    kind: 'office',
    id: TREASURER.id,
    slug: TREASURER.slug,
    name: TREASURER.title,
    place: 'Fixture County',
  },
};
const NAMELESS_ROOM: ActivityRoomRef = { ...DISCUSSION, subject: null };

const COMMON = {
  id: '01890000-0000-7000-8000-000000001701',
  createdAt: CREATED,
  read: false,
  pinned: false,
  count: 1,
  actors: [],
  actorCount: 0,
} satisfies Partial<NotificationView>;

const DECLARED: NotificationView = {
  ...COMMON,
  actors: [AMES],
  actorCount: 1,
  type: 'public_declaration',
  office: TREASURER,
  declarationId: '01890000-0000-7000-8000-000000001801',
};

function reminder(
  closesOn: string,
  closesTime: string | null,
  timezone: string | null,
): NotificationView {
  return {
    ...COMMON,
    type: 'deadline_reminder',
    office: TREASURER,
    electionId: '01890000-0000-7000-8000-000000001790',
    declarationId: '01890000-0000-7000-8000-000000001791',
    days: 30,
    closesOn,
    closesTime,
    timezone,
  };
}

const CHANGED: NotificationView = {
  ...COMMON,
  pinned: true,
  type: 'deadline_changed',
  office: TREASURER,
  electionId: null,
  declarationId: '01890000-0000-7000-8000-000000001791',
  changedFields: ['closes_on'],
};

const EXPORT_READY: NotificationView = {
  ...COMMON,
  type: 'account_notice',
  notice: 'export_ready',
  subjectType: 'export',
  subjectId: '01890000-0000-7000-8000-000000001792',
};

/** An invented person a filing made, with no account behind the profile. */
const ORTIZ: PersonSummary = {
  id: '01890000-0000-7000-8000-000000001780',
  slug: 'fixture-candidate-ortiz',
  name: 'Fixture Candidate Ortiz',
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
const CANDIDACY_ID = '01890000-0000-7000-8000-000000001781';
const CLAIM_ID = '01890000-0000-7000-8000-000000001782';

const FILED: NotificationView = {
  ...COMMON,
  type: 'new_filing',
  office: TREASURER,
  person: ORTIZ,
  candidacyId: CANDIDACY_ID,
  electionDate: null,
};

const PROMPT: NotificationView = {
  ...COMMON,
  pinned: true,
  type: 'claim_prompt',
  office: TREASURER,
  person: ORTIZ,
  candidacyId: CANDIDACY_ID,
};

function decided(decision: 'approved' | 'rejected' | 'revoked'): NotificationView {
  return { ...COMMON, type: 'claim_decision', person: ORTIZ, claimId: CLAIM_ID, decision };
}

function rowOf(notification: NotificationView, onOpen: () => void = () => undefined): ActivityRow {
  return { notification, href: activityHref(notification), action: null, onOpen };
}

function onOpen(): void {
  // A row nobody opens.
}

/** A row about these people: the newest first, and `actorCount` of them in all. */
function by(
  actors: UserSummary[],
  actorCount = actors.length,
): Omit<typeof COMMON, 'actors'> & { actors: UserSummary[] } {
  return { ...COMMON, actors, actorCount, count: actorCount };
}

function notice(
  kind: Extract<NotificationView, { type: 'account_notice' }>['notice'],
  subjectType: Extract<NotificationView, { type: 'account_notice' }>['subjectType'],
): NotificationView {
  return { ...COMMON, type: 'account_notice', notice: kind, subjectType, subjectId: AMES.id };
}

/** The sentence of a row, as a screen reader says it. */
function said(notification: NotificationView, given: ActivityRowCtx = ctx): string | undefined {
  return presentActivityRow(rowOf(notification), t, given, 'day')?.accessibleText;
}

/** The parts of the sentence a row draws. */
function partsOf(text: unknown): readonly SentencePart[] {
  return (text as ReactElement<{ parts: readonly SentencePart[] }>).props.parts;
}

function strongOf(text: unknown): string[] {
  return partsOf(text)
    .filter((part) => part.strong)
    .map((part) => part.text);
}

function saidOf(text: unknown): string {
  return partsOf(text)
    .map((part) => part.text)
    .join('');
}

describe('presentActivityRow', () => {
  it('a declaration names the person and the office', () => {
    const onOpen = vi.fn();
    const props = presentActivityRow(rowOf(DECLARED, onOpen), t, ctx, 'day');
    expect(props?.accessibleText).toBe(
      "@test_ames says they're running for Fixture County Treasurer. Not verified.",
    );
    // The drawn sentence is the same one, with the two names and nothing else in the strong face.
    expect(saidOf(props?.text)).toBe(props?.accessibleText);
    expect(strongOf(props?.text)).toEqual(['@test_ames', 'Fixture County Treasurer']);
    expect(props?.leading).toEqual({
      kind: 'avatar',
      image: null,
      name: 'Ames Fixture',
      handle: 'test_ames',
    });
    expect(props?.href).toBe('/office/fixture-county-treasurer');
    expect(props?.followBack).toBeNull();
    expect(props?.onPress).toBe(onOpen);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('a declaration by someone with a photo shows it', () => {
    const avatar = {
      ...AMES.avatar,
      key: 'avatars/fixture-ames.jpg',
      url: 'https://media.example.test/a.jpg',
    };
    const withPhoto = {
      ...DECLARED,
      actors: [{ ...AMES, avatar }],
    } as NotificationView; // a fixture photo: only its key and its address are read
    const props = presentActivityRow(rowOf(withPhoto), t, ctx, 'day');
    expect(props?.leading).toEqual({
      kind: 'avatar',
      image: { key: 'avatars/fixture-ames.jpg', url: 'https://media.example.test/a.jpg' },
      name: 'Ames Fixture',
      handle: 'test_ames',
    });
  });

  it('a reminder carries its closing date', () => {
    // Closing in 30 days, with no time.
    const open = presentActivityRow(
      rowOf(reminder('2027-04-04', null, 'America/New_York')),
      t,
      ctx,
      'day',
    );
    expect(open?.accessibleText).toBe('Filing for Fixture County Treasurer closes Sun, Apr 4.');
    expect(saidOf(open?.text)).toBe(open?.accessibleText);
    expect(strongOf(open?.text)).toEqual(['Fixture County Treasurer']);
    expect(open?.leading.kind).toBe('office');
    expect(open?.href).toBe('/office/fixture-county-treasurer/run');

    // With a time: the office's own, with its zone named, never the device's.
    const timed = presentActivityRow(
      rowOf(reminder('2027-04-04', '17:00', 'America/Chicago')),
      t,
      ctx,
      'day',
    );
    expect(timed?.accessibleText).toBe(
      'Filing for Fixture County Treasurer closes Sun, Apr 4 at 5:00 pm Central.',
    );
    expect(strongOf(timed?.text)).toEqual(['Fixture County Treasurer']);

    // Closed two days ago.
    const closed = presentActivityRow(
      rowOf(reminder('2027-03-03', '17:00', 'America/New_York')),
      t,
      ctx,
      'day',
    );
    expect(closed?.accessibleText).toBe('Filing for Fixture County Treasurer closed Wed, Mar 3.');

    // Closing today is still open.
    const today = presentActivityRow(
      rowOf(reminder('2027-03-05', null, 'America/New_York')),
      t,
      ctx,
      'day',
    );
    expect(today?.accessibleText).toBe('Filing for Fixture County Treasurer closes Fri, Mar 5.');

    // A date in another year says its year.
    const nextYear = presentActivityRow(rowOf(reminder('2028-01-10', null, null)), t, ctx, 'day');
    expect(nextYear?.accessibleText).toBe(
      'Filing for Fixture County Treasurer closes Jan 10, 2028.',
    );

    // No sentence counts days: the row is read days after it was written.
    for (const row of [open, timed, closed, today, nextYear]) {
      expect(row?.accessibleText).not.toMatch(/\b\d+ days?\b/);
      expect(row?.accessibleText).not.toMatch(/\btoday\b/i);
      expect(row?.leading.kind).toBe('office');
    }
  });

  it('a reminder is open or closed by the day at the office, not on the device', () => {
    // 01:00 on 6 March in New York, and still 5 March in Los Angeles.
    const late = { ...ctx, now: new Date('2027-03-06T06:00:00Z') };
    const pacific = presentActivityRow(
      rowOf(reminder('2027-03-05', null, 'America/Los_Angeles')),
      t,
      late,
      'day',
    );
    expect(pacific?.accessibleText).toBe('Filing for Fixture County Treasurer closes Fri, Mar 5.');
    const eastern = presentActivityRow(
      rowOf(reminder('2027-03-05', null, 'America/New_York')),
      t,
      late,
      'day',
    );
    expect(eastern?.accessibleText).toBe('Filing for Fixture County Treasurer closed Fri, Mar 5.');
  });

  it('a reminder says closed from the closing minute at the office', () => {
    const said = (closesTime: string | null, now: string) =>
      presentActivityRow(
        rowOf(reminder('2027-03-05', closesTime, 'America/New_York')),
        t,
        { ...ctx, now: new Date(now) },
        'day',
      )?.accessibleText;
    const open = 'Filing for Fixture County Treasurer closes Fri, Mar 5';
    const closed = 'Filing for Fixture County Treasurer closed Fri, Mar 5.';
    // 17:00 in New York is 22:00 UTC.
    expect(said('17:00', '2027-03-05T21:59:00.000Z')).toBe(`${open} at 5:00 pm Eastern.`);
    expect(said('17:00', '2027-03-05T22:00:00.000Z')).toBe(closed);
    expect(said('17:00', '2027-03-06T00:00:00.000Z')).toBe(closed);
    expect(said(null, '2027-03-06T04:59:00.000Z')).toBe(`${open}.`);
  });

  it('a changed deadline is pinned with its age', () => {
    const props = presentActivityRow(rowOf(CHANGED), t, ctx, 'pinned');
    expect(props?.pinned).toBe(true);
    expect(props?.unread).toBe(true);
    // Every row says how long ago, a pinned one too.
    expect(props?.ageLabel).toBe(relativeAge(CREATED, NOW, 'en', t));
    expect(props?.accessibleText).toBe(
      'The filing details for Fixture County Treasurer changed. Check your run plan.',
    );
    expect(strongOf(props?.text)).toEqual(['Fixture County Treasurer']);
    expect(props?.leading.kind).toBe('office');
    expect(props?.href).toBe('/office/fixture-county-treasurer/run');
  });

  it('the end of a government gives its day and names no source', () => {
    const ends = (
      endsOn: string,
      over: Partial<Extract<NotificationView, { type: 'government_ends' }>> = {},
    ): NotificationView => ({
      ...COMMON,
      pinned: true,
      type: 'government_ends',
      office: TREASURER,
      declarationId: '01890000-0000-7000-8000-000000001791',
      endsOn,
      timezone: 'America/New_York',
      sourceUrl: 'https://www.laws.example.test/orders/2027-12',
      ...over,
    });
    const props = presentActivityRow(rowOf(ends('2027-12-31')), t, ctx, 'pinned');
    expect(saidOf(props?.text)).toBe(
      'The government of Fixture County Treasurer ends on Dec 31, 2027.',
    );
    expect(props?.note).toBeUndefined();
    expect(props?.accessibleText).toBe(saidOf(props?.text));
    expect(strongOf(props?.text)).toEqual(['Fixture County Treasurer']);
    expect(props?.leading.kind).toBe('office');
    expect(props?.href).toBe('/office/fixture-county-treasurer/run');
    // Ended from its last day on, by the day at the office.
    const late = { ...ctx, now: new Date('2027-03-06T06:00:00Z') };
    expect(said(ends('2027-03-06'), late)).toContain('ended on Mar 6, 2027.');
    expect(said(ends('2027-03-06', { timezone: 'America/Los_Angeles' }), late)).toContain(
      'ends on Mar 6, 2027.',
    );
  });

  it('a registration names the person and the office', () => {
    const props = presentActivityRow(
      rowOf({
        ...COMMON,
        type: 'new_registration',
        office: TREASURER,
        person: ORTIZ,
        candidacyId: CANDIDACY_ID,
        electionDate: null,
      }),
      t,
      ctx,
      'day',
    );
    expect(props?.accessibleText).toBe(
      'Fixture Candidate Ortiz registered to run for Fixture County Treasurer.',
    );
    expect(strongOf(props?.text)).toEqual(['Fixture Candidate Ortiz', 'Fixture County Treasurer']);
    expect(props?.leading.kind).toBe('office');
    expect(props?.href).toBe('/c/fixture-candidate-ortiz');
  });

  it('a vote says how the holder voted, on what, and on which day', () => {
    const voted = (
      option: string,
      over: Partial<Extract<NotificationView, { type: 'new_vote' }>> = {},
    ): NotificationView => ({
      ...COMMON,
      type: 'new_vote',
      office: TREASURER,
      person: ORTIZ,
      voteDate: '2027-03-01',
      rollCallCount: 1,
      issueIds: ['rent-housing'],
      vote: {
        measureNumber: 'H.R. 7',
        measureTitle: 'A fixture measure',
        voteBasis: 'named',
        option,
        itemUrl: 'https://www.rolls.example.test/2027/7',
      },
      ...over,
    });
    const props = presentActivityRow(rowOf(voted('no')), t, ctx, 'day');
    expect(saidOf(props?.text)).toBe(
      'Fixture Candidate Ortiz voted no on H.R. 7 "A fixture measure".',
    );
    expect(props?.note).toBe('Fixture County Treasurer. Vote of Mar 1, 2027.');
    expect(strongOf(props?.text)).toEqual(['Fixture Candidate Ortiz']);
    expect(props?.leading.kind).toBe('office');
    expect(props?.href).toBe('/c/fixture-candidate-ortiz/record');
    const says = {
      yes: 'voted yes on',
      present: 'voted present on',
      abstain: 'abstained on',
      absent: 'was absent from the vote on',
      excused: 'was excused from the vote on',
      not_voting: 'did not vote on',
    } as const;
    for (const [option, words] of Object.entries(says)) {
      expect(said(voted(option)), option).toContain(
        `Fixture Candidate Ortiz ${words} H.R. 7 "A fixture measure".`,
      );
    }
    // An option this build has no sentence for is given as the record has it.
    expect(said(voted('paired_yes'))).toContain('is recorded as "paired yes" on H.R. 7');
    // The day is the newest vote's, so a row of several votes names no day beside the one it shows.
    expect(said(voted('yes', { rollCallCount: 3 }))).toMatch(/2 more new votes\.$/);
    expect(said(voted('yes', { rollCallCount: 2 }))).toMatch(/1 more new vote\.$/);
    // No sentence without the vote, as while it is held.
    expect(presentActivityRow(rowOf(voted('no', { vote: null })), t, ctx, 'day')).toBeNull();
  });

  it('a long measure title is cut', () => {
    const props = presentActivityRow(
      rowOf({
        ...COMMON,
        type: 'new_vote',
        office: TREASURER,
        person: ORTIZ,
        voteDate: '2027-03-01',
        rollCallCount: 1,
        issueIds: [],
        vote: {
          measureNumber: 'H.R. 7',
          measureTitle: 'A long fixture title. '.repeat(20),
          voteBasis: 'named',
          option: 'yes',
          itemUrl: 'https://rolls.example.test/2027/7',
        },
      }),
      t,
      ctx,
      'day',
    );
    expect(saidOf(props?.text).length).toBeLessThan(200);
    expect(saidOf(props?.text)).toContain('…"');
  });

  it('a money report gives the total and its day', () => {
    const raised = (
      over: Partial<Extract<NotificationView, { type: 'new_money' }>> = {},
    ): NotificationView => ({
      ...COMMON,
      type: 'new_money',
      office: TREASURER,
      person: ORTIZ,
      scope: 'federal',
      cycle: 2026,
      totalReceiptsCents: 4_321_049,
      asOf: '2026-09-30',
      before: null,
      sourceUrl: 'https://www.filings.example.test/6',
      ...over,
    });
    const props = presentActivityRow(rowOf(raised()), t, ctx, 'day');
    expect(saidOf(props?.text)).toBe(
      'Fixture Candidate Ortiz has raised $43,210 in 2025-26, as of Sep 30, 2026.',
    );
    expect(props?.note).toBe('Fixture County Treasurer.');
    expect(props?.leading.kind).toBe('office');
    expect(props?.href).toBe('/c/fixture-candidate-ortiz/funding');
    // The total before the newest report stands with its own day.
    const before = { totalReceiptsCents: 3_000_000, asOf: '2026-06-30' };
    expect(said(raised({ before }))).toContain(
      'as of Sep 30, 2026. It was $30,000 as of Jun 30, 2026. Fixture County Treasurer.',
    );
    // In the part of the row that is drawn whole.
    expect(presentActivityRow(rowOf(raised({ before })), t, ctx, 'day')?.note).toMatch(
      /^It was \$30,000 as of Jun 30, 2026\./,
    );
    // The newest person is named, and the others of the office are counted.
    expect(said(raised({ count: 3 }))).toMatch(/2 more people with new reports for this office\.$/);
    // A report that states no last day: the total and its period, and no day.
    expect(said(raised({ asOf: null }))).toBe(
      'Fixture Candidate Ortiz has raised $43,210 in 2025-26. Fixture County Treasurer.',
    );
    expect(
      presentActivityRow(rowOf(raised({ totalReceiptsCents: null })), t, ctx, 'day'),
    ).toBeNull();
  });

  it('results say the election, and no count of votes', () => {
    const results: NotificationView = {
      ...COMMON,
      type: 'result_certified',
      office: TREASURER,
      person: null,
      electionDate: '2026-11-03',
      officeCount: 1,
      sourceUrl: 'https://www.results.example.test/2026',
    };
    const props = presentActivityRow(rowOf(results), t, ctx, 'day');
    expect(saidOf(props?.text)).toBe('Results are certified: Fixture County Treasurer.');
    expect(strongOf(props?.text)).toEqual(['Fixture County Treasurer']);
    expect(props?.note).toBe('Election of Nov 3, 2026.');
    expect(props?.leading.kind).toBe('office');
    expect(props?.href).toBe(`/office/${TREASURER.slug}?section=results`);
  });

  it('a new holder is named with the office and the first day', () => {
    const taken: Extract<NotificationView, { type: 'holder_changed' }> = {
      ...COMMON,
      type: 'holder_changed',
      office: TREASURER,
      person: ORTIZ,
      since: '2027-01-04',
      moreCount: 0,
      officeCount: 1,
      sourceUrl: 'https://council.example.test/members',
    };
    const props = presentActivityRow(rowOf(taken), t, ctx, 'day');
    // The office stands in the note, where a long name cannot push it out of the row.
    expect(saidOf(props?.text)).toBe('Fixture Candidate Ortiz is new in office.');
    expect(strongOf(props?.text)).toEqual(['Fixture Candidate Ortiz']);
    expect(props?.note).toBe('Fixture County Treasurer. In office since Jan 4, 2027.');
    expect(props?.href).toBe(`/office/${TREASURER.slug}`);
    expect(said({ ...taken, moreCount: 2 })).toContain(
      'Fixture Candidate Ortiz and 2 more people are new in office. Fixture County Treasurer.',
    );
    // A day that is not on file any more is not said.
    expect(
      presentActivityRow(rowOf({ ...taken, since: null, sourceUrl: null }), t, ctx, 'day')?.note,
    ).toBe('Fixture County Treasurer.');
  });

  it('a row for many offices says how many and names the newest', () => {
    const many = { office: TREASURER, officeCount: 12, sourceUrl: 'https://a.example.test/1' };
    const results = presentActivityRow(
      rowOf({
        ...COMMON,
        ...many,
        type: 'result_certified',
        person: null,
        electionDate: '2026-11-03',
      }),
      t,
      ctx,
      'day',
    );
    expect(saidOf(results?.text)).toBe('Certified results for 12 offices.');
    expect(results?.note).toBe('Among them: Fixture County Treasurer.');
    const holders = presentActivityRow(
      rowOf({
        ...COMMON,
        ...many,
        type: 'holder_changed',
        person: ORTIZ,
        since: '2027-01-04',
        moreCount: 0,
      }),
      t,
      ctx,
      'day',
    );
    expect(saidOf(holders?.text)).toBe('New people in 12 offices.');
    expect(holders?.note).toBe('Among them: Fixture County Treasurer.');
  });

  it('a read pinned row under its day is drawn in the ordinary form', () => {
    const read = { ...CHANGED, read: true } satisfies NotificationView;
    expect(read.pinned).toBe(true);
    const props = presentActivityRow(rowOf(read), t, ctx, 'day');
    expect(props?.pinned).toBe(false);
    expect(props?.ageLabel).toBe(relativeAge(CREATED, NOW, 'en', t));
    expect(props?.unread).toBe(false);
    // The place decides alone: a row with no stored flag is pinned where the pinned list holds it.
    expect(presentActivityRow(rowOf(DECLARED), t, ctx, 'pinned')?.pinned).toBe(true);
  });

  it('ages come from relativeAge', () => {
    const at = (createdAt: string, given: ActivityRowCtx = ctx): string | undefined =>
      presentActivityRow(rowOf({ ...DECLARED, createdAt }), t, given, 'day')?.ageLabel;
    for (const createdAt of [
      '2027-03-05T14:59:40Z',
      CREATED,
      '2027-03-05T09:00:00Z',
      '2027-03-02T15:00:00Z',
      '2027-02-12T15:00:00Z',
      '2026-11-27T15:00:00Z',
    ]) {
      expect(at(createdAt), createdAt).toBe(relativeAge(createdAt, NOW, 'en', t));
    }
    expect(at('2027-03-05T14:59:40Z')).toBe('now');
    expect(at(CREATED)).toBe('56m');
    expect(at('2027-03-05T09:00:00Z')).toBe('6h');
    expect(at('2027-03-02T15:00:00Z')).toBe('3d');
    expect(at('2027-02-12T15:00:00Z')).toBe('3w');
    // An age is the same on every device's clock, and no row says a time of day.
    expect(at(CREATED, { ...ctx, zone: 'America/Los_Angeles' })).toBe('56m');
    expect(at(CREATED)).not.toMatch(/\d:\d\d/);
  });

  it('the notices of the feed are left out', () => {
    const feed: NotificationView[] = [
      { ...by([BELL]), type: 'like', post: POST },
      { ...by([BELL]), type: 'comment', post: POST, comment: COMMENT },
      {
        ...by([BELL]),
        type: 'reply',
        post: POST,
        comment: COMMENT,
        parentCommentId: PARENT_COMMENT_ID,
      },
      { ...by([BELL, CRUZ], 3), type: 'repost', post: POST },
      { ...by([BELL]), type: 'tag', post: POST },
      notice('post_failed', 'post'),
    ];
    for (const n of feed) {
      const row: ActivityRow = { notification: n, href: null, action: null, onOpen };
      expect(presentActivityRow(row, t, ctx, 'day'), n.type).toBeNull();
      expect(isShownInActivity(n), n.type).toBe(false);
    }
  });

  it('a grouped row shows two people and counts the others', () => {
    const three = presentActivityRow(
      rowOf({ ...by([BELL, CRUZ], 3), type: 'follow' }),
      t,
      ctx,
      'day',
    );
    expect(three?.accessibleText).toBe('@test_bell and 2 other people followed you.');
    expect(saidOf(three?.text)).toBe(three?.accessibleText);
    expect(strongOf(three?.text)).toEqual(['@test_bell']);
    expect(three?.leading).toEqual({
      kind: 'avatars',
      people: [
        { kind: 'avatar', image: null, name: 'Bell Fixture', handle: 'test_bell' },
        { kind: 'avatar', image: null, name: null, handle: 'test_cruz' },
      ],
    });
    // Two people: the one named and one other.
    expect(said({ ...by([BELL, CRUZ]), type: 'follow' })).toBe(
      '@test_bell and 1 other person followed you.',
    );
    // A group whose second person cannot be shown still counts everyone, behind one face.
    const alone = presentActivityRow(rowOf({ ...by([BELL], 4), type: 'follow' }), t, ctx, 'day');
    expect(alone?.leading.kind).toBe('avatar');
    expect(alone?.accessibleText).toBe('@test_bell and 3 other people followed you.');
  });

  it('a count of a thousand and more is grouped, in the sentence and in the name', () => {
    const row = presentActivityRow(
      rowOf({ ...by([BELL, CRUZ], 1_234_567), type: 'follow' }),
      t,
      ctx,
      'day',
    );
    expect(row?.accessibleText).toBe('@test_bell and 1,234,566 other people followed you.');
  });

  it('a single new follower can be followed back', () => {
    const onToggle = vi.fn();
    const action = { kind: 'follow', following: false, onToggle } as const;
    const row: ActivityRow = { ...rowOf({ ...by([BELL]), type: 'follow' }), action };
    const props = presentActivityRow(row, t, ctx, 'day');
    expect(props?.accessibleText).toBe('@test_bell followed you.');
    expect(strongOf(props?.text)).toEqual(['@test_bell']);
    expect(props?.href).toBe('/u/test_bell');
    // The button is named by the follower, and stamps once for each of its presses.
    expect(props?.followBack).toEqual({
      following: false,
      onToggle,
      subject: 'Bell Fixture',
      itemKey: `user:${BELL.id}`,
    });
    expect(onToggle).not.toHaveBeenCalled();
    // A follower with no name is named by the handle.
    const unnamed = presentActivityRow(
      { ...rowOf({ ...by([CRUZ]), type: 'follow' }), action },
      t,
      ctx,
      'day',
    );
    expect(unnamed?.followBack?.subject).toBe('@test_cruz');
    // Several followers in one row have no one button.
    const grouped = presentActivityRow(
      rowOf({ ...by([BELL, CRUZ], 3), type: 'follow' }),
      t,
      ctx,
      'day',
    );
    expect(grouped?.accessibleText).toBe('@test_bell and 2 other people followed you.');
    expect(grouped?.followBack).toBeNull();
  });

  it('a report outcome says what was decided', () => {
    const actioned = presentActivityRow(
      rowOf({ ...COMMON, type: 'report_outcome', reportId: REPORT_ID, outcome: 'actioned' }),
      t,
      ctx,
      'day',
    );
    expect(actioned?.leading).toEqual({ kind: 'icon', icon: 'report' });
    expect(actioned?.accessibleText).toBe(
      'Thanks for your report. We took action on the content or the account.',
    );
    expect(strongOf(actioned?.text)).toEqual([]);
    expect(
      said({ ...COMMON, type: 'report_outcome', reportId: REPORT_ID, outcome: 'dismissed' }),
    ).toBe('Thanks for your report. We reviewed it and found no break of the content policy.');
  });

  it('an account notice says what happened', () => {
    expect(said(notice('restored', 'user'))).toBe('Your account has been restored.');
    expect(said(notice('content_removed', 'post'))).toBe(
      'We removed your post because it broke the content policy.',
    );
    expect(said(notice('content_removed', 'comment'))).toBe(
      'We removed your comment because it broke the content policy.',
    );
    expect(said(notice('content_removed', 'declaration'))).toBe(
      'We hid your public declaration from the office page.',
    );
    expect(said(notice('profile_reset', 'user'))).toBe(
      'We removed part of your profile because it broke the content policy. Check your profile.',
    );
    for (const kind of ['restored', 'profile_reset'] as const) {
      const props = presentActivityRow(rowOf(notice(kind, 'user')), t, ctx, 'day');
      expect(props?.leading).toEqual({ kind: 'icon', icon: 'info' });
      expect(strongOf(props?.text)).toEqual([]);
    }
  });

  it('a change of the ways to sign in says so', () => {
    for (const [kind, sentence] of [
      ['way_in_added', 'A way to sign in was added to your account.'],
      ['way_in_removed', 'A way to sign in was removed from your account.'],
    ] as const) {
      const row = rowOf(notice(kind, 'user'));
      expect(presentActivityRow(row, t, ctx, 'day')?.accessibleText).toBe(sentence);
    }
  });

  it('a sanction in a chat says what it means and where to appeal, when there is an address', () => {
    const withAddress = { ...ctx, supportEmail: 'help@example.org' };
    for (const [kind, sentence] of [
      ['chat_removed', 'You can no longer take part in one of your chats.'],
      ['chat_read_only', 'You can no longer write in one of your chats.'],
    ] as const) {
      const row = rowOf(notice(kind, 'room'));
      expect(
        presentActivityRow(row, t, { ...ctx, supportEmail: null }, 'day')?.accessibleText,
      ).toBe(sentence);
      expect(presentActivityRow(row, t, withAddress, 'day')?.accessibleText).toBe(
        `${sentence} To appeal, email help@example.org.`,
      );
    }
  });

  it('a suspended notice without a support address reads the banner sentence', () => {
    const props = presentActivityRow(rowOf(notice('suspended', 'user')), t, ctx, 'day');
    expect(props?.accessibleText).toBe(
      'Your account is suspended. You can read, but you cannot write.',
    );
    expect(props?.accessibleText).toBe(t('system:suspended.banner'));
    expect(saidOf(props?.text)).toBe(props?.accessibleText);
    expect(props?.leading).toEqual({ kind: 'icon', icon: 'info' });
    // Nothing in it says where to appeal, and no slot is left open.
    expect(props?.accessibleText).not.toMatch(/email|appeal|@|\{\{/i);
    // An empty address is no address.
    expect(said(notice('suspended', 'user'), { ...ctx, supportEmail: '' })).toBe(
      props?.accessibleText,
    );
    // With an address the row says where to appeal. The row carries no reason, so it gives none.
    expect(said(notice('suspended', 'user'), { ...ctx, supportEmail: 'help@example.test' })).toBe(
      'Your account is suspended. To appeal, email help@example.test.',
    );
  });

  it('an export notice', () => {
    const props = presentActivityRow(rowOf(EXPORT_READY), t, ctx, 'day');
    expect(props?.leading).toEqual({ kind: 'icon', icon: 'info' });
    expect(props?.accessibleText).toBe(
      'Your data export is ready. Download it from Settings within 24 hours.',
    );
    expect(strongOf(props?.text)).toEqual([]);
    expect(saidOf(props?.text)).toBe(props?.accessibleText);
    expect(props?.href).toBe('/settings');
  });

  it('unread and read', () => {
    expect(presentActivityRow(rowOf(DECLARED), t, ctx, 'day')?.unread).toBe(true);
    expect(presentActivityRow(rowOf({ ...DECLARED, read: true }), t, ctx, 'day')?.unread).toBe(
      false,
    );
  });

  it('words a new filing', () => {
    const props = presentActivityRow(rowOf(FILED), t, ctx, 'day');
    expect(props?.accessibleText).toBe(
      'Fixture Candidate Ortiz filed for Fixture County Treasurer.',
    );
    expect(saidOf(props?.text)).toBe(props?.accessibleText);
    expect(strongOf(props?.text)).toEqual(['Fixture Candidate Ortiz', 'Fixture County Treasurer']);
    // The office's own drawing stands before the sentence.
    expect(typeof illustrationFor('county-treasurer')).toBe('string');
    expect(props?.leading).toEqual({
      kind: 'office',
      illustration: illustrationFor('county-treasurer'),
    });
    expect(props?.href).toBe('/c/fixture-candidate-ortiz');
    expect(props?.ageLabel).toBe(relativeAge(CREATED, NOW, 'en', t));
    // Nothing is offered beside it, and it says no more than who filed.
    expect(props?.claim).toBeNull();
    expect(props?.followBack).toBeNull();
    expect(props?.accessibleText).not.toMatch(/just/);
  });

  it('words a claim prompt', () => {
    const onPress = vi.fn();
    const row: ActivityRow = {
      ...rowOf(PROMPT),
      action: { kind: 'claim', status: 'idle', onPress },
    };
    // Unread, in the list of pinned rows: the notice form, with the action the row carries.
    const pinned = presentActivityRow(row, t, ctx, 'pinned');
    expect(pinned?.accessibleText).toBe('Someone filed for Fixture County Treasurer. Is this you?');
    expect(saidOf(pinned?.text)).toBe(pinned?.accessibleText);
    expect(strongOf(pinned?.text)).toEqual(['Fixture County Treasurer']);
    expect(pinned?.pinned).toBe(true);
    expect(pinned?.claim).toEqual({ status: 'idle', onPress });
    expect(pinned?.href).toBe('/c/fixture-candidate-ortiz');
    // Opened, it arrives under its day: an ordinary row with the office's tile and the same action.
    const opened = presentActivityRow(
      { ...row, notification: { ...PROMPT, read: true } },
      t,
      ctx,
      'day',
    );
    expect(opened?.pinned).toBe(false);
    expect(opened?.unread).toBe(false);
    expect(opened?.leading).toEqual({
      kind: 'office',
      illustration: illustrationFor('county-treasurer'),
    });
    expect(opened?.claim).toEqual({ status: 'idle', onPress });
    // A claim already sent says so, and a profile that cannot be claimed offers nothing.
    const sent = presentActivityRow(
      { ...row, action: { kind: 'claim', status: 'sent', onPress } },
      t,
      ctx,
      'pinned',
    );
    expect(sent?.claim?.status).toBe('sent');
    expect(presentActivityRow(rowOf(PROMPT), t, ctx, 'pinned')?.claim).toBeNull();
    // Presenting a row presses nothing.
    expect(onPress).not.toHaveBeenCalled();
  });

  it('words each claim decision', () => {
    const sentences = {
      approved: 'Your claim to the profile of Fixture Candidate Ortiz was approved.',
      rejected: 'Your claim to the profile of Fixture Candidate Ortiz was not approved.',
      revoked: 'Your claim to the profile of Fixture Candidate Ortiz was withdrawn by an admin.',
    } as const;
    for (const decision of ['approved', 'rejected', 'revoked'] as const) {
      const props = presentActivityRow(rowOf(decided(decision)), t, ctx, 'day');
      expect(props?.accessibleText, decision).toBe(sentences[decision]);
      expect(saidOf(props?.text), decision).toBe(sentences[decision]);
      expect(strongOf(props?.text), decision).toEqual(['Fixture Candidate Ortiz']);
      expect(props?.leading, decision).toEqual({ kind: 'icon', icon: 'check' });
      expect(props?.href, decision).toBe('/c/fixture-candidate-ortiz');
      expect(props?.claim, decision).toBeNull();
    }
    // A decision this build does not know is not drawn.
    const unknown = { ...decided('approved'), decision: 'future_decision' };
    expect(
      presentActivityRow(rowOf(unknown as unknown as NotificationView), t, ctx, 'day'),
    ).toBeNull();
  });

  it('words a single and a grouped help offer', () => {
    const one = presentActivityRow(rowOf({ ...by([AMES]), type: 'help_offer' }), t, ctx, 'day');
    expect(one?.accessibleText).toBe('@test_ames offered to help your campaign.');
    expect(saidOf(one?.text)).toBe(one?.accessibleText);
    expect(strongOf(one?.text)).toEqual(['@test_ames']);
    expect(one?.leading).toEqual({
      kind: 'avatar',
      image: null,
      name: 'Ames Fixture',
      handle: 'test_ames',
    });
    expect(one?.href).toBe('/u/test_ames');
    const three = presentActivityRow(
      rowOf({ ...by([AMES, BELL, CRUZ]), type: 'help_offer' }),
      t,
      ctx,
      'day',
    );
    expect(three?.accessibleText).toBe(
      '@test_ames and 2 other people offered to help your campaign.',
    );
    expect(saidOf(three?.text)).toBe(three?.accessibleText);
    expect(strongOf(three?.text)).toEqual(['@test_ames']);
    // Two faces stand for the three.
    expect(three?.leading).toEqual({
      kind: 'avatars',
      people: [
        { kind: 'avatar', image: null, name: 'Ames Fixture', handle: 'test_ames' },
        { kind: 'avatar', image: null, name: 'Bell Fixture', handle: 'test_bell' },
      ],
    });
    expect(said({ ...by([AMES, BELL]), type: 'help_offer' })).toBe(
      '@test_ames and 1 other person offered to help your campaign.',
    );
    // An offer whose people are all gone has nobody to name.
    expect(presentActivityRow(rowOf({ ...by([]), type: 'help_offer' }), t, ctx, 'day')).toBeNull();
  });

  it('words the links notices without a name', () => {
    const sentences = {
      links_approved: 'The new links on your candidate profile are live.',
      links_rejected:
        'The links you sent for your candidate profile were not approved. The earlier links stay.',
    } as const;
    for (const kind of ['links_approved', 'links_rejected'] as const) {
      const about: NotificationView = {
        ...COMMON,
        type: 'account_notice',
        notice: kind,
        subjectType: 'person',
        subjectId: ORTIZ.id,
      };
      const props = presentActivityRow(rowOf(about), t, ctx, 'day');
      expect(props?.accessibleText, kind).toBe(sentences[kind]);
      expect(saidOf(props?.text), kind).toBe(sentences[kind]);
      // The row carries no person, so nothing in it is a name and no slot is left open.
      expect(strongOf(props?.text), kind).toEqual([]);
      expect(props?.accessibleText, kind).not.toMatch(/\{\{|Ortiz/);
      expect(props?.leading, kind).toEqual({ kind: 'icon', icon: 'info' });
      expect(props?.href, kind).toBe(`/c/${ORTIZ.id}`);
    }
  });

  it('drops a type it does not know', () => {
    const future = { ...COMMON, type: 'future_type' };
    expect(
      presentActivityRow(
        { notification: future as unknown as NotificationView, href: null, action: null, onOpen },
        t,
        ctx,
        'day',
      ),
    ).toBeNull();
    // A kind the list knows and this screen has no sentence for is not drawn either.
    expect(
      presentActivityRow(
        {
          notification: { ...COMMON, type: 'admin_alert' } as unknown as NotificationView,
          href: null,
          action: null,
          onOpen,
        },
        t,
        ctx,
        'day',
      ),
    ).toBeNull();
  });

  it('a kind this build does not draw', () => {
    // The removal of something that is not a post, a comment or a declaration has no sentence.
    expect(presentActivityRow(rowOf(notice('content_removed', 'user')), t, ctx, 'day')).toBeNull();
    // A declaration whose declarer is gone has nobody to name.
    expect(
      presentActivityRow(rowOf({ ...DECLARED, actors: [], actorCount: 0 }), t, ctx, 'day'),
    ).toBeNull();
  });

  it('a name that holds a marker is still one name', () => {
    const marked: NotificationView = {
      ...DECLARED,
      office: { ...TREASURER, title: 'Fixture\uE001 County\uE000 Treasurer' },
    };
    const props = presentActivityRow(rowOf(marked), t, ctx, 'day');
    expect(strongOf(props?.text)).toEqual(['@test_ames', 'Fixture County Treasurer']);
    expect(saidOf(props?.text)).not.toMatch(/[\uE000\uE001]/);
  });

  it('says what a list changed about a candidate, and for which election', () => {
    type News = Extract<NotificationView, { type: 'candidacy_changed' }>['news'];
    const changed = (news: News, electionDate: string | null = '2027-11-02'): NotificationView => ({
      ...COMMON,
      type: 'candidacy_changed',
      office: TREASURER,
      person: ORTIZ,
      candidacyId: CANDIDACY_ID,
      news,
      electionDate,
    });
    const sentences = {
      qualified: 'Fixture Candidate Ortiz qualified as a candidate for Fixture County Treasurer.',
      on_ballot: 'Fixture Candidate Ortiz is on the ballot for Fixture County Treasurer.',
      advanced: 'Fixture Candidate Ortiz advanced in the race for Fixture County Treasurer.',
      withdrawn: 'Fixture Candidate Ortiz is no longer running for Fixture County Treasurer.',
      disqualified:
        'Fixture Candidate Ortiz was disqualified from the race for Fixture County Treasurer.',
      again: 'Fixture Candidate Ortiz is a candidate for Fixture County Treasurer again.',
    } as const satisfies Record<News, string>;
    for (const news of Object.keys(sentences) as News[]) {
      const props = presentActivityRow(rowOf(changed(news)), t, ctx, 'day');
      expect(saidOf(props?.text), news).toBe(sentences[news]);
      expect(strongOf(props?.text), news).toEqual([
        'Fixture Candidate Ortiz',
        'Fixture County Treasurer',
      ]);
      expect(props?.note, news).toBe('Election of Nov 2, 2027.');
      expect(props?.accessibleText, news).toBe(`${sentences[news]} Election of Nov 2, 2027.`);
      expect(props?.leading, news).toEqual({
        kind: 'office',
        illustration: illustrationFor('county-treasurer'),
      });
      expect(props?.href, news).toBe('/c/fixture-candidate-ortiz');
    }
    // An election with no day on file is not named.
    const dayless = presentActivityRow(rowOf(changed('withdrawn', null)), t, ctx, 'day');
    expect(dayless?.accessibleText).toBe(sentences.withdrawn);
    // News this build does not know is not drawn.
    const later = { ...changed('withdrawn'), news: 'future_news' } as unknown as NotificationView;
    expect(presentActivityRow(rowOf(later), t, ctx, 'day')).toBeNull();
  });

  it('a filing and a registration say for which election', () => {
    const filed = { ...FILED, electionDate: '2027-11-02' } as NotificationView;
    expect(said(filed)).toBe(
      'Fixture Candidate Ortiz filed for Fixture County Treasurer. Election of Nov 2, 2027.',
    );
  });

  it('results name the candidate the reader follows', () => {
    const results: NotificationView = {
      ...COMMON,
      type: 'result_certified',
      office: TREASURER,
      person: ORTIZ,
      electionDate: '2026-11-03',
      officeCount: 1,
      sourceUrl: null,
    };
    expect(presentActivityRow(rowOf(results), t, ctx, 'day')?.note).toBe(
      'Fixture Candidate Ortiz was in this race. Election of Nov 3, 2026.',
    );
  });

  it('words a new chat, an invitation, added discussions and answers', () => {
    const chat = presentActivityRow(
      rowOf({ ...by([BELL]), type: 'new_chat', conversationId: ROOM_ID }),
      t,
      ctx,
      'day',
    );
    expect(chat?.accessibleText).toBe('New chat with @test_bell.');
    expect(chat?.leading.kind).toBe('avatar');
    expect(chat?.href).toBe(`/messages/${ROOM_ID}`);

    const invited = presentActivityRow(
      rowOf({
        ...by([BELL]),
        type: 'group_invited',
        invitationId: ROOM_ID,
        groupName: 'Fixture Neighbors',
      }),
      t,
      ctx,
      'day',
    );
    expect(invited?.accessibleText).toBe('@test_bell invited you to Fixture Neighbors.');
    expect(strongOf(invited?.text)).toEqual(['@test_bell', 'Fixture Neighbors']);
    expect(invited?.href).toBe('/chats/requests');

    const added: NotificationView = {
      ...COMMON,
      type: 'discussion_added',
      room: DISCUSSION,
      discussionCount: 1,
    };
    const one = presentActivityRow(rowOf(added), t, ctx, 'day');
    expect(one?.accessibleText).toBe('Fixture County Treasurer was added to your chats.');
    expect(one?.leading).toEqual({ kind: 'icon', icon: 'chats' });
    expect(one?.href).toBe(`/chats/discussion/${ROOM_ID}`);
    const several = presentActivityRow(rowOf({ ...added, discussionCount: 3 }), t, ctx, 'day');
    expect(several?.accessibleText).toBe('3 discussions were added to your chats.');
    expect(several?.href).toBe('/chats');

    const reply: NotificationView = {
      ...by([BELL]),
      type: 'room_reply',
      room: DISCUSSION,
      messageId: ROOM_ID,
      position: 7,
    };
    expect(said(reply)).toBe('@test_bell replied to you in Fixture County Treasurer.');
    expect(activityHref(reply)).toBe(`/chats/discussion/${ROOM_ID}`);
    const group = { id: ROOM_ID, kind: 'group', name: 'Fixture Neighbors', subject: null } as const;
    expect(said({ ...reply, ...by([BELL, CRUZ], 3), room: group })).toBe(
      '@test_bell and 2 other people replied to you in Fixture Neighbors.',
    );
  });

  it('a row about a chat with nobody or nothing to name is left out', () => {
    const gone: NotificationView[] = [
      { ...by([]), type: 'new_chat', conversationId: ROOM_ID },
      { ...by([]), type: 'group_invited', invitationId: ROOM_ID, groupName: 'Fixture' },
      {
        ...by([]),
        type: 'room_reply',
        room: DISCUSSION,
        messageId: ROOM_ID,
        position: 1,
      },
      { ...COMMON, type: 'discussion_added', room: NAMELESS_ROOM, discussionCount: 1 },
      {
        ...by([BELL]),
        type: 'room_reply',
        room: NAMELESS_ROOM,
        messageId: ROOM_ID,
        position: 1,
      },
    ];
    for (const n of gone) {
      expect(presentActivityRow(rowOf(n), t, ctx, 'day'), n.type).toBeNull();
      expect(isShownInActivity(n), n.type).toBe(false);
    }
  });

  it('no row names a source', () => {
    for (const n of [FILED, DECLARED, CHANGED, PROMPT]) {
      expect(said(n)).not.toMatch(/source|confirm|checked/i);
    }
  });
});

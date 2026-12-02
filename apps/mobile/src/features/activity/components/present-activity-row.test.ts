import { createI18n } from '@citizenrun/shared';
import type {
  ActivityOfficeRef,
  NotificationView,
  TFunction,
  UserSummary,
} from '@citizenrun/shared';
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { activityHref } from '../view-models/activity.build';
import type { ActivityRow } from '../view-models/activity.types';

import { presentActivityRow } from './present-activity-row';
import type { SentencePart } from './rich-sentence';

// The words are pure. The text a sentence is drawn in loads modules only a page or a phone can, and
// this project has neither; the words need none of them.
vi.mock('@/ui/components/text', () => ({ Text: (): null => null }));

const t = createI18n().getFixedT('en') as unknown as TFunction;
/** 10:00 on Friday 5 March 2027 in New York. */
const NOW = new Date('2027-03-05T15:00:00Z');
const ctx = { locale: 'en', now: NOW, zone: 'America/New_York' };
/** 09:04 the same morning in New York. */
const CREATED = '2027-03-05T14:04:00Z';

const AMES: UserSummary = {
  id: '01890000-0000-7000-8000-000000001751',
  handle: 'test_ames',
  name: 'Ames Fixture',
  avatar: null,
  claimedPerson: null,
  viewer: { following: false },
};

const TREASURER: ActivityOfficeRef = {
  id: '01890000-0000-7000-8000-000000001760',
  slug: 'fixture-county-treasurer',
  title: 'Fixture County Treasurer',
  jurisdictionName: 'Fixture County',
  officeTypeId: 'county-treasurer',
};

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

function rowOf(notification: NotificationView, onOpen: () => void = () => undefined): ActivityRow {
  return { notification, href: activityHref(notification), action: null, onOpen };
}

/** A time as written, with the narrow spaces current ICU puts before "AM" made plain. */
function spaced(value: string): string {
  return value.replace(/[\u202F\u00A0]/g, ' ');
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
    expect(props?.action).toBeNull();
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

  it('a changed deadline is pinned with its date and time', () => {
    const props = presentActivityRow(rowOf(CHANGED), t, ctx, 'pinned');
    expect(props?.pinned).toBe(true);
    expect(props?.unread).toBe(true);
    expect(spaced(props?.ageLabel ?? '')).toBe('Mar 5, 9:04 AM');
    expect(props?.accessibleText).toBe(
      'The filing details for Fixture County Treasurer changed. Check your run plan.',
    );
    expect(strongOf(props?.text)).toEqual(['Fixture County Treasurer']);
    expect(props?.leading.kind).toBe('office');
    expect(props?.href).toBe('/office/fixture-county-treasurer/run');
  });

  it('a read pinned row under its day is drawn in the ordinary form', () => {
    const read = { ...CHANGED, read: true } satisfies NotificationView;
    expect(read.pinned).toBe(true);
    const props = presentActivityRow(rowOf(read), t, ctx, 'day');
    expect(props?.pinned).toBe(false);
    expect(spaced(props?.ageLabel ?? '')).toBe('9:04 AM');
    expect(props?.unread).toBe(false);
    // The place decides alone: a row with no stored flag is pinned where the pinned list holds it.
    expect(presentActivityRow(rowOf(DECLARED), t, ctx, 'pinned')?.pinned).toBe(true);
  });

  it('the age is the time on the device', () => {
    const pacific = { ...ctx, zone: 'America/Los_Angeles' };
    expect(spaced(presentActivityRow(rowOf(DECLARED), t, pacific, 'day')?.ageLabel ?? '')).toBe(
      '6:04 AM',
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

  it('a kind this build does not draw', () => {
    const suspended: NotificationView = {
      ...COMMON,
      type: 'account_notice',
      notice: 'suspended',
      subjectType: 'user',
      subjectId: AMES.id,
    };
    expect(presentActivityRow(rowOf(suspended), t, ctx, 'day')).toBeNull();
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
});

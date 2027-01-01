import type { DeadlineChange } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  AccountNoticeTargetSchema,
  AdminAlertTargetSchema,
  DeadlineChangedTargetSchema,
  DeadlineReminderTargetSchema,
  PublicDeclarationTargetSchema,
  TARGET_SCHEMAS,
  accountNoticeRow,
  adminAlertRow,
  candidacyChangedRow,
  claimDecisionRow,
  claimPromptRow,
  commentRow,
  deadlineChangedRow,
  deadlineReminderRow,
  discussionAddedRow,
  followRow,
  governmentEndsRow,
  groupInvitedRow,
  helpOfferRow,
  holderChangedRow,
  likeRow,
  repostRow,
  resultCertifiedRow,
  newChatRow,
  newFilingRow,
  newMoneyRow,
  newRegistrationRow,
  newVoteRow,
  publicDeclarationRow,
  replyRow,
  reportOutcomeRow,
  roomReplyRow,
  tagRow,
  targetSchemaFor,
} from './storage.ts';
import type { NotificationRowInput, ReminderThreshold } from './storage.ts';

// Fixed fixture ids, written out so the expected values are worked by hand.
const DECLARATION = '018f0000-0000-7000-8000-000000000001';
const OFFICE = '018f0000-0000-7000-8000-000000000002';
const DECLARER = '018f0000-0000-7000-8000-000000000003';
const ELECTION = '018f0000-0000-7000-8000-000000000004';
const BUNDLE = '018f0000-0000-7000-8000-000000000005';
const RECIPIENT = '018f0000-0000-7000-8000-000000000006';
const SUBJECT = '018f0000-0000-7000-8000-000000000007';
const FORM = '018f0000-0000-7000-8000-000000000008';

function reminder(overrides: Partial<Parameters<typeof deadlineReminderRow>[0]> = {}) {
  return deadlineReminderRow({
    electionId: ELECTION,
    officeId: OFFICE,
    declarationId: DECLARATION,
    days: 13,
    threshold: 14,
    closesOn: '2027-03-18',
    closesTime: null,
    ...overrides,
  });
}

const THREE_CHANGES: readonly DeadlineChange[] = [
  { field: 'closes_on', old: '2027-03-18', new: '2027-03-25', formId: null },
  { field: 'fee_cents', old: 5000, new: 7500, formId: null },
  { field: 'where_to_file', old: null, new: null, formId: null },
];

function changed(overrides: Partial<Parameters<typeof deadlineChangedRow>[0]> = {}) {
  return deadlineChangedRow({
    targetType: 'election',
    targetId: ELECTION,
    officeId: OFFICE,
    declarationId: DECLARATION,
    bundleId: BUNDLE,
    changes: THREE_CHANGES,
    utcDate: '2027-03-05',
    ...overrides,
  });
}

describe('notification storage builders', () => {
  it('a public declaration row', () => {
    expect(
      publicDeclarationRow({ declarationId: DECLARATION, officeId: OFFICE, declarerId: DECLARER }),
    ).toEqual({
      type: 'public_declaration',
      actorId: DECLARER,
      target: { type: 'declaration', id: DECLARATION, office_id: OFFICE },
      groupKey: null,
      dedupeKey: `public_declaration:${DECLARATION}`,
      pinned: false,
    });
  });

  it('the end of a government is told once per run and pinned', () => {
    const row = governmentEndsRow({
      declarationId: DECLARATION,
      officeId: OFFICE,
      bundleId: BUNDLE,
    });
    // The day and its source are read when the notice is shown, never stored in the row.
    expect(row).toEqual({
      type: 'government_ends',
      actorId: null,
      target: { type: 'declaration', id: DECLARATION, office_id: OFFICE, bundle_id: BUNDLE },
      groupKey: null,
      dedupeKey: `government_ends:${DECLARATION}`,
      pinned: true,
    });
    expect(targetSchemaFor('government_ends').parse(row.target)).toEqual(row.target);
    expect(() =>
      governmentEndsRow({ declarationId: 'zz', officeId: OFFICE, bundleId: BUNDLE }),
    ).toThrow();
  });

  it('a reminder row', () => {
    const row = reminder();
    expect(row).toEqual({
      type: 'deadline_reminder',
      actorId: null,
      target: {
        type: 'election',
        id: ELECTION,
        office_id: OFFICE,
        declaration_id: DECLARATION,
        days: 13,
        threshold: 14,
        closes_on: '2027-03-18',
        closes_time: null,
      },
      groupKey: null,
      dedupeKey: `deadline:${ELECTION}:filing:2027-03-18:14`,
      pinned: false,
    });
    // A followed office has no declaration; a sourced closing time is kept.
    const followed = reminder({ declarationId: null, days: 0, threshold: 1, closesTime: '17:00' });
    expect(followed.target).toMatchObject({ declaration_id: null, closes_time: '17:00', days: 0 });
    expect(followed.dedupeKey).toBe(`deadline:${ELECTION}:filing:2027-03-18:1`);
    // The key names the day counted to: another closing day is another reminder.
    expect(reminder({ closesOn: '2027-03-25' }).dedupeKey).toBe(
      `deadline:${ELECTION}:filing:2027-03-25:14`,
    );
  });

  it('a changed-deadline row from a bundle and from a correction', () => {
    const fromBundle = changed();
    expect(fromBundle.dedupeKey).toBe(`deadline_changed:${DECLARATION}:${BUNDLE}`);
    expect(fromBundle.pinned).toBe(true);
    expect(fromBundle.actorId).toBeNull();
    expect(fromBundle.groupKey).toBeNull();
    expect(fromBundle.target).toMatchObject({
      type: 'election',
      id: ELECTION,
      office_id: OFFICE,
      declaration_id: DECLARATION,
      bundle_id: BUNDLE,
    });

    const correction = changed({ bundleId: null });
    expect(correction.dedupeKey).toBe(`deadline_changed:${DECLARATION}:2027-03-05`);
    expect(correction.target).toMatchObject({ bundle_id: null });
    expect(correction.pinned).toBe(true);

    const officeTarget = changed({ targetType: 'office', targetId: OFFICE, bundleId: null });
    expect(officeTarget.target).toMatchObject({ type: 'office', id: OFFICE, office_id: OFFICE });
  });

  it('parallel arrays for the changes', () => {
    const row = changed();
    expect(row.target).toMatchObject({
      fields: ['closes_on', 'fee_cents', 'where_to_file'],
      old: ['2027-03-18', 5000, null],
      new: ['2027-03-25', 7500, null],
    });
    // The form's id is not stored: the field name is.
    const form = changed({
      changes: [{ field: 'form_status', old: null, new: null, formId: FORM }],
    });
    expect(form.target).toMatchObject({ fields: ['form_status'], old: [null], new: [null] });
    expect(JSON.stringify(form.target)).not.toContain(FORM);

    const unequal = { ...row.target, old: ['2027-03-18', 5000] };
    expect(DeadlineChangedTargetSchema.safeParse(unequal).success).toBe(false);
    const shortNew = { ...row.target, new: ['2027-03-25'] };
    expect(DeadlineChangedTargetSchema.safeParse(shortNew).success).toBe(false);
    expect(DeadlineChangedTargetSchema.safeParse(row.target).success).toBe(true);
  });

  it('account notices that recur carry the date', () => {
    const exportReady = accountNoticeRow({
      recipientId: RECIPIENT,
      kind: 'export_ready',
      subjectType: 'export',
      subjectId: SUBJECT,
      utcDate: '2027-03-05',
    });
    expect(exportReady).toEqual({
      type: 'account_notice',
      actorId: null,
      target: {
        type: 'user',
        id: RECIPIENT,
        notice: 'export_ready',
        subject_type: 'export',
        subject_id: SUBJECT,
      },
      groupKey: null,
      dedupeKey: `account_notice:export_ready:${SUBJECT}`,
      pinned: false,
    });
    for (const kind of [
      'suspended',
      'restored',
      'profile_reset',
      'links_approved',
      'links_rejected',
      'chat_removed',
      'chat_read_only',
    ] as const) {
      const row = accountNoticeRow({
        recipientId: RECIPIENT,
        kind,
        subjectType: 'user',
        subjectId: SUBJECT,
        utcDate: '2027-03-05',
      });
      expect(row.dedupeKey, kind).toBe(`account_notice:${kind}:${SUBJECT}:2027-03-05`);
    }
    // Each change of the ways in has an id of its own, so none of a day is lost.
    for (const kind of [
      'content_removed',
      'post_failed',
      'way_in_added',
      'way_in_requested',
      'way_in_removed',
      'way_in_not_added',
    ] as const) {
      const row = accountNoticeRow({
        recipientId: RECIPIENT,
        kind,
        subjectType: 'post',
        subjectId: SUBJECT,
        utcDate: '2027-03-05',
      });
      expect(row.dedupeKey, kind).toBe(`account_notice:${kind}:${SUBJECT}`);
    }
  });

  it('targets hold no text', () => {
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
    const date = /^\d{4}-\d{2}-\d{2}$/;
    const time = /^\d{2}:\d{2}$/;
    const words = new Set([
      // target types
      'declaration',
      'election',
      'office',
      'user',
      // DeadlineChange fields
      'election_date',
      'opens_on',
      'closes_on',
      'closes_time',
      'petition_opens',
      'petition_due',
      'fee_cents',
      'signatures',
      'where_to_file',
      'eligibility',
      'form_status',
      // account notice kinds and subject types
      'suspended',
      'restored',
      'content_removed',
      'post_failed',
      'export_ready',
      'profile_reset',
      'links_approved',
      'links_rejected',
      'post',
      'comment',
      'export',
      'person',
    ]);
    const rows: NotificationRowInput[] = [
      publicDeclarationRow({ declarationId: DECLARATION, officeId: OFFICE, declarerId: DECLARER }),
      reminder({ closesTime: '09:30' }),
      changed(),
      changed({ targetType: 'office', targetId: OFFICE, bundleId: null }),
      accountNoticeRow({
        recipientId: RECIPIENT,
        kind: 'links_approved',
        subjectType: 'person',
        subjectId: SUBJECT,
        utcDate: '2027-03-05',
      }),
    ];
    const strings: string[] = [];
    for (const row of rows) {
      JSON.parse(JSON.stringify(row.target), (_key, value: unknown) => {
        if (typeof value === 'string') strings.push(value);
        return value;
      });
    }
    expect(strings.length).toBeGreaterThan(20);
    for (const value of strings) {
      const allowed = uuid.test(value) || date.test(value) || time.test(value) || words.has(value);
      expect(allowed, value).toBe(true);
    }
  });

  it('a bad input throws', () => {
    expect(() => reminder({ days: 31 })).toThrow();
    expect(() => reminder({ threshold: 2 as ReminderThreshold })).toThrow(); // a value outside the union, on purpose
    expect(() => reminder({ closesTime: '9:00' })).toThrow();
    expect(() => reminder({ closesOn: '2027-3-18' })).toThrow();
    expect(() => reminder({ days: -1 })).toThrow();
    expect(() => changed({ changes: [] })).toThrow();
    expect(() => changed({ bundleId: null, utcDate: 'today' })).toThrow();
    expect(() =>
      publicDeclarationRow({ declarationId: 'not-an-id', officeId: OFFICE, declarerId: DECLARER }),
    ).toThrow();
    expect(() =>
      accountNoticeRow({
        recipientId: RECIPIENT,
        kind: 'suspended',
        subjectType: 'user',
        subjectId: SUBJECT,
        utcDate: '05/03/2027',
      }),
    ).toThrow();
  });

  it('the schemas refuse extra keys', () => {
    const extra = { note: 'free text' };
    expect(
      PublicDeclarationTargetSchema.safeParse({
        ...publicDeclarationRow({
          declarationId: DECLARATION,
          officeId: OFFICE,
          declarerId: DECLARER,
        }).target,
        ...extra,
      }).success,
    ).toBe(false);
    expect(DeadlineReminderTargetSchema.safeParse({ ...reminder().target, ...extra }).success).toBe(
      false,
    );
    expect(DeadlineChangedTargetSchema.safeParse({ ...changed().target, ...extra }).success).toBe(
      false,
    );
    const notice = accountNoticeRow({
      recipientId: RECIPIENT,
      kind: 'export_ready',
      subjectType: 'export',
      subjectId: SUBJECT,
      utcDate: '2027-03-05',
    });
    expect(AccountNoticeTargetSchema.safeParse({ ...notice.target, ...extra }).success).toBe(false);
  });
});

describe('adminAlertRow', () => {
  const base = { subjectId: SUBJECT, utcDate: '2027-03-05', window: null } as const;

  it('writes the queue target with no actor and the kind in the key', () => {
    const row = adminAlertRow({ ...base, kind: 'record_report_due', subjectType: 'record_report' });
    expect(row).toEqual({
      type: 'admin_alert',
      actorId: null,
      target: {
        type: 'queue',
        id: SUBJECT,
        alert: 'record_report_due',
        subject_type: 'record_report',
      },
      groupKey: null,
      dedupeKey: `admin_alert:record_report_due:${SUBJECT}`,
      pinned: false,
    } satisfies NotificationRowInput);
  });

  it('the daily kinds carry the UTC date and removal_due its window', () => {
    for (const kind of ['removal_overdue', 'cybertip_task', 'record_report_overdue'] as const) {
      const subjectType = kind === 'record_report_overdue' ? 'record_report' : 'removal_request';
      expect(adminAlertRow({ ...base, kind, subjectType }).dedupeKey).toBe(
        `admin_alert:${kind}:${SUBJECT}:2027-03-05`,
      );
    }
    for (const window of ['12h', '2h'] as const) {
      expect(
        adminAlertRow({ ...base, kind: 'removal_due', subjectType: 'removal_request', window })
          .dedupeKey,
      ).toBe(`admin_alert:removal_due:${SUBJECT}:${window}`);
    }
    expect(() =>
      adminAlertRow({ ...base, kind: 'removal_due', subjectType: 'removal_request' }),
    ).toThrow();
    expect(adminAlertRow({ ...base, kind: 'auto_hidden', subjectType: 'post' }).dedupeKey).toBe(
      `admin_alert:auto_hidden:${SUBJECT}`,
    );
  });

  it('the target is strict', () => {
    const row = adminAlertRow({ ...base, kind: 'report_sla', subjectType: 'report' });
    expect(AdminAlertTargetSchema.safeParse({ ...row.target, note: 'x' }).success).toBe(false);
    expect(() =>
      adminAlertRow({ ...base, kind: 'report_sla', subjectType: 'report', subjectId: 'r-1' }),
    ).toThrow();
  });
});

const POST = '018f0000-0000-7000-8000-000000000011';
const ACTOR = '018f0000-0000-7000-8000-000000000012';
const COMMENT = '018f0000-0000-7000-8000-000000000013';
const PARENT = '018f0000-0000-7000-8000-000000000014';
const REPORT = '018f0000-0000-7000-8000-000000000015';
const DAY = '2027-03-05';

describe('social notification builders', () => {
  it('a like row', () => {
    expect(likeRow({ postId: POST, actorId: ACTOR, utcDate: DAY })).toEqual({
      type: 'like',
      actorId: ACTOR,
      target: { type: 'post', id: POST },
      groupKey: `like:${POST}`,
      dedupeKey: `like:${POST}:${ACTOR}:2027-03-05`,
      pinned: false,
    } satisfies NotificationRowInput);
  });

  it('a repost row', () => {
    expect(
      repostRow({ originalId: POST, repostId: COMMENT, actorId: ACTOR, utcDate: DAY }),
    ).toEqual({
      type: 'repost',
      actorId: ACTOR,
      target: { type: 'post', id: POST, repost_id: COMMENT },
      groupKey: `repost:${POST}`,
      dedupeKey: `repost:${POST}:${ACTOR}:2027-03-05`,
      pinned: false,
    } satisfies NotificationRowInput);
    expect(
      targetSchemaFor('repost').safeParse({ type: 'post', id: POST, repost_id: COMMENT }).success,
    ).toBe(true);
    expect(targetSchemaFor('repost').safeParse({ type: 'post', id: POST }).success).toBe(false);
    expect(() =>
      repostRow({ originalId: POST, repostId: 'r-1', actorId: ACTOR, utcDate: DAY }),
    ).toThrow();
  });

  it('a comment row and a reply row', () => {
    expect(commentRow({ commentId: COMMENT, postId: POST, actorId: ACTOR, utcDate: DAY })).toEqual({
      type: 'comment',
      actorId: ACTOR,
      target: { type: 'comment', id: COMMENT, post_id: POST },
      groupKey: `comment:${POST}`,
      dedupeKey: `comment:${POST}:${ACTOR}:2027-03-05`,
      pinned: false,
    } satisfies NotificationRowInput);
    expect(
      replyRow({ replyId: COMMENT, postId: POST, parentId: PARENT, actorId: ACTOR, utcDate: DAY }),
    ).toEqual({
      type: 'reply',
      actorId: ACTOR,
      target: { type: 'comment', id: COMMENT, post_id: POST, parent_id: PARENT },
      groupKey: `reply:${PARENT}`,
      dedupeKey: `reply:${PARENT}:${ACTOR}:2027-03-05`,
      pinned: false,
    } satisfies NotificationRowInput);
  });

  it('a follow row', () => {
    expect(followRow({ recipientId: RECIPIENT, actorId: ACTOR, utcDate: DAY })).toEqual({
      type: 'follow',
      actorId: ACTOR,
      target: { type: 'user', id: RECIPIENT },
      groupKey: `follow:${RECIPIENT}`,
      dedupeKey: `follow:${RECIPIENT}:${ACTOR}:2027-03-05`,
      pinned: false,
    } satisfies NotificationRowInput);
  });

  it('a tag row is grouped per day and deduped per post', () => {
    const row = tagRow({ postId: POST, authorId: ACTOR });
    expect(row).toEqual({
      type: 'tag',
      actorId: ACTOR,
      target: { type: 'post', id: POST },
      groupKey: 'tag',
      dedupeKey: `tag:${POST}`,
      pinned: false,
    } satisfies NotificationRowInput);
    // Another post of the same author is a second row of the same group.
    const other = tagRow({ postId: COMMENT, authorId: ACTOR });
    expect(other.groupKey).toBe(row.groupKey);
    expect(other.dedupeKey).not.toBe(row.dedupeKey);
  });

  it('a report outcome row', () => {
    for (const outcome of ['actioned', 'dismissed'] as const) {
      expect(reportOutcomeRow({ reportId: REPORT, outcome })).toEqual({
        type: 'report_outcome',
        actorId: null,
        target: { type: 'report', id: REPORT, outcome },
        groupKey: null,
        dedupeKey: `report_outcome:${REPORT}`,
        pinned: false,
      } satisfies NotificationRowInput);
    }
  });

  it('admin alert keys carry their suffixes', () => {
    const base = { subjectId: SUBJECT, utcDate: DAY } as const;
    expect(
      adminAlertRow({
        ...base,
        kind: 'removal_overdue',
        subjectType: 'removal_request',
        window: null,
      }).dedupeKey,
    ).toBe(`admin_alert:removal_overdue:${SUBJECT}:2027-03-05`);
    expect(
      adminAlertRow({ ...base, kind: 'cybertip_task', subjectType: 'legal_hold', window: null })
        .dedupeKey,
    ).toBe(`admin_alert:cybertip_task:${SUBJECT}:2027-03-05`);
    for (const window of ['12h', '2h'] as const) {
      expect(
        adminAlertRow({ ...base, kind: 'removal_due', subjectType: 'removal_request', window })
          .dedupeKey,
      ).toBe(`admin_alert:removal_due:${SUBJECT}:${window}`);
    }
    expect(
      adminAlertRow({ ...base, kind: 'auto_hidden', subjectType: 'post', window: null }).dedupeKey,
    ).toBe(`admin_alert:auto_hidden:${SUBJECT}`);
    expect(() =>
      adminAlertRow({ ...base, kind: 'removal_due', subjectType: 'removal_request', window: null }),
    ).toThrow(RangeError);
    expect(() =>
      adminAlertRow({ ...base, kind: 'auto_hidden', subjectType: 'post', window: '2h' }),
    ).toThrow(RangeError);
  });

  it('targets hold no text', () => {
    const rows = [
      likeRow({ postId: POST, actorId: ACTOR, utcDate: DAY }),
      commentRow({ commentId: COMMENT, postId: POST, actorId: ACTOR, utcDate: DAY }),
      replyRow({ replyId: COMMENT, postId: POST, parentId: PARENT, actorId: ACTOR, utcDate: DAY }),
      followRow({ recipientId: RECIPIENT, actorId: ACTOR, utcDate: DAY }),
      tagRow({ postId: POST, authorId: ACTOR }),
      reportOutcomeRow({ reportId: REPORT, outcome: 'dismissed' }),
    ];
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
    const words = new Set(['post', 'comment', 'user', 'report', 'dismissed']);
    for (const row of rows) {
      for (const value of Object.values(row.target)) {
        expect(typeof value, row.type).toBe('string');
        expect(uuid.test(String(value)) || words.has(String(value)), String(value)).toBe(true);
      }
      // Each row parses with its type's one schema, which refuses an extra key.
      expect(targetSchemaFor(row.type).safeParse(row.target).success, row.type).toBe(true);
      expect(
        targetSchemaFor(row.type).safeParse({ ...row.target, note: 'free text' }).success,
        row.type,
      ).toBe(false);
    }
  });

  it('a bad social input throws', () => {
    expect(() => likeRow({ postId: 'p-1', actorId: ACTOR, utcDate: DAY })).toThrow();
    expect(() => likeRow({ postId: POST, actorId: ACTOR, utcDate: '5 March' })).toThrow();
    expect(() => followRow({ recipientId: RECIPIENT, actorId: 'a', utcDate: DAY })).toThrow();
    expect(() => tagRow({ postId: POST, authorId: 'someone' })).toThrow();
    expect(
      () => reportOutcomeRow({ reportId: REPORT, outcome: 'open' as 'dismissed' }), // a value outside the union, on purpose
    ).toThrow();
  });

  it('a new filing names the office, the candidacy and the person, unpinned', () => {
    const ids = { candidacyId: DECLARATION, officeId: OFFICE, personId: DECLARER };
    expect(newFilingRow(ids)).toEqual({
      type: 'new_filing',
      actorId: null,
      target: { type: 'office', id: OFFICE, candidacy_id: DECLARATION, person_id: DECLARER },
      groupKey: null,
      dedupeKey: `new_filing:${DECLARATION}`,
      pinned: false,
    });
    expect(() => newFilingRow({ ...ids, officeId: 'x' })).toThrow();
  });

  it('a claim prompt names the person, the office and the candidacy, pinned', () => {
    const ids = { candidacyId: DECLARATION, officeId: OFFICE, personId: DECLARER };
    const row = claimPromptRow(ids);
    expect(row).toEqual({
      type: 'claim_prompt',
      actorId: null,
      target: { type: 'person', id: DECLARER, office_id: OFFICE, candidacy_id: DECLARATION },
      groupKey: null,
      dedupeKey: `claim_prompt:${DECLARATION}`,
      pinned: true,
    });
    expect(targetSchemaFor('claim_prompt').safeParse(row.target).success).toBe(true);
    expect(targetSchemaFor('new_filing').safeParse(row.target).success).toBe(false);
  });

  it('every stored type has one target schema', () => {
    expect(Object.keys(TARGET_SCHEMAS).sort()).toEqual(
      [
        'account_notice',
        'admin_alert',
        'candidacy_changed',
        'claim_decision',
        'claim_prompt',
        'comment',
        'deadline_changed',
        'deadline_reminder',
        'discussion_added',
        'follow',
        'government_ends',
        'group_invited',
        'help_offer',
        'holder_changed',
        'like',
        'new_chat',
        'new_filing',
        'new_money',
        'new_registration',
        'new_vote',
        'public_declaration',
        'reply',
        'report_outcome',
        'repost',
        'result_certified',
        'room_reply',
        'tag',
      ].sort(),
    );
  });

  it('a new registration names the candidacy, the office and the person, ungrouped', () => {
    const ids = { candidacyId: DECLARATION, officeId: OFFICE, personId: DECLARER };
    expect(newRegistrationRow(ids)).toEqual({
      type: 'new_registration',
      actorId: null,
      target: { type: 'candidacy', id: DECLARATION, office_id: OFFICE, person_id: DECLARER },
      groupKey: null,
      dedupeKey: `new_registration:${DECLARATION}`,
      pinned: false,
    });
    expect(() => newRegistrationRow({ ...ids, personId: 'p' })).toThrow();
  });

  it('a new vote is grouped by office, holder and date and kept once per office, holder and bundle', () => {
    const input = {
      officeId: OFFICE,
      personId: DECLARER,
      bundleId: BUNDLE,
      voteDate: '2027-03-02',
      rollCallCount: 3,
      issueIds: ['housing'],
      headlineRollCallId: SUBJECT,
    };
    const row = newVoteRow(input);
    expect(row).toEqual({
      type: 'new_vote',
      actorId: null,
      target: {
        type: 'office',
        id: OFFICE,
        person_id: DECLARER,
        vote_date: '2027-03-02',
        roll_call_count: 3,
        issue_ids: ['housing'],
        headline_roll_call_id: SUBJECT,
      },
      groupKey: `new_vote:${OFFICE}:${DECLARER}:2027-03-02`,
      dedupeKey: `new_vote:${OFFICE}:${DECLARER}:${BUNDLE}`,
      pinned: false,
    });
    expect(targetSchemaFor('new_vote').safeParse(row.target).success).toBe(true);
    expect(() => newVoteRow({ ...input, rollCallCount: 0 })).toThrow();
    expect(() => newVoteRow({ ...input, issueIds: ['Not an id'] })).toThrow();
    expect(() => newVoteRow({ ...input, bundleId: 'b' })).toThrow();
  });

  it('a new money row is grouped by office and kept once per office, person and bundle', () => {
    const input = {
      officeId: OFFICE,
      personId: DECLARER,
      bundleId: BUNDLE,
      scope: 'federal',
      cycle: 2026,
    };
    expect(newMoneyRow(input)).toEqual({
      type: 'new_money',
      actorId: null,
      target: { type: 'office', id: OFFICE, person_id: DECLARER, scope: 'federal', cycle: 2026 },
      groupKey: `new_money:${OFFICE}`,
      dedupeKey: `new_money:${OFFICE}:${DECLARER}:${BUNDLE}`,
      pinned: false,
    });
    expect(newMoneyRow({ ...input, scope: 'NC' }).target).toMatchObject({ scope: 'NC' });
    expect(() => newMoneyRow({ ...input, scope: 'nc' })).toThrow();
    expect(() => newMoneyRow({ ...input, cycle: 1900 })).toThrow();
  });
});

describe('the news of a full load', () => {
  it('results are one row per office and election day, whatever load brings them', () => {
    const input = { officeId: OFFICE, electionDate: '2026-11-03', bundleId: BUNDLE };
    expect(resultCertifiedRow(input)).toEqual({
      type: 'result_certified',
      actorId: null,
      target: { type: 'office', id: OFFICE, election_date: '2026-11-03', bundle_id: BUNDLE },
      groupKey: null,
      dedupeKey: `result_certified:${OFFICE}:2026-11-03`,
      pinned: false,
    });
    const later = resultCertifiedRow({ ...input, bundleId: SUBJECT });
    expect(later.dedupeKey).toBe(resultCertifiedRow(input).dedupeKey);
    expect(resultCertifiedRow({ ...input, electionDate: '2026-12-01' }).dedupeKey).not.toBe(
      later.dedupeKey,
    );
    expect(() => resultCertifiedRow({ ...input, electionDate: 'soon' })).toThrow();
  });

  it('one row for many offices is one per load, and keeps what it told of', () => {
    const summary = {
      office_count: 12,
      keys: [`${OFFICE}:2026-11-03`, `${SUBJECT}:2026-11-03`],
    };
    const input = { officeId: OFFICE, electionDate: '2026-11-03', bundleId: BUNDLE, summary };
    expect(resultCertifiedRow(input)).toMatchObject({
      target: { id: OFFICE, summary },
      dedupeKey: `result_certified:load:${BUNDLE}`,
    });
    const holders = {
      office_count: 12,
      keys: [`${OFFICE}:${SUBJECT}:2026-12-07`, `${SUBJECT}:${SUBJECT}:2026-12-07`],
    };
    expect(
      holderChangedRow({
        officeId: OFFICE,
        personId: SUBJECT,
        since: '2026-12-07',
        moreCount: 0,
        bundleId: BUNDLE,
        summary: holders,
      }),
    ).toMatchObject({
      target: { id: OFFICE, summary: holders },
      dedupeKey: `holder_changed:load:${BUNDLE}`,
    });
    for (const wrong of [
      { ...summary, office_count: 1 },
      { ...summary, keys: [OFFICE, SUBJECT] },
      { ...summary, keys: Array.from({ length: 1001 }, () => `${OFFICE}:2026-11-03`) },
    ]) {
      expect(() => resultCertifiedRow({ ...input, summary: wrong })).toThrow();
    }
  });

  it('a new holder is one row per office and person', () => {
    const input = {
      officeId: OFFICE,
      personId: SUBJECT,
      since: '2026-12-07',
      moreCount: 0,
      bundleId: BUNDLE,
    };
    expect(holderChangedRow(input)).toEqual({
      type: 'holder_changed',
      actorId: null,
      target: {
        type: 'office',
        id: OFFICE,
        person_id: SUBJECT,
        since: '2026-12-07',
        more_count: 0,
        bundle_id: BUNDLE,
      },
      groupKey: null,
      dedupeKey: `holder_changed:${OFFICE}:${SUBJECT}`,
      pinned: false,
    });
    expect(holderChangedRow({ ...input, since: '2026-12-08' }).dedupeKey).toBe(
      holderChangedRow(input).dedupeKey,
    );
    expect(() => holderChangedRow({ ...input, moreCount: -1 })).toThrow();
  });
});

describe('candidate notification builders', () => {
  it('a help offer names the offerer, in the one help_offer group of the day', () => {
    expect(helpOfferRow({ offererId: ACTOR, utcDate: DAY })).toEqual({
      type: 'help_offer',
      actorId: ACTOR,
      target: { type: 'user', id: ACTOR },
      groupKey: 'help_offer',
      dedupeKey: `help_offer:${ACTOR}:${DAY}`,
      pinned: false,
    });
    expect(() => helpOfferRow({ offererId: ACTOR, utcDate: 'today' })).toThrow();
  });

  it('a claim decision names the claim, its person and the decision, ungrouped', () => {
    for (const decision of ['approved', 'rejected', 'revoked'] as const) {
      const row = claimDecisionRow({ claimId: REPORT, personId: SUBJECT, decision });
      expect(row).toEqual({
        type: 'claim_decision',
        actorId: null,
        target: { type: 'claim', id: REPORT, person_id: SUBJECT, decision },
        groupKey: null,
        dedupeKey: `claim_decision:${REPORT}:${decision}`,
        pinned: false,
      });
      expect(targetSchemaFor('claim_decision').safeParse(row.target).success).toBe(true);
    }
    expect(() =>
      claimDecisionRow({ claimId: 'c', personId: SUBJECT, decision: 'approved' }),
    ).toThrow();
  });
});

describe('the row of a known candidacy', () => {
  const input = {
    candidacyId: FORM,
    contestId: FORM,
    officeId: OFFICE,
    personId: SUBJECT,
    news: 'withdrawn',
    step: 1,
  } as const;

  it('is named by the news and its step, never by a load', () => {
    expect(candidacyChangedRow(input)).toEqual({
      type: 'candidacy_changed',
      actorId: null,
      target: {
        type: 'candidacy',
        id: FORM,
        office_id: OFFICE,
        person_id: SUBJECT,
        news: 'withdrawn',
        step: 1,
      },
      groupKey: null,
      dedupeKey: `candidacy:${FORM}:withdrawn:1`,
      pinned: false,
    });
    expect(candidacyChangedRow({ ...input, step: 2 }).dedupeKey).toBe(
      `candidacy:${FORM}:withdrawn:2`,
    );
  });

  it('is one for both party lines of a person', () => {
    const second = candidacyChangedRow({ ...input, candidacyId: ELECTION });
    expect(second.dedupeKey).toBe(candidacyChangedRow(input).dedupeKey);
  });

  it('refuses a step that is none', () => {
    expect(() => candidacyChangedRow({ ...input, step: 0 })).toThrow();
  });
});

describe('the rows about chats', () => {
  const CHAT = '018f0000-0000-7000-8000-000000000011';
  const MESSAGE = '018f0000-0000-7000-8000-000000000012';

  it('a new chat is told once for each conversation', () => {
    expect(newChatRow({ conversationId: CHAT, otherId: SUBJECT })).toEqual({
      type: 'new_chat',
      actorId: SUBJECT,
      target: { type: 'conversation', id: CHAT },
      groupKey: null,
      dedupeKey: `new_chat:${CHAT}`,
      pinned: false,
    });
  });

  it('the invitations of one inviter are told once a day', () => {
    expect(
      groupInvitedRow({
        invitationId: MESSAGE,
        roomId: CHAT,
        inviterId: SUBJECT,
        day: '2027-03-05',
      }),
    ).toEqual({
      type: 'group_invited',
      actorId: SUBJECT,
      target: { type: 'invitation', id: MESSAGE, room_id: CHAT },
      groupKey: null,
      dedupeKey: `group_invited:${SUBJECT}:2027-03-05`,
      pinned: false,
    });
  });

  it('the discussions of a day are one row, which names none of them', () => {
    expect(discussionAddedRow({ day: '2027-03-05' })).toEqual({
      type: 'discussion_added',
      actorId: null,
      target: { type: 'discussions', day: '2027-03-05' },
      groupKey: null,
      dedupeKey: 'discussion_added:2027-03-05',
      pinned: false,
    });
    expect(() => discussionAddedRow({ day: '2027-3-5' })).toThrow();
  });

  it('the answers in one room are a group, each told once', () => {
    expect(
      roomReplyRow({ messageId: MESSAGE, roomId: CHAT, position: 7, senderId: SUBJECT }),
    ).toEqual({
      type: 'room_reply',
      actorId: SUBJECT,
      target: { type: 'room_message', id: MESSAGE, room_id: CHAT, position: 7 },
      groupKey: `room_reply:${CHAT}`,
      dedupeKey: `room_reply:${MESSAGE}`,
      pinned: false,
    });
  });
});

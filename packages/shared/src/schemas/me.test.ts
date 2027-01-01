import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { resolveNotificationSettings } from '../notifications/settings.ts';
import { ExportFileSchema, ExportFileSocialSectionsSchema } from './export-file.ts';
import * as me from './me.ts';
import {
  AccountDeletionViewSchema,
  AgeRecordSchema,
  CheckHandleQuerySchema,
  ConsentKindSchema,
  ConsentStateSchema,
  DataExportStatusSchema,
  EMAIL_CHANNEL_TYPES,
  HandleCheckSchema,
  LocationResultSchema,
  LocationStateSchema,
  MeSchema,
  NotificationSettingsSchema,
  RecordAgeSignalBodySchema,
  RecordConsentBodySchema,
  RegisterPushTokenBodySchema,
  SetLocationBodySchema,
  SettableNotificationTypeSchema,
  SkipOnboardingStepBodySchema,
  UpdateMeBodySchema,
  UpdateNotificationSettingsBodySchema,
} from './me.ts';
import { SetIssuesBodySchema } from './me-issues.ts';

const USER_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f60';

/** The dot paths of every key that may be left out, walking objects, arrays and nullable values. */
function optionalKeys(schema: z.core.$ZodType, path = ''): string[] {
  if (schema instanceof z.ZodNullable) {
    return optionalKeys(schema.unwrap(), path);
  }
  if (schema instanceof z.ZodArray) {
    return optionalKeys(schema.element, `${path}[]`);
  }
  if (schema instanceof z.ZodObject) {
    const found: string[] = [];
    for (const [key, field] of Object.entries(schema.shape)) {
      const fieldPath = path === '' ? key : `${path}.${key}`;
      if (z.safeParse(field, undefined).success) {
        found.push(fieldPath);
      }
      found.push(...optionalKeys(field, fieldPath));
    }
    return found;
  }
  return [];
}

function fieldIssues(result: z.ZodSafeParseResult<unknown>) {
  return (result.error?.issues ?? []).map((issue) => ({
    path: issue.path.join('.'),
    code: issue.code,
    params: 'params' in issue ? issue.params : undefined,
  }));
}

/** Every type at push on, email off where the type has email: the stored settings `{}`. */
const DEFAULT_SETTINGS = {
  items: SettableNotificationTypeSchema.options.map((type) => ({
    type,
    push: true,
    email: (EMAIL_CHANNEL_TYPES as readonly string[]).includes(type) ? false : null,
  })),
  messagePreviews: true,
};

const NEW_USER_ME = {
  id: USER_ID,
  handle: null,
  name: null,
  bio: null,
  link: null,
  avatar: null,
  avatarPending: false,
  email: 'fixture@example.test',
  emailStatus: 'ok',
  signInMethods: ['email'],
  passkeyCount: 0,
  waitingWayIn: null,
  mayAskForWayIn: false,
  role: 'user',
  status: 'active',
  suspension: null,
  onboardingStep: 'photo',
  onboardedAt: null,
  createdAt: '2027-01-15T10:00:00.000Z',
  newAccountUntil: '2027-01-22T10:00:00.000Z',
  handleChangeAvailableAt: null,
  issues: [],
  locale: 'en',
  age: { method: 'none', sourceTier: null, checkedAt: '2027-01-15T10:00:00.000Z' },
  consents: {
    terms: { agreedVersion: '2027-01-01', currentVersion: '2027-01-01' },
    contentPolicy: { agreedVersion: '2027-01-01', currentVersion: '2027-01-01' },
    privacyPolicy: { agreedVersion: '2027-01-01', currentVersion: '2027-01-01' },
    needed: [],
  },
  session: {
    platform: 'ios',
    authenticatedAt: '2027-01-15T10:00:00.000Z',
    expiresAt: '2027-04-15T10:00:00.000Z',
    sensitiveActionsUntil: '2027-01-15T10:15:00.000Z',
  },
  location: {
    isSet: false,
    precision: null,
    districtCount: 0,
    bbox: null,
    placeName: null,
    officeCount: 0,
    needsConfirmation: false,
  },
  notificationSettings: DEFAULT_SETTINGS,
  unreadNotifications: 0,
  calendarFeedEnabled: false,
  tagPolicy: 'everyone',
  bioHeld: false,
  flags: {
    signupsOpen: { enabled: true, message: null },
    postingOpen: { enabled: true, message: null },
    uploadsOpen: { enabled: true, message: null },
    webVideoOpen: { enabled: true, message: null },
    dmsOpen: { enabled: true, message: null },
    sharesOpen: { enabled: true, message: null },
    protectedChats: { enabled: false, message: null },
    protectedFiles: { enabled: false, message: null },
    protectedGroups: { enabled: false, message: null },
    protectedLinking: { enabled: false, message: null },
    protectedRecovery: { enabled: false, message: null },
    protectedOnly: { enabled: false, message: null },
  },
  personalize: true,
  dmPolicy: 'everyone',
  acceptsHelp: true,
};

function picks(count: number, starred = 0) {
  return Array.from({ length: count }, (_, i) => ({
    issueId: `issue-${String(i)}`,
    starred: i < starred,
  }));
}

describe('Me', () => {
  it('Me holds exactly its current keys', () => {
    expect(Object.keys(MeSchema.shape)).toEqual([
      'id',
      'handle',
      'name',
      'bio',
      'link',
      'avatar',
      'avatarPending',
      'email',
      'emailStatus',
      'signInMethods',
      'passkeyCount',
      'waitingWayIn',
      'mayAskForWayIn',
      'role',
      'status',
      'suspension',
      'onboardingStep',
      'onboardedAt',
      'createdAt',
      'newAccountUntil',
      'handleChangeAvailableAt',
      'issues',
      'locale',
      'age',
      'consents',
      'session',
      'location',
      'notificationSettings',
      'unreadNotifications',
      'calendarFeedEnabled',
      'tagPolicy',
      'bioHeld',
      'flags',
      'personalize',
      'dmPolicy',
      'acceptsHelp',
    ]);
  });

  it('Me holds acceptsHelp, and PATCH /v1/me takes it', () => {
    for (const acceptsHelp of [true, false]) {
      expect(MeSchema.parse({ ...NEW_USER_ME, acceptsHelp }).acceptsHelp).toBe(acceptsHelp);
      expect(UpdateMeBodySchema.parse({ acceptsHelp })).toEqual({ acceptsHelp });
    }
    expect(MeSchema.safeParse({ ...NEW_USER_ME, acceptsHelp: null }).success).toBe(false);
    expect(UpdateMeBodySchema.safeParse({ acceptsHelp: 'yes' }).success).toBe(false);
  });

  it('Me holds dmPolicy', () => {
    for (const dmPolicy of ['everyone', 'following', 'none'] as const) {
      expect(MeSchema.parse({ ...NEW_USER_ME, dmPolicy }).dmPolicy).toBe(dmPolicy);
    }
    const without = Object.fromEntries(
      Object.entries(NEW_USER_ME).filter(([key]) => key !== 'dmPolicy'),
    );
    expect(MeSchema.safeParse(without).success).toBe(false);
    expect(MeSchema.safeParse({ ...NEW_USER_ME, dmPolicy: 'friends' }).success).toBe(false);
    expect(MeSchema.safeParse({ ...NEW_USER_ME, dmPolicy: null }).success).toBe(false);
  });

  it('Me holds personalize', () => {
    expect(MeSchema.shape.personalize).toBeDefined();
    expect(MeSchema.parse(NEW_USER_ME).personalize).toBe(true);
    expect(MeSchema.parse({ ...NEW_USER_ME, personalize: false }).personalize).toBe(false);
    const without = Object.fromEntries(
      Object.entries(NEW_USER_ME).filter(([key]) => key !== 'personalize'),
    );
    expect(MeSchema.safeParse(without).success).toBe(false);
    expect(MeSchema.safeParse({ ...NEW_USER_ME, personalize: null }).success).toBe(false);
    expect(UpdateMeBodySchema.parse({ personalize: false })).toEqual({ personalize: false });
    expect(UpdateMeBodySchema.safeParse({ personalize: 'no' }).success).toBe(false);
  });

  it('Me carries tagPolicy, bioHeld and flags', () => {
    const social = {
      ...NEW_USER_ME,
      tagPolicy: 'none',
      bioHeld: true,
      flags: {
        ...NEW_USER_ME.flags,
        uploadsOpen: { enabled: false, message: 'Fixture pause message.' },
      },
    };
    expect(MeSchema.parse(social)).toEqual(social);
    for (const key of ['tagPolicy', 'bioHeld', 'flags']) {
      const without = Object.fromEntries(
        Object.entries(NEW_USER_ME).filter(([entry]) => entry !== key),
      );
      expect(MeSchema.safeParse(without).success, key).toBe(false);
    }
    expect(MeSchema.safeParse({ ...NEW_USER_ME, tagPolicy: 'friends' }).success).toBe(false);
    expect(MeSchema.safeParse({ ...NEW_USER_ME, bioHeld: null }).success).toBe(false);
    // The screening and logging switches are not keys of the flags.
    expect(
      MeSchema.parse({
        ...NEW_USER_ME,
        flags: { ...NEW_USER_ME.flags, aiScreeningOn: { enabled: true, message: null } },
      }).flags,
    ).toEqual(NEW_USER_ME.flags);
    const flagsWithoutDms = Object.fromEntries(
      Object.entries(NEW_USER_ME.flags).filter(([entry]) => entry !== 'dmsOpen'),
    );
    expect(MeSchema.safeParse({ ...NEW_USER_ME, flags: flagsWithoutDms }).success).toBe(false);
  });

  it('the age record is a store signal, none, or an earlier self-declared record', () => {
    const checkedAt = '2027-01-15T10:00:00.000Z';
    for (const age of [
      { method: 'none', sourceTier: null, checkedAt },
      { method: 'store_signal', sourceTier: 'confirmed', checkedAt },
      { method: 'store_signal', sourceTier: 'declared', checkedAt },
      { method: 'self_declared', sourceTier: 'self', checkedAt },
    ]) {
      expect(AgeRecordSchema.safeParse(age).success, age.method).toBe(true);
    }
    expect(Object.keys(AgeRecordSchema.shape)).toEqual(['method', 'sourceTier', 'checkedAt']);
    expect(AgeRecordSchema.safeParse({ method: 'none', checkedAt }).success).toBe(false);
    expect(
      AgeRecordSchema.safeParse({ method: 'date_of_birth', sourceTier: null, checkedAt }).success,
    ).toBe(false);
  });

  it('Me holds location', () => {
    expect(Object.keys(LocationStateSchema.shape)).toEqual([
      'isSet',
      'precision',
      'districtCount',
      'bbox',
      'placeName',
      'officeCount',
      'needsConfirmation',
    ]);
    const located = {
      ...NEW_USER_ME,
      location: {
        isSet: true,
        precision: 'approx',
        districtCount: 5,
        bbox: [-40.05, 29.95, -39.95, 30.05],
        placeName: 'Fixture City',
        officeCount: 3,
        needsConfirmation: true,
      },
    };
    expect(MeSchema.parse(located)).toEqual(located);
    const withoutLocation: Record<string, unknown> = { ...NEW_USER_ME };
    delete withoutLocation['location'];
    expect(MeSchema.safeParse(withoutLocation).success).toBe(false);
    expect(
      MeSchema.safeParse({ ...located, location: { ...located.location, precision: 'rough' } })
        .success,
    ).toBe(false);
    expect(
      MeSchema.safeParse({ ...located, location: { ...located.location, bbox: [1, 2, 3] } })
        .success,
    ).toBe(false);
  });

  it("a new user's Me parses", () => {
    const result = MeSchema.safeParse(NEW_USER_ME);
    expect(result.success).toBe(true);
    expect(result.data).toEqual(NEW_USER_ME);
  });

  it('a suspended Me carries its reason', () => {
    const suspended = {
      ...NEW_USER_ME,
      status: 'suspended',
      suspension: { reason: 'spam', since: '2027-02-01T00:00:00.000Z' },
    };
    expect(MeSchema.safeParse(suspended).success).toBe(true);
    expect(
      MeSchema.safeParse({
        ...suspended,
        suspension: { reason: 'rude', since: '2027-02-01T00:00:00.000Z' },
      }).success,
    ).toBe(false);
  });

  it('a Me with a key missing fails', () => {
    for (const missing of Object.keys(NEW_USER_ME)) {
      const partial = Object.fromEntries(
        Object.entries(NEW_USER_ME).filter(([key]) => key !== missing),
      );
      expect(MeSchema.safeParse(partial).success).toBe(false);
    }
  });

  it('response keys are never optional', () => {
    for (const schema of [
      MeSchema,
      ExportFileSchema,
      HandleCheckSchema,
      DataExportStatusSchema,
      AccountDeletionViewSchema,
      LocationResultSchema,
    ]) {
      expect(optionalKeys(schema)).toEqual([]);
    }
    // The walk finds an optional key where one exists.
    expect(optionalKeys(UpdateMeBodySchema)).toContain('name');
  });
});

describe('ExportFile', () => {
  const OFFICE_ID = '0190a8a0-0000-7000-8000-000000000002';
  const AT = '2027-01-15T10:00:00.000Z';
  const EMPTY_FILE = {
    formatVersion: 1,
    generatedAt: '2027-01-15T10:00:00.000Z',
    account: {
      id: USER_ID,
      handle: null,
      name: null,
      bio: null,
      link: null,
      avatarUrl: null,
      email: null,
      locale: 'en',
      status: 'active',
      dmPolicy: 'everyone',
      tagPolicy: 'everyone',
      personalize: true,
      acceptsHelp: true,
      notificationSettings: resolveNotificationSettings({}),
      locationPrecision: null,
      createdAt: '2027-01-15T10:00:00.000Z',
      onboardedAt: null,
      age: null,
    },
    signInMethods: [],
    consents: [],
    issues: [],
    districts: [],
    follows: [],
    bookmarks: [],
    declarations: [],
    posts: [],
    comments: [],
    likes: [],
    blocks: [],
    reportsFiled: [],
    fieldReportsFiled: [],
    copyrightStrikes: [],
    feedHides: [],
    affinities: [],
    conversations: [],
    claims: [],
    claimedPerson: null,
    helpOffersMade: [],
    recordReportsFiled: [],
    repliesWritten: [],
    rooms: [],
    roomMessages: [],
  };

  it('ExportFile holds its sections', () => {
    expect(Object.keys(ExportFileSchema.shape)).toEqual([
      'formatVersion',
      'generatedAt',
      'account',
      'signInMethods',
      'consents',
      'issues',
      'districts',
      'follows',
      'bookmarks',
      'declarations',
      'posts',
      'comments',
      'likes',
      'blocks',
      'reportsFiled',
      'fieldReportsFiled',
      'copyrightStrikes',
      'feedHides',
      'affinities',
      'conversations',
      'claims',
      'claimedPerson',
      'helpOffersMade',
      'recordReportsFiled',
      'repliesWritten',
      'rooms',
      'roomMessages',
    ]);
    expect(Object.keys(ExportFileSchema.shape.account.shape)).not.toContain('calendarTokenHash');
    const result = ExportFileSchema.safeParse(EMPTY_FILE);
    expect(result.success).toBe(true);
    expect(result.data).toEqual(EMPTY_FILE);
  });

  it('holds the civic sections of a user', () => {
    const file = {
      ...EMPTY_FILE,
      districts: [{ id: OFFICE_ID, name: 'Fixture District One' }],
      follows: [{ targetType: 'office', targetId: OFFICE_ID, createdAt: AT }],
      bookmarks: [{ officeId: OFFICE_ID, slug: 'fixture-office-1', createdAt: AT }],
      fieldReportsFiled: [
        {
          officeId: OFFICE_ID,
          field: null,
          message: 'Fixture note',
          sourceUrl: 'https://example.test/fixture-report',
          status: 'open',
          createdAt: AT,
        },
      ],
    };
    expect(ExportFileSchema.parse(file)).toEqual(file);
    // Each key of the two sections is required, and nothing else is allowed in an entry.
    const withoutLink = {
      officeId: OFFICE_ID,
      field: null,
      message: 'Fixture note',
      status: 'open',
      createdAt: AT,
    };
    expect(ExportFileSchema.safeParse({ ...file, fieldReportsFiled: [withoutLink] }).success).toBe(
      false,
    );
    expect(
      ExportFileSchema.safeParse({
        ...file,
        bookmarks: [{ officeId: OFFICE_ID, slug: 'fixture-office-1', createdAt: AT, title: 'x' }],
      }).success,
    ).toBe(false);
    expect(ExportFileSchema.safeParse({ ...EMPTY_FILE, bookmarks: undefined }).success).toBe(false);
  });

  it('ExportFile carries the six social sections', () => {
    const shape = Object.keys(ExportFileSchema.shape);
    for (const key of [
      'posts',
      'comments',
      'likes',
      'blocks',
      'reportsFiled',
      'copyrightStrikes',
    ]) {
      expect(shape).toContain(key);
    }
    const file = {
      ...EMPTY_FILE,
      posts: [
        {
          id: USER_ID,
          kind: 'repost',
          caption: null,
          status: 'live',
          createdAt: AT,
          repostOf: OFFICE_ID,
          sharedOfficeId: null,
          shared: null,
          tags: [{ targetType: 'office', targetId: OFFICE_ID }],
          mediaUrls: ['https://example.test/posts/fixture/1080.jpg'],
          slides: [{ position: 0, design: { v: 1 } }],
        },
      ],
      comments: [
        { id: USER_ID, postId: OFFICE_ID, body: 'Fixture comment', status: 'live', createdAt: AT },
      ],
      likes: [{ postId: OFFICE_ID, createdAt: AT }],
      blocks: [{ handle: 'fixture_handle', createdAt: AT }],
      reportsFiled: [
        {
          targetType: 'post',
          targetId: OFFICE_ID,
          reason: 'spam',
          note: 'Fixture note',
          status: 'open',
          createdAt: AT,
        },
      ],
      copyrightStrikes: [{ noticeRef: 'fixture-notice-1', upheldAt: AT, withdrawnAt: AT }],
    };
    expect(ExportFileSchema.parse(file)).toEqual(file);
    const withoutPosts = Object.fromEntries(
      Object.entries(file).filter(([key]) => key !== 'posts'),
    );
    expect(ExportFileSchema.safeParse(withoutPosts).success).toBe(false);
  });

  it('ExportFile carries feedHides and affinities', () => {
    const shape = Object.keys(ExportFileSchema.shape);
    const after = shape.indexOf('copyrightStrikes');
    expect(shape.slice(after + 1, after + 3)).toEqual(['feedHides', 'affinities']);
    const file = {
      ...EMPTY_FILE,
      feedHides: [{ itemKey: 'office:0190a8a0-0000-7000-8000-000000000002', createdAt: AT }],
      affinities: [{ kind: 'issue', key: 'schools', weight: 0.1 }],
    };
    expect(ExportFileSchema.parse(file)).toEqual(file);
    const withoutAffinities = Object.fromEntries(
      Object.entries(file).filter(([key]) => key !== 'affinities'),
    );
    expect(ExportFileSchema.safeParse(withoutAffinities).success).toBe(false);
    expect(
      ExportFileSchema.safeParse({ ...file, feedHides: [{ itemKey: 'suggestions' }] }).success,
    ).toBe(false);
    expect(
      ExportFileSchema.safeParse({ ...file, affinities: [{ kind: 'issue', key: 'schools' }] })
        .success,
    ).toBe(false);
  });

  it('the export file holds the record reports the user filed', () => {
    const filed = {
      targetType: 'money_row',
      targetKey: 'fec:2026:C99999801:C99999901:direct',
      sourceUrl: 'https://www.fec.gov/data/committee/C99999901/',
      reason: 'wrong_value',
      note: 'Fixture note',
      status: 'upheld',
      resolution: 'fixed',
      createdAt: AT,
      decidedAt: AT,
    };
    const file = { ...EMPTY_FILE, recordReportsFiled: [filed] };
    expect(ExportFileSchema.parse(file)).toEqual(file);
    // Never the deciding admin or the decision note.
    expect(
      ExportFileSchema.safeParse({
        ...EMPTY_FILE,
        recordReportsFiled: [{ ...filed, decidedBy: USER_ID }],
      }).success,
    ).toBe(false);
    expect(
      ExportFileSchema.safeParse({
        ...EMPTY_FILE,
        recordReportsFiled: [{ ...filed, decisionNote: 'x' }],
      }).success,
    ).toBe(false);
    expect(
      ExportFileSchema.safeParse({ ...EMPTY_FILE, recordReportsFiled: undefined }).success,
    ).toBe(false);
  });

  it('the export file holds declarations and resolved settings', () => {
    expect(ExportFileSchema.shape.declarations).toBeDefined();
    const accountKeys = Object.keys(ExportFileSchema.shape.account.shape);
    expect(accountKeys.indexOf('notificationSettings')).toBe(
      accountKeys.indexOf('acceptsHelp') + 1,
    );
    // The resolved shape parses; the stored sparse object does not.
    expect(ExportFileSchema.safeParse(EMPTY_FILE).success).toBe(true);
    expect(
      ExportFileSchema.safeParse({
        ...EMPTY_FILE,
        account: { ...EMPTY_FILE.account, notificationSettings: {} },
      }).success,
    ).toBe(false);
    const declaration = {
      id: OFFICE_ID,
      officeId: OFFICE_ID,
      electionId: null,
      isPublic: false,
      ballotLine: null,
      planState: { steps: {} },
      createdAt: AT,
      endedAt: null,
    };
    const file = { ...EMPTY_FILE, declarations: [declaration] };
    expect(ExportFileSchema.parse(file)).toEqual(file);
    expect(
      ExportFileSchema.safeParse({
        ...EMPTY_FILE,
        declarations: [{ ...declaration, isPublic: 'no' }],
      }).success,
    ).toBe(false);
    expect(ExportFileSchema.safeParse({ ...EMPTY_FILE, declarations: undefined }).success).toBe(
      false,
    );
  });

  it('refuses another format version', () => {
    expect(ExportFileSchema.safeParse({ ...EMPTY_FILE, formatVersion: 2 }).success).toBe(false);
  });

  const CONVERSATION_ID = '0190a8a0-0000-7000-8000-000000000003';
  const MESSAGE_ID = '0190a8a0-0000-7000-8000-000000000004';
  const exportedMessage = {
    id: MESSAGE_ID,
    fromMe: true,
    body: null,
    hasPhoto: true,
    attachment: null,
    sharedType: null,
    sharedId: null,
    createdAt: AT,
  };

  it('an export conversation parses with hasPhoto', () => {
    const file = {
      ...EMPTY_FILE,
      conversations: [
        {
          id: CONVERSATION_ID,
          otherHandle: 'fixture_other',
          messages: [
            exportedMessage,
            {
              ...exportedMessage,
              id: OFFICE_ID,
              fromMe: false,
              body: 'Fixture message',
              hasPhoto: false,
              attachment: { kind: 'file', name: 'Fixture.pdf' },
              sharedType: 'post',
              sharedId: OFFICE_ID,
            },
          ],
        },
        { id: OFFICE_ID, otherHandle: null, messages: [exportedMessage] },
      ],
    };
    expect(ExportFileSchema.parse(file)).toEqual(file);
    // A photo is a flag, never a link: an added key is dropped from the parsed file.
    const parsed = ExportFileSchema.parse({
      ...EMPTY_FILE,
      conversations: [
        {
          id: CONVERSATION_ID,
          otherHandle: null,
          messages: [{ ...exportedMessage, photoUrl: 'https://example.test/fixture.jpg' }],
        },
      ],
    });
    expect(parsed.conversations[0]?.messages[0]).toEqual(exportedMessage);
  });

  it('an exported message without hasPhoto is refused', () => {
    const withoutPhoto: Partial<typeof exportedMessage> = { ...exportedMessage };
    delete withoutPhoto.hasPhoto;
    expect(
      ExportFileSchema.safeParse({
        ...EMPTY_FILE,
        conversations: [{ id: CONVERSATION_ID, otherHandle: null, messages: [withoutPhoto] }],
      }).success,
    ).toBe(false);
    expect(
      ExportFileSchema.safeParse({
        ...EMPTY_FILE,
        conversations: [
          {
            id: CONVERSATION_ID,
            otherHandle: null,
            messages: [{ ...exportedMessage, hasPhoto: 'yes' }],
          },
        ],
      }).success,
    ).toBe(false);
  });

  it('an empty conversations section parses', () => {
    expect(ExportFileSchema.parse(EMPTY_FILE).conversations).toEqual([]);
    expect(
      ExportFileSchema.parse({
        ...EMPTY_FILE,
        conversations: [{ id: CONVERSATION_ID, otherHandle: null, messages: [] }],
      }).conversations,
    ).toEqual([{ id: CONVERSATION_ID, otherHandle: null, messages: [] }]);
    // The section itself is required.
    expect(ExportFileSchema.safeParse({ ...EMPTY_FILE, conversations: undefined }).success).toBe(
      false,
    );
  });
});

describe('UpdateMeBody', () => {
  it('UpdateMeBody strips email and role', () => {
    const result = UpdateMeBodySchema.safeParse({
      name: 'Fixture Name',
      email: 'other@example.test',
      role: 'admin',
    });
    expect(result.success).toBe(true);
    expect(result.data).toEqual({ name: 'Fixture Name' });
  });

  it('UpdateMeBody keeps null to clear', () => {
    const body = { name: null, bio: null, link: null, avatarUploadKey: null };
    expect(UpdateMeBodySchema.parse(body)).toEqual(body);
    expect(UpdateMeBodySchema.parse({})).toEqual({});
  });

  it('a 201-character name fails as too long', () => {
    const result = UpdateMeBodySchema.safeParse({ name: 'n'.repeat(201) });
    expect(fieldIssues(result)).toEqual([{ path: 'name', code: 'too_big', params: undefined }]);
    expect(UpdateMeBodySchema.safeParse({ name: 'n'.repeat(200) }).success).toBe(true);
  });

  it('lengths of bio, link and upload key are bounded as sent', () => {
    expect(UpdateMeBodySchema.safeParse({ bio: 'b'.repeat(400) }).success).toBe(true);
    expect(UpdateMeBodySchema.safeParse({ bio: 'b'.repeat(401) }).success).toBe(false);
    expect(UpdateMeBodySchema.safeParse({ link: `https://${'a'.repeat(193)}.test` }).success).toBe(
      true,
    );
    expect(UpdateMeBodySchema.safeParse({ link: 'l'.repeat(2049) }).success).toBe(false);
    expect(UpdateMeBodySchema.safeParse({ avatarUploadKey: '' }).success).toBe(false);
    expect(UpdateMeBodySchema.safeParse({ avatarUploadKey: 'k'.repeat(201) }).success).toBe(false);
  });

  it('tagPolicy parses and an unknown policy is refused', () => {
    for (const tagPolicy of ['everyone', 'following', 'none']) {
      expect(UpdateMeBodySchema.parse({ tagPolicy })).toEqual({ tagPolicy });
    }
    expect(fieldIssues(UpdateMeBodySchema.safeParse({ tagPolicy: 'friends' }))).toEqual([
      { path: 'tagPolicy', code: 'invalid_value', params: undefined },
    ]);
    expect(UpdateMeBodySchema.safeParse({ tagPolicy: null }).success).toBe(false);
  });

  it('dmPolicy parses and an unknown policy is refused', () => {
    for (const dmPolicy of ['everyone', 'following', 'none']) {
      expect(UpdateMeBodySchema.parse({ dmPolicy })).toEqual({ dmPolicy });
    }
    // An omitted key leaves the policy unchanged.
    expect(UpdateMeBodySchema.parse({})).toEqual({});
    expect(fieldIssues(UpdateMeBodySchema.safeParse({ dmPolicy: 'friends' }))).toEqual([
      { path: 'dmPolicy', code: 'invalid_value', params: undefined },
    ]);
    expect(UpdateMeBodySchema.safeParse({ dmPolicy: null }).success).toBe(false);
  });

  it('only the English locale is accepted', () => {
    expect(UpdateMeBodySchema.safeParse({ locale: 'en' }).success).toBe(true);
    expect(UpdateMeBodySchema.safeParse({ locale: 'fr' }).success).toBe(false);
  });
});

describe('SetIssuesBody', () => {
  it('2 items fail as too small', () => {
    expect(fieldIssues(SetIssuesBodySchema.safeParse({ issues: picks(2) }))).toEqual([
      { path: 'issues', code: 'too_small', params: undefined },
    ]);
  });

  it('11 items fail as too big', () => {
    expect(fieldIssues(SetIssuesBodySchema.safeParse({ issues: picks(11) }))).toEqual([
      { path: 'issues', code: 'too_big', params: undefined },
    ]);
  });

  it('a duplicate gives invalid_value at issues', () => {
    const issues = [...picks(3), { issueId: 'issue-0', starred: false }];
    expect(fieldIssues(SetIssuesBodySchema.safeParse({ issues }))).toEqual([
      { path: 'issues', code: 'custom', params: { code: 'invalid_value' } },
    ]);
  });

  it('4 stars give too_many at issues', () => {
    expect(fieldIssues(SetIssuesBodySchema.safeParse({ issues: picks(5, 4) }))).toEqual([
      { path: 'issues', code: 'custom', params: { code: 'too_many' } },
    ]);
  });

  it('3 and 10 items pass, with up to 3 stars', () => {
    expect(SetIssuesBodySchema.safeParse({ issues: picks(3, 3) }).success).toBe(true);
    expect(SetIssuesBodySchema.safeParse({ issues: picks(10) }).success).toBe(true);
  });

  it('an issue id must be kebab-case', () => {
    const issues = [...picks(2), { issueId: 'Bad_Id', starred: false }];
    expect(fieldIssues(SetIssuesBodySchema.safeParse({ issues }))).toEqual([
      { path: 'issues.2.issueId', code: 'invalid_format', params: undefined },
    ]);
  });
});

describe('RecordConsentBody', () => {
  it('RecordConsentBody refuses a withdrawn agreement', () => {
    for (const kind of ['terms', 'content_policy', 'privacy_policy']) {
      const result = RecordConsentBodySchema.safeParse({
        kind,
        version: '2027-01-01',
        granted: false,
      });
      expect(fieldIssues(result)).toEqual([
        { path: 'granted', code: 'custom', params: { code: 'not_allowed' } },
      ]);
    }
    expect(
      RecordConsentBodySchema.safeParse({ kind: 'terms', version: '2027-01-01', granted: true })
        .success,
    ).toBe(true);
  });

  it('RecordConsentBody takes the three agreements and no AI-screening answer', () => {
    expect(ConsentKindSchema.options).toEqual(['terms', 'content_policy', 'privacy_policy']);
    for (const granted of [true, false]) {
      const result = RecordConsentBodySchema.safeParse({
        kind: 'ai_screening',
        version: '2027-01-01',
        granted,
      });
      expect(result.success, String(granted)).toBe(false);
    }
    expect(Object.keys(ConsentStateSchema.shape).sort()).toEqual([
      'contentPolicy',
      'needed',
      'privacyPolicy',
      'terms',
    ]);
  });

  it('a version is 1 to 32 characters', () => {
    expect(
      RecordConsentBodySchema.safeParse({ kind: 'terms', version: '', granted: true }).success,
    ).toBe(false);
    expect(
      RecordConsentBodySchema.safeParse({ kind: 'terms', version: 'v'.repeat(33), granted: true })
        .success,
    ).toBe(false);
  });
});

describe('RecordAgeSignalBody', () => {
  it('RecordAgeSignalBody refuses the self tier', () => {
    expect(
      RecordAgeSignalBodySchema.safeParse({ result: 'adult', sourceTier: 'self' }).success,
    ).toBe(false);
    for (const result of ['adult', 'under_18', 'under_13']) {
      expect(RecordAgeSignalBodySchema.safeParse({ result, sourceTier: 'declared' }).success).toBe(
        true,
      );
    }
  });
});

describe('handle and onboarding bodies', () => {
  it('CheckHandleQuery refuses 41 characters', () => {
    expect(CheckHandleQuerySchema.safeParse({ handle: 'h'.repeat(41) }).success).toBe(false);
    expect(CheckHandleQuerySchema.safeParse({ handle: 'h'.repeat(40) }).success).toBe(true);
    expect(CheckHandleQuerySchema.safeParse({ handle: '' }).success).toBe(false);
  });

  it('only the optional steps can be skipped', () => {
    expect(SkipOnboardingStepBodySchema.safeParse({ step: 'photo' }).success).toBe(true);
    expect(SkipOnboardingStepBodySchema.safeParse({ step: 'location' }).success).toBe(true);
    expect(SkipOnboardingStepBodySchema.safeParse({ step: 'handle' }).success).toBe(false);
  });
});

describe('SetLocationBody', () => {
  it('the location body takes a point or an address', () => {
    expect(
      SetLocationBodySchema.parse({ lat: 30.004321, lng: -39.995678, precision: 'exact' }),
    ).toEqual({
      lat: 30.004321,
      lng: -39.995678,
      precision: 'exact',
    });
    expect(SetLocationBodySchema.parse({ lat: -90, lng: 180, precision: 'approx' })).toEqual({
      lat: -90,
      lng: 180,
      precision: 'approx',
    });
    expect(SetLocationBodySchema.parse({ address: '  100 Fixture Way, Fixture City  ' })).toEqual({
      address: '100 Fixture Way, Fixture City',
    });

    expect(fieldIssues(SetLocationBodySchema.safeParse({}))).toEqual([
      { path: 'lat', code: 'custom', params: { code: 'required' } },
      { path: 'lng', code: 'custom', params: { code: 'required' } },
      { path: 'precision', code: 'custom', params: { code: 'required' } },
    ]);
    expect(fieldIssues(SetLocationBodySchema.safeParse({ address: 'ab' }))).toEqual([
      { path: 'address', code: 'too_small', params: undefined },
    ]);
    expect(fieldIssues(SetLocationBodySchema.safeParse({ address: 'a'.repeat(201) }))).toEqual([
      { path: 'address', code: 'too_big', params: undefined },
    ]);
    expect(
      fieldIssues(SetLocationBodySchema.safeParse({ lat: 91, lng: 0, precision: 'exact' })),
    ).toEqual([{ path: 'lat', code: 'too_big', params: undefined }]);
    expect(
      fieldIssues(SetLocationBodySchema.safeParse({ lat: 0, lng: -181, precision: 'exact' })),
    ).toEqual([{ path: 'lng', code: 'too_small', params: undefined }]);
    expect(fieldIssues(SetLocationBodySchema.safeParse({ address: 'x y z', lat: 1 }))).toEqual([
      { path: 'lat', code: 'custom', params: { code: 'not_allowed' } },
    ]);
    expect(
      fieldIssues(
        SetLocationBodySchema.safeParse({ address: 'x y z', lat: 1, lng: 1, precision: 'exact' }),
      ).map((issue) => issue.path),
    ).toEqual(['lat', 'lng', 'precision']);
    expect(
      fieldIssues(SetLocationBodySchema.safeParse({ lat: 1, lng: 1, precision: 'fast' })),
    ).toEqual([{ path: 'precision', code: 'invalid_value', params: undefined }]);
    expect(SetLocationBodySchema.safeParse({ lat: '1', lng: 1, precision: 'exact' }).success).toBe(
      false,
    );
  });

  it('a body key is never required by the schema', () => {
    expect(optionalKeys(SetLocationBodySchema).sort()).toEqual([
      'address',
      'lat',
      'lng',
      'precision',
    ]);
  });
});

describe('component ids', () => {
  it('component ids equal the type names', () => {
    // The two social pieces are spread into Me and ExportFile and are not components of their own.
    const spread = new Set(['MeSocialFieldsSchema', 'ExportFileSocialSectionsSchema']);
    const named = Object.entries(me).flatMap(([name, value]) =>
      name.endsWith('Schema') && value instanceof z.ZodType && !spread.has(name)
        ? [{ name, schema: value }]
        : [],
    );
    expect(named.length).toBeGreaterThan(20);
    for (const { name, schema } of named) {
      expect(schema.meta()?.id).toBe(name.slice(0, -'Schema'.length));
    }
    expect(me.MeSocialFieldsSchema.meta()?.id).toBeUndefined();
    expect(ExportFileSocialSectionsSchema.meta()?.id).toBeUndefined();
  });
});

describe('social pieces of Me and ExportFile', () => {
  const ON = { enabled: true, message: null };

  it('kill switches are the client switches', () => {
    expect(Object.keys(me.KillSwitchesSchema.shape)).toEqual([
      'signupsOpen',
      'postingOpen',
      'uploadsOpen',
      'webVideoOpen',
      'dmsOpen',
      'sharesOpen',
      'protectedChats',
      'protectedFiles',
      'protectedGroups',
      'protectedLinking',
      'protectedRecovery',
      'protectedOnly',
    ]);
    expect(me.FlagStateSchema.parse(ON)).toEqual(ON);
    const off = { enabled: false, message: 'Fixture pause message.' };
    expect(me.FlagStateSchema.parse(off)).toEqual(off);
    expect(me.FlagStateSchema.safeParse({ enabled: false }).success).toBe(false);
  });

  it('the social pieces stand alone', () => {
    const fields = {
      tagPolicy: 'following',
      bioHeld: false,
      flags: {
        signupsOpen: ON,
        postingOpen: ON,
        uploadsOpen: ON,
        webVideoOpen: { enabled: false, message: null },
        dmsOpen: ON,
        sharesOpen: ON,
        protectedChats: ON,
        protectedFiles: ON,
        protectedGroups: ON,
        protectedLinking: ON,
        protectedRecovery: ON,
        protectedOnly: ON,
      },
    };
    expect(me.MeSocialFieldsSchema.parse(fields)).toEqual(fields);
    expect(me.MeSocialFieldsSchema.safeParse({ ...fields, tagPolicy: 'friends' }).success).toBe(
      false,
    );
    expect(me.TagPolicySchema.options).toEqual(['everyone', 'following', 'none']);
    const at = '2027-01-15T10:00:00.000Z';
    const sections = {
      posts: [
        {
          id: USER_ID,
          kind: 'post',
          caption: null,
          status: 'live',
          createdAt: at,
          repostOf: null,
          sharedOfficeId: null,
          shared: null,
          tags: [{ targetType: 'user', targetId: USER_ID }],
          mediaUrls: ['https://example.test/posts/fixture/1080.jpg'],
          slides: [{ position: 0, design: { v: 1 } }],
        },
      ],
      comments: [
        { id: USER_ID, postId: USER_ID, body: 'Fixture comment.', status: 'live', createdAt: at },
      ],
      likes: [{ postId: USER_ID, createdAt: at }],
      blocks: [{ handle: null, createdAt: at }],
      reportsFiled: [
        {
          targetType: 'post',
          targetId: USER_ID,
          reason: 'spam',
          note: null,
          status: 'open',
          createdAt: at,
        },
      ],
      copyrightStrikes: [{ noticeRef: 'fixture-notice-1', upheldAt: at, withdrawnAt: null }],
    };
    expect(ExportFileSocialSectionsSchema.parse(sections)).toEqual(sections);
    const empty = {
      posts: [],
      comments: [],
      likes: [],
      blocks: [],
      reportsFiled: [],
      copyrightStrikes: [],
    };
    expect(ExportFileSocialSectionsSchema.parse(empty)).toEqual(empty);
    expect(ExportFileSocialSectionsSchema.safeParse({ ...empty, likes: undefined }).success).toBe(
      false,
    );
  });
});

describe('notification settings', () => {
  it('notification settings order', () => {
    expect(SettableNotificationTypeSchema.options).toEqual([
      'like',
      'comment',
      'reply',
      'repost',
      'follow',
      'tag',
      'help_offer',
      'new_filing',
      'public_declaration',
      'claim_prompt',
      'new_registration',
      'new_vote',
      'new_money',
      'result_certified',
      'holder_changed',
      'deadline_reminder',
      'deadline_changed',
      'claim_decision',
      'report_outcome',
      'account_notice',
      'message',
    ]);
    expect(SettableNotificationTypeSchema.options).toHaveLength(21);
    expect([...EMAIL_CHANNEL_TYPES]).toEqual([
      'deadline_reminder',
      'deadline_changed',
      'account_notice',
    ]);
  });

  it('the settings list every type once', () => {
    const items = SettableNotificationTypeSchema.options.map((type) => ({
      type,
      push: true,
      email: (EMAIL_CHANNEL_TYPES as readonly string[]).includes(type) ? false : null,
    }));
    const settings = { items, messagePreviews: true };
    expect(NotificationSettingsSchema.parse(settings)).toEqual(settings);
    expect(
      NotificationSettingsSchema.safeParse({ items: items.slice(1), messagePreviews: true })
        .success,
    ).toBe(false);
    expect(NotificationSettingsSchema.safeParse({ items }).success).toBe(false);
  });

  it('the news of offices takes push only', () => {
    for (const type of [
      'new_registration',
      'new_vote',
      'new_money',
      'result_certified',
      'holder_changed',
    ] as const) {
      expect(
        UpdateNotificationSettingsBodySchema.safeParse({ items: [{ type, push: false }] }).success,
        type,
      ).toBe(true);
      expect(
        fieldIssues(
          UpdateNotificationSettingsBodySchema.safeParse({ items: [{ type, email: true }] }),
        ),
        type,
      ).toEqual([{ path: 'items.0.email', code: 'custom', params: { code: 'not_allowed' } }]);
    }
    const every = SettableNotificationTypeSchema.options.map((type) => ({ type, push: true }));
    expect(UpdateNotificationSettingsBodySchema.safeParse({ items: every }).success).toBe(true);
  });

  it('settings update', () => {
    expect(
      fieldIssues(
        UpdateNotificationSettingsBodySchema.safeParse({ items: [{ type: 'like', email: true }] }),
      ),
    ).toEqual([{ path: 'items.0.email', code: 'custom', params: { code: 'not_allowed' } }]);
    expect(
      fieldIssues(
        UpdateNotificationSettingsBodySchema.safeParse({
          items: [
            { type: 'deadline_reminder', email: true },
            { type: 'deadline_reminder', push: false },
          ],
        }),
      ),
    ).toEqual([{ path: 'items.1.type', code: 'custom', params: { code: 'not_allowed' } }]);
    const seventeen = Array.from({ length: 17 }, () => ({ type: 'like', push: true }));
    expect(UpdateNotificationSettingsBodySchema.safeParse({ items: seventeen }).success).toBe(
      false,
    );
    expect(UpdateNotificationSettingsBodySchema.parse({})).toEqual({});
    expect(UpdateNotificationSettingsBodySchema.parse({ messagePreviews: false })).toEqual({
      messagePreviews: false,
    });
    const update = {
      items: [
        { type: 'deadline_reminder', email: true },
        { type: 'like', push: false },
      ],
    };
    expect(UpdateNotificationSettingsBodySchema.parse(update)).toEqual(update);
    expect(
      UpdateNotificationSettingsBodySchema.safeParse({
        items: [{ type: 'admin_alert', push: true }],
      }).success,
    ).toBe(false);
  });

  it('push token body', () => {
    for (const token of ['ExponentPushToken[abc]', 'ExpoPushToken[abc]']) {
      expect(
        RegisterPushTokenBodySchema.safeParse({ token, timezone: 'America/Chicago' }).success,
        token,
      ).toBe(true);
    }
    const tooLong = `ExponentPushToken[${'a'.repeat(238)}]`;
    expect(tooLong).toHaveLength(257);
    for (const token of ['ExponentPushToken[]', tooLong, 'abc']) {
      expect(
        RegisterPushTokenBodySchema.safeParse({ token, timezone: 'America/Chicago' }).success,
        token,
      ).toBe(false);
    }
    expect(
      fieldIssues(
        RegisterPushTokenBodySchema.safeParse({
          token: 'ExpoPushToken[abc]',
          timezone: 'Not/AZone',
        }),
      ),
    ).toEqual([{ path: 'timezone', code: 'custom', params: { code: 'invalid_format' } }]);
    expect(
      RegisterPushTokenBodySchema.safeParse({
        token: 'ExpoPushToken[abc]',
        timezone: 'a'.repeat(65),
      }).success,
    ).toBe(false);
  });

  it('Me holds the notification keys', () => {
    for (const key of ['notificationSettings', 'unreadNotifications', 'calendarFeedEnabled']) {
      expect(Object.keys(MeSchema.shape), key).toContain(key);
    }
    for (const count of [0, 1000]) {
      expect(MeSchema.safeParse({ ...NEW_USER_ME, unreadNotifications: count }).success).toBe(true);
    }
    for (const count of [-1, 1001, 2.5]) {
      expect(
        MeSchema.safeParse({ ...NEW_USER_ME, unreadNotifications: count }).success,
        String(count),
      ).toBe(false);
    }
    const withoutFeed = Object.fromEntries(
      Object.entries(NEW_USER_ME).filter(([key]) => key !== 'calendarFeedEnabled'),
    );
    expect(MeSchema.safeParse(withoutFeed).success).toBe(false);
    expect(
      MeSchema.safeParse({
        ...NEW_USER_ME,
        notificationSettings: { ...DEFAULT_SETTINGS, items: DEFAULT_SETTINGS.items.slice(1) },
      }).success,
    ).toBe(false);
  });
});

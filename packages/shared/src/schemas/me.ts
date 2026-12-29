import { z } from 'zod';
import { ISSUES_MAX, ISSUES_MIN, STARRED_MAX } from '../constants/accounts.ts';
import { isValidTimeZone } from '../time/zone.ts';
import { DistrictRefSchema } from './civic.ts';
import { InstantSchema, MediaSchema } from './common.ts';
import { DmPolicySchema } from './dm-policy.ts';

// Response schemas send every key, with null for a value not known (L-wire-format); request schemas drop
// unknown keys.

/** The onboarding steps in order; `done` once onboarding is finished. */
export const OnboardingStepSchema = z
  .enum(['photo', 'handle', 'issues', 'location', 'done'])
  .meta({ id: 'OnboardingStep' });

export type OnboardingStep = z.infer<typeof OnboardingStepSchema>;

/** Why an account is suspended; the one definition of the enum. */
export const SuspendedReasonSchema = z
  .enum(['content_policy', 'spam', 'impersonation', 'copyright', 'under_18', 'legal', 'other'])
  .meta({ id: 'SuspendedReason' });

export type SuspendedReason = z.infer<typeof SuspendedReasonSchema>;

/** The kinds of consent a user records (L-age-consent): the three agreements (D-900). */
export const ConsentKindSchema = z
  .enum(['terms', 'content_policy', 'privacy_policy'])
  .meta({ id: 'ConsentKind' });

export type ConsentKind = z.infer<typeof ConsentKindSchema>;

/** One issue a user picked, and whether they starred it. */
export const UserIssueSchema = z
  .object({ issueId: z.string(), starred: z.boolean() })
  .meta({ id: 'UserIssue' });

export type UserIssue = z.infer<typeof UserIssueSchema>;

/**
 * How an account's age was checked (L-age-consent, D-897): `store_signal` is the store's adult signal with
 * its tier; `none` is a sign-up with no signal, which claims no result and has no tier. `self_declared`
 * with the tier `self` is read only from records made while sign-up asked a birth month.
 */
export const AgeRecordSchema = z
  .object({
    method: z.enum(['store_signal', 'self_declared', 'none']),
    sourceTier: z.enum(['confirmed', 'declared', 'self']).nullable(),
    checkedAt: InstantSchema,
  })
  .meta({ id: 'AgeRecord' });

export type AgeRecord = z.infer<typeof AgeRecordSchema>;

/** The version of one agreement the user last agreed to, beside the current one (L-age-consent). */
export const DocumentConsentSchema = z
  .object({ agreedVersion: z.string().nullable(), currentVersion: z.string() })
  .meta({ id: 'DocumentConsent' });

export type DocumentConsent = z.infer<typeof DocumentConsentSchema>;

/** The user's agreements and the agreements to ask again (L-age-consent). */
export const ConsentStateSchema = z
  .object({
    terms: DocumentConsentSchema,
    contentPolicy: DocumentConsentSchema,
    privacyPolicy: DocumentConsentSchema,
    needed: z.array(z.enum(['terms', 'content_policy', 'privacy_policy'])),
  })
  .meta({ id: 'ConsentState' });

export type ConsentState = z.infer<typeof ConsentStateSchema>;

/** The session in use: its platform, sign-in time, expiry and the end of its sensitive-action window (L-session). */
export const SessionStateSchema = z
  .object({
    platform: z.enum(['ios', 'android', 'web']),
    authenticatedAt: InstantSchema,
    expiresAt: InstantSchema,
    sensitiveActionsUntil: InstantSchema,
  })
  .meta({ id: 'SessionState' });

export type SessionState = z.infer<typeof SessionStateSchema>;

/** Four numbers: west, south, east, north (or the minimum and maximum x and y of a projected box). */
const BoxSchema = z.tuple([z.number(), z.number(), z.number(), z.number()]);

/** The user's stored location, as the rail and the settings read it (D-529). */
export const LocationStateSchema = z
  .object({
    isSet: z.boolean(),
    precision: z.enum(['exact', 'approx']).nullable(),
    districtCount: z.number().int(),
    bbox: BoxSchema.nullable(),
    placeName: z.string().nullable(),
    officeCount: z.number().int(),
    needsConfirmation: z.boolean(),
  })
  .meta({ id: 'LocationState' });

export type LocationState = z.infer<typeof LocationStateSchema>;

/** The notification types a user can switch, in the order the settings list them; `message` is a push only. */
export const SettableNotificationTypeSchema = z
  .enum([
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
  ])
  .meta({ id: 'SettableNotificationType' });

export type SettableNotificationType = z.infer<typeof SettableNotificationTypeSchema>;

const SETTABLE_TYPE_COUNT = SettableNotificationTypeSchema.options.length;

/** The three types with an email channel; every other type has push only. */
export const EMAIL_CHANNEL_TYPES = [
  'deadline_reminder',
  'deadline_changed',
  'account_notice',
] as const satisfies readonly SettableNotificationType[];

/** One type's switches; `email` is null for a type with no email channel. */
export const NotificationChannelSettingSchema = z
  .object({
    type: SettableNotificationTypeSchema,
    push: z.boolean(),
    email: z.boolean().nullable(),
  })
  .meta({ id: 'NotificationChannelSetting' });

export type NotificationChannelSetting = z.infer<typeof NotificationChannelSettingSchema>;

/** Every switchable type once, in the settings order, and whether pushes show message text. */
export const NotificationSettingsSchema = z
  .object({
    items: z.array(NotificationChannelSettingSchema).length(SETTABLE_TYPE_COUNT),
    messagePreviews: z.boolean(),
  })
  .meta({ id: 'NotificationSettings' });

export type NotificationSettings = z.infer<typeof NotificationSettingsSchema>;

/** Who may tag the user in a post. */
export const TagPolicySchema = z.enum(['everyone', 'following', 'none']).meta({ id: 'TagPolicy' });

export type TagPolicy = z.infer<typeof TagPolicySchema>;

/** One kill switch as the client sees it: on or off, with the message to show while off. */
export const FlagStateSchema = z
  .object({ enabled: z.boolean(), message: z.string().nullable() })
  .meta({ id: 'FlagState' });

export type FlagState = z.infer<typeof FlagStateSchema>;

/** The six user-facing kill switches; the screening and logging switches are never sent. */
export const KillSwitchesSchema = z
  .object({
    signupsOpen: FlagStateSchema,
    postingOpen: FlagStateSchema,
    uploadsOpen: FlagStateSchema,
    webVideoOpen: FlagStateSchema,
    dmsOpen: FlagStateSchema,
    /** Sharing to one's followers (D-1160). */
    sharesOpen: FlagStateSchema,
  })
  .meta({ id: 'KillSwitches' });

export type KillSwitches = z.infer<typeof KillSwitchesSchema>;

/** The keys of `Me` for the social layer, spread into `MeSchema`. */
export const MeSocialFieldsSchema = z.object({
  tagPolicy: TagPolicySchema,
  bioHeld: z.boolean(),
  flags: KillSwitchesSchema,
});

export type MeSocialFields = z.infer<typeof MeSocialFieldsSchema>;

/** The signed-in user's own view of their account; never sent for another user. */
export const MeSchema = z
  .object({
    id: z.uuid(),
    handle: z.string().nullable(),
    name: z.string().nullable(),
    bio: z.string().nullable(),
    link: z.string().nullable(),
    avatar: MediaSchema.nullable(),
    avatarPending: z.boolean(),
    email: z.string().nullable(),
    emailStatus: z.enum(['ok', 'bounced', 'complained', 'disabled']),
    signInMethods: z.array(z.enum(['email', 'apple', 'google'])),
    role: z.enum(['user', 'admin']),
    status: z.enum(['active', 'suspended']),
    suspension: z.object({ reason: SuspendedReasonSchema, since: InstantSchema }).nullable(),
    onboardingStep: OnboardingStepSchema,
    onboardedAt: InstantSchema.nullable(),
    createdAt: InstantSchema,
    newAccountUntil: InstantSchema,
    handleChangeAvailableAt: InstantSchema.nullable(),
    issues: z.array(UserIssueSchema),
    locale: z.string(),
    age: AgeRecordSchema.nullable(),
    consents: ConsentStateSchema,
    session: SessionStateSchema,
    location: LocationStateSchema,
    notificationSettings: NotificationSettingsSchema,
    // D-435: capped at 1,000.
    unreadNotifications: z.number().int().min(0).max(1000),
    calendarFeedEnabled: z.boolean(),
    ...MeSocialFieldsSchema.shape,
    personalize: z.boolean(),
    dmPolicy: DmPolicySchema,
    acceptsHelp: z.boolean(),
  })
  .meta({ id: 'Me' });

export type Me = z.infer<typeof MeSchema>;

/** One district the user's location resolved to, with its outline for the district reveal (D-210). */
export const ViewerDistrictSchema = z
  .object({
    district: DistrictRefSchema,
    approximate: z.boolean(),
    outline: z.object({ svg: z.string(), bbox: BoxSchema }).nullable(),
    // [lng, lat]
    labelPoint: z.tuple([z.number(), z.number()]).nullable(),
  })
  .meta({ id: 'ViewerDistrict' });

export type ViewerDistrict = z.infer<typeof ViewerDistrictSchema>;

/** The answer of `GET /v1/me/districts` (E-ME-18): the viewer's own districts, exact first. */
export const GetMyDistrictsResponseSchema = z
  .object({ districts: z.array(ViewerDistrictSchema) })
  .meta({ id: 'GetMyDistrictsResponse' });

export type GetMyDistrictsResponse = z.infer<typeof GetMyDistrictsResponseSchema>;

/** The answer of `PUT /v1/me/location` (E-ME-13): the stored districts, their counts and the account. */
export const LocationResultSchema = z
  .object({
    outcome: z.enum(['matched', 'not_covered_yet']),
    territory: z.enum(['PR', 'GU', 'VI', 'AS', 'MP']).nullable(),
    districts: z.array(ViewerDistrictSchema),
    exactDistrictCount: z.number().int(),
    officeCount: z.number().int(),
    me: MeSchema,
  })
  .meta({ id: 'LocationResult' });

export type LocationResult = z.infer<typeof LocationResultSchema>;

const LOCATION_POINT_KEYS = ['lat', 'lng', 'precision'] as const;

/**
 * The body of `PUT /v1/me/location` (E-ME-13): a point with its precision, or a typed address, never
 * both. One object with a refinement, so every refusal names its field.
 */
export const SetLocationBodySchema = z
  .object({
    // z.number() refuses infinite values.
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
    precision: z.enum(['exact', 'approx']).optional(),
    address: z.string().trim().min(3).max(200).optional(),
  })
  .superRefine((body, ctx) => {
    const hasAddress = body.address !== undefined;
    for (const key of LOCATION_POINT_KEYS) {
      const present = body[key] !== undefined;
      if (hasAddress && present) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          params: { code: 'not_allowed' },
          message: 'A point is not sent with an address.',
        });
      } else if (!hasAddress && !present) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          params: { code: 'required' },
          message: 'A point needs its latitude, longitude and precision.',
        });
      }
    }
  })
  .meta({ id: 'SetLocationBody' });

export type SetLocationBody = z.infer<typeof SetLocationBodySchema>;

/** Whether a handle can be taken, with the normalised handle and the reason it cannot (L-handle-service). */
export const HandleCheckSchema = z
  .object({
    handle: z.string(),
    available: z.boolean(),
    reason: z.enum(['invalid', 'reserved', 'taken']).nullable(),
  })
  .meta({ id: 'HandleCheck' });

export type HandleCheck = z.infer<typeof HandleCheckSchema>;

/** One data export request and its file's state (E-ME-04, E-ME-05). */
export const DataExportViewSchema = z
  .object({
    id: z.uuid(),
    status: z.enum(['queued', 'ready', 'failed', 'expired']),
    requestedAt: InstantSchema,
    readyAt: InstantSchema.nullable(),
    expiresAt: InstantSchema.nullable(),
  })
  .meta({ id: 'DataExportView' });

export type DataExportView = z.infer<typeof DataExportViewSchema>;

/** The newest export request and when another may be asked for (E-ME-05). */
export const DataExportStatusSchema = z
  .object({ export: DataExportViewSchema.nullable(), nextRequestAt: InstantSchema.nullable() })
  .meta({ id: 'DataExportStatus' });

export type DataExportStatus = z.infer<typeof DataExportStatusSchema>;

/** A short-lived signed link to the export file (E-ME-06). */
export const ExportDownloadSchema = z
  .object({ url: z.string(), expiresAt: InstantSchema })
  .meta({ id: 'ExportDownload' });

export type ExportDownload = z.infer<typeof ExportDownloadSchema>;

/** When the account's deletion was asked for and when it completes (L-account-deletion). */
export const AccountDeletionViewSchema = z
  .object({ deletionRequestedAt: InstantSchema, completesBy: InstantSchema })
  .meta({ id: 'AccountDeletionView' });

export type AccountDeletionView = z.infer<typeof AccountDeletionViewSchema>;

/**
 * The export file's sections for the social layer, spread into `ExportFileSchema` once the export job
 * writes them. Every section is present and `[]` when it has no rows.
 */
export const ExportFileSocialSectionsSchema = z.object({
  posts: z.array(
    z.object({
      id: z.uuid(),
      kind: z.string(),
      caption: z.string().nullable(),
      status: z.string(),
      createdAt: InstantSchema,
      repostOf: z.uuid().nullable(),
      sharedOfficeId: z.uuid().nullable(),
      /** What a share names: its kind and the public key of the thing (D-1160). */
      shared: z.object({ type: z.string(), key: z.string() }).nullable(),
      tags: z.array(z.object({ targetType: z.string(), targetId: z.uuid() })),
      mediaUrls: z.array(z.string()),
      // The design of each slide as stored, by its place in the post from 0. Read as written, so a
      // file never fails on a design an older version made.
      slides: z.array(z.object({ position: z.int(), design: z.record(z.string(), z.unknown()) })),
    }),
  ),
  comments: z.array(
    z.object({
      id: z.uuid(),
      postId: z.uuid(),
      body: z.string(),
      status: z.string(),
      createdAt: InstantSchema,
    }),
  ),
  likes: z.array(z.object({ postId: z.uuid(), createdAt: InstantSchema })),
  blocks: z.array(z.object({ handle: z.string().nullable(), createdAt: InstantSchema })),
  reportsFiled: z.array(
    z.object({
      targetType: z.string(),
      targetId: z.uuid(),
      reason: z.string(),
      note: z.string().nullable(),
      status: z.string(),
      createdAt: InstantSchema,
    }),
  ),
  copyrightStrikes: z.array(
    z.object({
      noticeRef: z.string(),
      upheldAt: InstantSchema,
      withdrawnAt: InstantSchema.nullable(),
    }),
  ),
});

export type ExportFileSocialSections = z.infer<typeof ExportFileSocialSectionsSchema>;

/**
 * The JSON file of a data export; every section is present and `[]` when it has no rows. The account
 * section never holds the calendar token hash, and sign-in methods never hold a subject, token or client id.
 */
export const ExportFileSchema = z
  .object({
    formatVersion: z.literal(1),
    generatedAt: InstantSchema,
    account: z.object({
      id: z.uuid(),
      handle: z.string().nullable(),
      name: z.string().nullable(),
      bio: z.string().nullable(),
      link: z.string().nullable(),
      avatarUrl: z.string().nullable(),
      email: z.string().nullable(),
      locale: z.string(),
      status: z.string(),
      dmPolicy: z.string(),
      tagPolicy: z.string(),
      personalize: z.boolean(),
      acceptsHelp: z.boolean(),
      notificationSettings: NotificationSettingsSchema,
      locationPrecision: z.string().nullable(),
      createdAt: InstantSchema,
      onboardedAt: InstantSchema.nullable(),
      age: z
        .object({
          method: z.string(),
          result: z.string().nullable(),
          sourceTier: z.string().nullable(),
          checkedAt: InstantSchema,
        })
        .nullable(),
    }),
    signInMethods: z.array(
      z.object({ provider: z.string(), email: z.string().nullable(), createdAt: InstantSchema }),
    ),
    consents: z.array(
      z.object({
        kind: z.string(),
        version: z.string(),
        granted: z.boolean(),
        platform: z.string(),
        createdAt: InstantSchema,
      }),
    ),
    issues: z.array(UserIssueSchema),
    districts: z.array(z.object({ id: z.uuid(), name: z.string() })),
    follows: z.array(
      z.object({ targetType: z.string(), targetId: z.uuid(), createdAt: InstantSchema }),
    ),
    bookmarks: z.array(
      z.strictObject({ officeId: z.uuid(), slug: z.string(), createdAt: InstantSchema }),
    ),
    declarations: z.array(
      z.object({
        id: z.uuid(),
        officeId: z.uuid(),
        electionId: z.uuid().nullable(),
        isPublic: z.boolean(),
        ballotLine: z.string().nullable(),
        // The stored plan state as it is; required, as every key of the file is.
        planState: z.unknown().refine((value) => value !== undefined),
        createdAt: z.iso.datetime(),
        endedAt: z.iso.datetime().nullable(),
      }),
    ),
    posts: ExportFileSocialSectionsSchema.shape.posts,
    comments: ExportFileSocialSectionsSchema.shape.comments,
    likes: ExportFileSocialSectionsSchema.shape.likes,
    blocks: ExportFileSocialSectionsSchema.shape.blocks,
    reportsFiled: ExportFileSocialSectionsSchema.shape.reportsFiled,
    fieldReportsFiled: z.array(
      z.strictObject({
        officeId: z.uuid(),
        field: z.string().nullable(),
        message: z.string().nullable(),
        sourceUrl: z.string().nullable(),
        status: z.string(),
        createdAt: InstantSchema,
      }),
    ),
    copyrightStrikes: ExportFileSocialSectionsSchema.shape.copyrightStrikes,
    // The items the user hid from their feed, and their feed weights.
    feedHides: z.array(z.object({ itemKey: z.string(), createdAt: z.iso.datetime() })),
    affinities: z.array(z.object({ kind: z.string(), key: z.string(), weight: z.number() })),
    // Every message the user can still see, by conversation; a photo is `hasPhoto`, never a link or
    // key (PCM-43, D-488).
    conversations: z.array(
      z.object({
        id: z.uuid(),
        otherHandle: z.string().nullable(),
        messages: z.array(
          z.object({
            id: z.uuid(),
            fromMe: z.boolean(),
            body: z.string().nullable(),
            hasPhoto: z.boolean(),
            /** A video or a file; the name only of a file this person sent. */
            attachment: z
              .object({ kind: z.enum(['video', 'file']), name: z.string().nullable() })
              .nullable(),
            sharedType: z.string().nullable(),
            sharedId: z.uuid().nullable(),
            createdAt: z.string(),
          }),
        ),
      }),
    ),
    // Every claim the user made, with the website, sender address and code they sent (D-798).
    claims: z.array(
      z.strictObject({
        personId: z.uuid(),
        evidence: z.string().nullable(),
        website: z.string(),
        senderEmail: z.string(),
        code: z.string(),
        status: z.string(),
        createdAt: InstantSchema,
        decidedAt: InstantSchema.nullable(),
      }),
    ),
    // The person the user owns, with only the links the user set; null when none.
    claimedPerson: z
      .strictObject({
        slug: z.string(),
        website: z.string().nullable(),
        donateUrl: z.string().nullable(),
        volunteerUrl: z.string().nullable(),
      })
      .nullable(),
    // Every "I'll help" offer the user made, by the candidate's handle.
    helpOffersMade: z.array(
      z.strictObject({
        candidateHandle: z.string().nullable(),
        createdAt: InstantSchema,
        withdrawnAt: InstantSchema.nullable(),
      }),
    ),
    // Every record report the user filed; never the deciding admin or the decision note.
    recordReportsFiled: z.array(
      z.strictObject({
        targetType: z.string(),
        targetKey: z.string(),
        sourceUrl: z.string(),
        reason: z.string(),
        note: z.string().nullable(),
        status: z.string(),
        resolution: z.string().nullable(),
        createdAt: InstantSchema,
        decidedAt: InstantSchema.nullable(),
      }),
    ),
    // Every reply the user wrote on a person's record, by the person's slug and the issue.
    repliesWritten: z.array(
      z.strictObject({
        personSlug: z.string(),
        issueId: z.string(),
        body: z.string(),
        createdAt: InstantSchema,
        updatedAt: InstantSchema,
      }),
    ),
    // The rooms the user is or was in, without a word on anybody else in them.
    rooms: z.array(
      z.strictObject({
        kind: z.enum(['discussion', 'group']),
        /** Null for a room that is hidden or whose record has no page. */
        title: z.string().nullable(),
        role: z.enum(['owner', 'admin', 'member']),
        joinedAt: InstantSchema,
        leftAt: InstantSchema.nullable(),
        muted: z.boolean(),
      }),
    ),
  })
  .meta({ id: 'ExportFile' });

export type ExportFile = z.infer<typeof ExportFileSchema>;

/**
 * The body of `PATCH /v1/me` (E-ME-02): an omitted key leaves the value, `null` clears it. Lengths are as
 * sent; the profile text rules apply their own limits after normalising. `email`, `role` and every
 * other unknown key are dropped.
 */
export const UpdateMeBodySchema = z
  .object({
    name: z.string().max(200).nullable().optional(),
    bio: z.string().max(400).nullable().optional(),
    // Above the link rule's own limit, so an over-long link reaches that rule and answers invalid_format (E-ME-02).
    link: z.string().max(2048).nullable().optional(),
    avatarUploadKey: z.string().min(1).max(200).nullable().optional(),
    locale: z.literal('en').optional(),
    tagPolicy: TagPolicySchema.optional(),
    personalize: z.boolean().optional(),
    dmPolicy: DmPolicySchema.optional(),
    acceptsHelp: z.boolean().optional(),
  })
  .meta({ id: 'UpdateMeBody' });

export type UpdateMeBody = z.infer<typeof UpdateMeBodySchema>;

/** The query of `GET /v1/handles/check` (E-ME-07): the handle as typed, before normalising. */
export const CheckHandleQuerySchema = z
  .object({ handle: z.string().min(1).max(40) })
  .meta({ id: 'CheckHandleQuery' });

export type CheckHandleQuery = z.infer<typeof CheckHandleQuerySchema>;

/** The body of `PUT /v1/me/handle` (E-ME-08): the handle as typed, before normalising. */
export const SetHandleBodySchema = z
  .object({ handle: z.string().min(1).max(40) })
  .meta({ id: 'SetHandleBody' });

export type SetHandleBody = z.infer<typeof SetHandleBodySchema>;

/** The body of `PUT /v1/me/issues` (E-ME-09): the whole set of picks, each issue once, with a few starred. */
export const SetIssuesBodySchema = z
  .object({
    issues: z
      .array(
        z.object({
          issueId: z
            .string()
            .min(1)
            .max(64)
            .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
          starred: z.boolean(),
        }),
      )
      .min(ISSUES_MIN)
      .max(ISSUES_MAX),
  })
  .superRefine((body, ctx) => {
    const ids = new Set(body.issues.map((pick) => pick.issueId));
    if (ids.size !== body.issues.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['issues'],
        params: { code: 'invalid_value' },
        message: 'An issue is picked twice.',
      });
    }
    if (body.issues.filter((pick) => pick.starred).length > STARRED_MAX) {
      ctx.addIssue({
        code: 'custom',
        path: ['issues'],
        params: { code: 'too_many' },
        message: 'Too many issues are starred.',
      });
    }
  })
  .meta({ id: 'SetIssuesBody' });

export type SetIssuesBody = z.infer<typeof SetIssuesBodySchema>;

/** The body of `POST /v1/me/onboarding/skip` (E-ME-10): one of the two optional steps. */
export const SkipOnboardingStepBodySchema = z
  .object({ step: z.enum(['photo', 'location']) })
  .meta({ id: 'SkipOnboardingStepBody' });

export type SkipOnboardingStepBody = z.infer<typeof SkipOnboardingStepBodySchema>;

/** The body of `POST /v1/me/consents` (E-ME-11); an agreement cannot be withdrawn. */
export const RecordConsentBodySchema = z
  .object({
    kind: ConsentKindSchema,
    version: z.string().min(1).max(32),
    granted: z.boolean(),
  })
  .superRefine((body, ctx) => {
    if (!body.granted) {
      ctx.addIssue({
        code: 'custom',
        path: ['granted'],
        params: { code: 'not_allowed' },
        message: 'An agreement cannot be withdrawn.',
      });
    }
  })
  .meta({ id: 'RecordConsentBody' });

export type RecordConsentBody = z.infer<typeof RecordConsentBodySchema>;

/** The body of `POST /v1/me/age` (E-ME-12): the band a store age signal reported, never the raw signal. */
export const RecordAgeSignalBodySchema = z
  .object({
    result: z.enum(['adult', 'under_18', 'under_13']),
    sourceTier: z.enum(['confirmed', 'declared']),
  })
  .meta({ id: 'RecordAgeSignalBody' });

export type RecordAgeSignalBody = z.infer<typeof RecordAgeSignalBodySchema>;

/** The body of `POST /v1/me/push-tokens` (E-ME-15): an Expo push token and the device's zone (D-173). */
export const RegisterPushTokenBodySchema = z
  .object({
    token: z
      .string()
      .max(256)
      .regex(/^Expo(nent)?PushToken\[[^\]]{1,200}\]$/),
    timezone: z
      .string()
      .max(64)
      .refine(isValidTimeZone, {
        params: { code: 'invalid_format' },
        message: 'The zone is not a known time zone.',
      }),
  })
  .meta({ id: 'RegisterPushTokenBody' });

export type RegisterPushTokenBody = z.infer<typeof RegisterPushTokenBodySchema>;

const EMAIL_CHANNEL_TYPE_SET: ReadonlySet<SettableNotificationType> = new Set(EMAIL_CHANNEL_TYPES);

/**
 * The body of `PATCH /v1/me/notification-settings` (E-ME-16): an omitted item or key leaves that
 * setting unchanged. `email` is allowed only for the three types with an email channel, and each type
 * appears at most once.
 */
export const UpdateNotificationSettingsBodySchema = z
  .object({
    items: z
      .array(
        z.object({
          type: SettableNotificationTypeSchema,
          push: z.boolean().optional(),
          email: z.boolean().optional(),
        }),
      )
      .max(SETTABLE_TYPE_COUNT)
      .optional(),
    messagePreviews: z.boolean().optional(),
  })
  .superRefine((body, ctx) => {
    const seen = new Set<SettableNotificationType>();
    (body.items ?? []).forEach((item, index) => {
      if (item.email !== undefined && !EMAIL_CHANNEL_TYPE_SET.has(item.type)) {
        ctx.addIssue({
          code: 'custom',
          path: ['items', index, 'email'],
          params: { code: 'not_allowed' },
          message: 'This type has no email channel.',
        });
      }
      if (seen.has(item.type)) {
        ctx.addIssue({
          code: 'custom',
          path: ['items', index, 'type'],
          params: { code: 'not_allowed' },
          message: 'A type appears twice.',
        });
      }
      seen.add(item.type);
    });
  })
  .meta({ id: 'UpdateNotificationSettingsBody' });

export type UpdateNotificationSettingsBody = z.infer<typeof UpdateNotificationSettingsBodySchema>;

/** The body of `POST /v1/me/export` (E-ME-04): empty. */
export const RequestExportBodySchema = z.object({}).meta({ id: 'RequestExportBody' });

export type RequestExportBody = z.infer<typeof RequestExportBodySchema>;

// The nudge ids live here, beside the body that carries them, because the event module imports this
// file; `events/app-events.ts` exports the same binding with its schema.

/** The ids of the nudges; the list is closed (L-app-events, D-470, D-530). */
export const NUDGE_IDS = [
  'after_run',
  'after_follow_office',
  'messages_inbox',
  'after_post',
  'activity_empty',
  'public_page',
  'right_rail',
] as const;

export type NudgeId = (typeof NUDGE_IDS)[number];

// E-ME-17: at most 20 events a call.
const APP_EVENTS_PER_CALL_MAX = 20;

/** The body of `POST /v1/me/events` (E-ME-17): nudge events from the client, 1 to 20. */
export const RecordAppEventsBodySchema = z
  .object({
    events: z
      .array(
        z.object({
          name: z.enum(['nudge_shown', 'nudge_clicked', 'nudge_dismissed']),
          nudge: z.enum(NUDGE_IDS),
        }),
      )
      .min(1)
      .max(APP_EVENTS_PER_CALL_MAX),
  })
  .meta({ id: 'RecordAppEventsBody' });

export type RecordAppEventsBody = z.infer<typeof RecordAppEventsBodySchema>;

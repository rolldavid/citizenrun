import { z } from 'zod';
import { InstantSchema } from './common.ts';
import { NotificationSettingsSchema, UserIssueSchema } from './me.ts';

// The file with a person's data. Only the job that writes it reads this.

/**
 * What a person wrote in rooms, for the file with their data: their own words alone. Of a message they
 * answered only that there was one, and of an attachment its kind and the name they gave a file.
 */
export const ExportRoomMessagesSchema = z.array(
  z.strictObject({
    id: z.uuid(),
    room: z.strictObject({
      kind: z.enum(['discussion', 'group']),
      /** Null for a room that is hidden or whose record has no page. */
      title: z.string().nullable(),
    }),
    body: z.string().nullable(),
    attachment: z
      .strictObject({ kind: z.enum(['photo', 'video', 'file']), name: z.string().nullable() })
      .nullable(),
    sharedType: z.enum(['office', 'person']).nullable(),
    sharedId: z.uuid().nullable(),
    isReply: z.boolean(),
    createdAt: InstantSchema,
  }),
);

export type ExportRoomMessages = z.infer<typeof ExportRoomMessagesSchema>;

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
    roomMessages: ExportRoomMessagesSchema,
  })
  .meta({ id: 'ExportFile' });

export type ExportFile = z.infer<typeof ExportFileSchema>;

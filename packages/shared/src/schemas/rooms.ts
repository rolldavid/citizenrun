import { z } from 'zod';
import { MediaSchema } from './common.ts';
import {
  DiscussionStateSchema,
  DiscussionSubjectSchema,
  SubjectKindSchema,
} from './discussions.ts';

// The rooms: the way into a discussion, and a room as its member sees it.

/** The record of a discussion with its photo and whether it still takes new members. */
export const RoomSubjectSchema = DiscussionSubjectSchema.extend({
  photo: MediaSchema.nullable(),
  /** The credit of `photo`, shown with it; null when it has none. */
  photoCredit: z.string().nullable(),
  /** The type of the office, or of the office that gives a person their place; null without one. */
  officeTypeId: z.string().nullable(),
  /** `ended`: a retired office or person, or a government that is over. */
  standing: z.enum(['current', 'ended']),
}).meta({ id: 'RoomSubject' });

export type RoomSubject = z.infer<typeof RoomSubjectSchema>;

/** One membership of one person: it counts up with every entry. */
const EpochSchema = z.number().int().min(1);

/** What Discuss needs on the page of a record. */
export const DiscussionDoorSchema = z
  .object({
    subject: RoomSubjectSchema,
    state: DiscussionStateSchema,
    /** Only of a membership, present or ended. */
    roomId: z.uuid().nullable(),
    /** The same; Rejoin sends it back. */
    epoch: EpochSchema.nullable(),
  })
  .meta({ id: 'DiscussionDoor' });

export type DiscussionDoor = z.infer<typeof DiscussionDoorSchema>;

export const DiscussionParamsSchema = z
  .object({ kind: SubjectKindSchema, id: z.uuid() })
  .meta({ id: 'DiscussionParams' });

export type DiscussionParams = z.infer<typeof DiscussionParamsSchema>;

/** Any text: an id that is none answers like a room nobody may see. */
export const RoomParamsSchema = z.object({ id: z.string() }).meta({ id: 'RoomParams' });

export type RoomParams = z.infer<typeof RoomParamsSchema>;

/** The membership the person saw when they pressed Leave or Rejoin. */
export const RoomEpochBodySchema = z
  .strictObject({ epoch: EpochSchema })
  .meta({ id: 'RoomEpochBody' });

export type RoomEpochBody = z.infer<typeof RoomEpochBodySchema>;

export const LeftRoomSchema = z
  .object({ state: z.literal('left'), epoch: EpochSchema })
  .meta({ id: 'LeftRoom' });

export type LeftRoom = z.infer<typeof LeftRoomSchema>;

const PositionSchema = z.number().int().min(0);

/** Whether the viewer may write now, and with what. */
export const SendStateSchema = z
  .discriminatedUnion('can', [
    z.object({
      can: z.literal(true),
      attachments: z.array(z.enum(['photo', 'video', 'file'])),
      links: z.boolean(),
      slowModeSeconds: z.number().int().min(0),
      nextAt: z.iso.datetime().nullable(),
    }),
    z.object({
      can: z.literal(false),
      reason: z.enum(['read_only', 'archived', 'moved', 'paused', 'restricted']),
      until: z.iso.datetime().nullable(),
    }),
  ])
  .meta({ id: 'SendState' });

export type SendState = z.infer<typeof SendStateSchema>;

/** A room as its active member sees it. */
export const RoomViewSchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(['group', 'discussion']),
    title: z.string(),
    /** Null for a group. */
    subject: RoomSubjectSchema.nullable(),
    /** The record whose discussion goes on in place of this one: what Discuss opens. */
    movedTo: DiscussionSubjectSchema.nullable(),
    audience: z.enum(['any_member_signed_in', 'invited_members']),
    epoch: EpochSchema,
    role: z.enum(['owner', 'admin', 'member']),
    muted: z.boolean(),
    lastReadPosition: PositionSchema,
    /** The newest position this viewer may see. */
    latestPosition: PositionSchema,
    revision: PositionSchema,
    send: SendStateSchema,
    /** Of a group only; always null for a discussion. */
    memberCount: z.number().int().min(0).nullable(),
  })
  .meta({ id: 'RoomView' });

export type RoomView = z.infer<typeof RoomViewSchema>;

/** A room by its link: all of it for a member, and only what it is about for anybody else. */
export const RoomAccessSchema = z
  .discriminatedUnion('access', [
    z.object({ access: z.literal('member'), room: RoomViewSchema }),
    z.object({ access: z.literal('none'), subject: DiscussionSubjectSchema }),
  ])
  .meta({ id: 'RoomAccess' });

export type RoomAccess = z.infer<typeof RoomAccessSchema>;

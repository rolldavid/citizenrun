import { z } from 'zod';
import { INVITEES_PER_REQUEST } from '../rooms/limits.ts';
import { groupNameOf } from '../rooms/group-name.ts';
import { InstantSchema } from './common.ts';
import { RoomViewSchema } from './rooms.ts';
import { UserSummarySchema } from './users.ts';

// Groups: people a member invited. An invitation tells the name of the group and who invites, and
// nothing about who is in it. Of a private group it tells how many they are.

/**
 * Whom this is about in a private group, also where the two do not see each other; null in any other. Every
 * device in such a group has the accounts of its people with the keys.
 */
const AccountSchema = z.uuid().nullable();

/** The name as it is stored: visible characters on one line, no link. */
const GroupNameSchema = z.string().transform((raw, ctx) => {
  const named = groupNameOf(raw);
  if (!named.ok) {
    ctx.issues.push({
      code: 'custom',
      input: raw,
      message: named.code,
      params: { code: named.code },
    });
    return z.NEVER;
  }
  return named.name;
});

const InviteeIdsSchema = z.array(z.uuid()).min(1).max(INVITEES_PER_REQUEST);

export const CreateGroupBodySchema = z
  .strictObject({
    /** Made by the app once for each group: a repeated request makes no second one. */
    createKey: z.uuid(),
    name: GroupNameSchema,
    inviteeIds: InviteeIdsSchema,
  })
  .meta({ id: 'CreateGroupBody' });

export type CreateGroupBody = z.infer<typeof CreateGroupBodySchema>;

export const RenameGroupBodySchema = z
  .strictObject({ name: GroupNameSchema })
  .meta({ id: 'RenameGroupBody' });

export type RenameGroupBody = z.infer<typeof RenameGroupBodySchema>;

export const InviteBodySchema = z
  .strictObject({ inviteeIds: InviteeIdsSchema })
  .meta({ id: 'InviteBody' });

export type InviteBody = z.infer<typeof InviteBodySchema>;

/** An invitation as those who run the group see it. That it was declined is never told. */
export const SentInvitationSchema = z
  .object({
    id: z.uuid(),
    invitee: UserSummarySchema.nullable(),
    account: AccountSchema,
    createdAt: InstantSchema,
    expiresAt: InstantSchema,
  })
  .meta({ id: 'SentInvitation' });

export type SentInvitation = z.infer<typeof SentInvitationSchema>;

export const SentInvitationsSchema = z
  .object({ invitations: z.array(SentInvitationSchema) })
  .meta({ id: 'SentInvitations' });

export type SentInvitations = z.infer<typeof SentInvitationsSchema>;

const CursorSchema = z.string().max(512);

export const SentInvitationsPageSchema = z
  .object({ invitations: z.array(SentInvitationSchema), nextCursor: CursorSchema.nullable() })
  .meta({ id: 'SentInvitationsPage' });

export type SentInvitationsPage = z.infer<typeof SentInvitationsPageSchema>;

export const CreateGroupResponseSchema = z
  .object({ room: RoomViewSchema, invitations: z.array(SentInvitationSchema) })
  .meta({ id: 'CreateGroupResponse' });

export type CreateGroupResponse = z.infer<typeof CreateGroupResponseSchema>;

/** An invitation as the invited person sees it. */
export const InvitationViewSchema = z
  .object({
    id: z.uuid(),
    groupName: z.string(),
    inviter: UserSummarySchema,
    /** The next three are of a private group, and null of any other. The yes on the device names the room. */
    roomId: z.uuid().nullable(),
    /** How many are in it, without the invited. */
    people: z.int().nonnegative().nullable(),
    isFull: z.boolean().nullable(),
    createdAt: InstantSchema,
    expiresAt: InstantSchema,
  })
  .meta({ id: 'InvitationView' });

export type InvitationView = z.infer<typeof InvitationViewSchema>;

export const InvitationsPageSchema = z
  .object({ invitations: z.array(InvitationViewSchema), nextCursor: CursorSchema.nullable() })
  .meta({ id: 'InvitationsPage' });

export type InvitationsPage = z.infer<typeof InvitationsPageSchema>;

export const AcceptInvitationResponseSchema = z
  .object({ room: RoomViewSchema })
  .meta({ id: 'AcceptInvitationResponse' });

export type AcceptInvitationResponse = z.infer<typeof AcceptInvitationResponseSchema>;

/** Somebody in a group. Requests name a member by `ref`. `user` is null for a person who is hidden. */
export const GroupMemberSchema = z
  .object({
    ref: z.uuid(),
    user: UserSummarySchema.nullable(),
    account: AccountSchema,
    role: z.enum(['owner', 'admin', 'member']),
  })
  .meta({ id: 'GroupMember' });

export type GroupMember = z.infer<typeof GroupMemberSchema>;

export const GroupMembersPageSchema = z
  .object({ members: z.array(GroupMemberSchema), nextCursor: CursorSchema.nullable() })
  .meta({ id: 'GroupMembersPage' });

export type GroupMembersPage = z.infer<typeof GroupMembersPageSchema>;

export const ChatCursorQuerySchema = z
  .object({ cursor: CursorSchema.optional() })
  .meta({ id: 'ChatCursorQuery' });

export type ChatCursorQuery = z.infer<typeof ChatCursorQuerySchema>;

export const GroupMemberParamsSchema = z
  .object({ id: z.string(), ref: z.uuid() })
  .meta({ id: 'GroupMemberParams' });

export type GroupMemberParams = z.infer<typeof GroupMemberParamsSchema>;

export const GroupRoleBodySchema = z
  .strictObject({ role: z.enum(['admin', 'member']) })
  .meta({ id: 'GroupRoleBody' });

export type GroupRoleBody = z.infer<typeof GroupRoleBodySchema>;

export const TransferGroupBodySchema = z
  .strictObject({ toRef: z.uuid() })
  .meta({ id: 'TransferGroupBody' });

export type TransferGroupBody = z.infer<typeof TransferGroupBodySchema>;

export const InvitationParamsSchema = z.object({ id: z.uuid() }).meta({ id: 'InvitationParams' });

export type InvitationParams = z.infer<typeof InvitationParamsSchema>;

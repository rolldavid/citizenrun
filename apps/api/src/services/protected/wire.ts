import * as wire from '@citizenrun/messaging/schemas/protected';
import { z } from 'zod';

// The shapes of the routes of protected chats, by name.

export type ProtectedChangeBody = z.infer<typeof wire.ProtectedChangeBodySchema>;
export type ProtectedChatBody = z.infer<typeof wire.ProtectedChatBodySchema>;
export type ProtectedClaimBody = z.infer<typeof ClaimBodySchema>;
export type ProtectedClaimed = z.infer<typeof wire.ProtectedClaimedSchema>;
export type ProtectedDeviceList = z.infer<typeof DeviceListSchema>;
export type ProtectedDevices = z.infer<typeof wire.ProtectedDevicesSchema>;
export type ProtectedEnvelopes = z.infer<typeof wire.ProtectedEnvelopesSchema>;
export type ProtectedFetchBody = z.infer<typeof wire.ProtectedFetchBodySchema>;
export type ProtectedFetchedBody = z.infer<typeof wire.ProtectedFetchedBodySchema>;
export type ProtectedIdentities = z.infer<typeof IdentitiesSchema>;
export type ProtectedIdentitiesBody = z.infer<typeof IdentitiesBodySchema>;
export type ProtectedInvitation = z.infer<typeof wire.ProtectedInvitationSchema>;
export type ProtectedMessageState = z.infer<typeof wire.ProtectedMessageStateSchema>;
export type ProtectedPackagesBody = z.infer<typeof wire.ProtectedPackagesBodySchema>;
export type ProtectedPairing = z.infer<typeof wire.ProtectedPairingSchema>;
export type ProtectedPairingAnswerBody = z.infer<typeof wire.ProtectedPairingAnswerBodySchema>;
export type ProtectedPeople = z.infer<typeof wire.ProtectedPeopleSchema>;
export type ProtectedProofBody = z.infer<typeof wire.ProtectedProofBodySchema>;
export type ProtectedProofValue = z.infer<typeof wire.ProtectedProofValueSchema>;
export type ProtectedQueue = z.infer<typeof wire.ProtectedQueueSchema>;
export type ProtectedQueuePage = z.infer<typeof wire.ProtectedQueuePageSchema>;
export type ProtectedStartBody = z.infer<typeof wire.ProtectedStartBodySchema>;
export type ProtectedTreesBody = z.infer<typeof wire.ProtectedTreesBodySchema>;
export type ProtectedTextBody = z.infer<typeof wire.ProtectedTextBodySchema>;

/** With `request`, a random id, the same request sent again gets the same answer for some minutes. */
export const ClaimBodySchema = wire.ProtectedClaimBodySchema.extend({
  request: z.uuid().optional(),
}).meta({ id: 'ProtectedClaimBody' });

/**
 * With `proofs` the lists come with what the key log says of them. An app without the keys of the log
 * refuses a list that has a proof beside it, so it does not ask and gets none.
 */
export const IdentitiesBodySchema = wire.ProtectedIdentitiesBodySchema.extend({
  proofs: z.boolean().optional(),
}).meta({ id: 'ProtectedIdentitiesBody' });

/** Beside a proof of a handle stands which handle it is for: the one the account had at that moment. */
export const DeviceListSchema = wire.ProtectedDeviceListSchema.extend({
  provenHandle: z.string().optional(),
}).meta({ id: 'ProtectedDeviceList' });
export const IdentitiesSchema = z
  .object({ lists: z.array(DeviceListSchema) })
  .meta({ id: 'ProtectedIdentities' });

// Of the key log. The package has a schema for its proofs, and none yet for these three answers.
const LogProofSchema = wire.ProtectedDeviceListSchema.shape.proof.unwrap();
export const KeyLogStateSchema = LogProofSchema.omit({ type: true, bytes: true }).meta({
  id: 'KeyLogState',
});
export const KeyLogOwnSchema = z
  .object({ account: LogProofSchema, handle: LogProofSchema.nullable() })
  .meta({ id: 'KeyLogOwn' });
export const KeyLogStepsSchema = z.object({ proof: z.string() }).meta({ id: 'KeyLogSteps' });
export type KeyLogState = z.infer<typeof KeyLogStateSchema>;
export type KeyLogOwn = z.infer<typeof KeyLogOwnSchema>;

import * as wire from '@citizenrun/messaging/schemas/protected';
import { InstantSchema } from '@citizenrun/shared';
import { z } from 'zod';

// The shapes of the routes of protected chats, by name.

export type ProtectedChangeBody = z.infer<typeof wire.ProtectedChangeBodySchema>;
export type ProtectedChatBody = z.infer<typeof wire.ProtectedChatBodySchema>;
export type ProtectedClaimBody = z.infer<typeof ClaimBodySchema>;
export type ProtectedClaimed = z.infer<typeof wire.ProtectedClaimedSchema>;
export type ProtectedCopies = z.infer<typeof wire.ProtectedCopiesSchema>;
export type ProtectedCopyFronts = z.infer<typeof wire.ProtectedCopyFrontsSchema>;
export type ProtectedCopyKeys = z.infer<typeof wire.ProtectedCopyKeysSchema>;
export type ProtectedCopyBody = z.infer<typeof wire.ProtectedCopyBodySchema>;
export type ProtectedCopyPieces = z.infer<typeof wire.ProtectedCopyPiecesSchema>;
export type ProtectedDeviceList = z.infer<typeof DeviceListSchema>;
export type ProtectedDevices = z.infer<typeof wire.ProtectedDevicesSchema>;
export type ProtectedEnvelopes = z.infer<typeof wire.ProtectedEnvelopesSchema>;
export type ProtectedFetchBody = z.infer<typeof wire.ProtectedFetchBodySchema>;
export type ProtectedFetchedBody = z.infer<typeof wire.ProtectedFetchedBodySchema>;
export type ProtectedIdentities = z.infer<typeof IdentitiesSchema>;
export type ProtectedIdentitiesBody = z.infer<typeof IdentitiesBodySchema>;
export type ProtectedInvitation = z.infer<typeof wire.ProtectedInvitationSchema>;
export type ProtectedMessageState = z.infer<typeof wire.ProtectedMessageStateSchema>;
export type ProtectedEntryBody = z.infer<typeof wire.ProtectedEntryBodySchema>;
export type ProtectedPackagesBody = z.infer<typeof wire.ProtectedPackagesBodySchema>;
export type ProtectedPairing = z.infer<typeof wire.ProtectedPairingSchema>;
export type ProtectedPairingAnswerBody = z.infer<typeof wire.ProtectedPairingAnswerBodySchema>;
export type ProtectedPeople = z.infer<typeof wire.ProtectedPeopleSchema>;
export type ProtectedProofBody = z.infer<typeof wire.ProtectedProofBodySchema>;
export type ProtectedProofValue = z.infer<typeof wire.ProtectedProofValueSchema>;
export type ProtectedQueue = z.infer<typeof wire.ProtectedQueueSchema>;
export type ProtectedQueuePage = z.infer<typeof wire.ProtectedQueuePageSchema>;
export type ProtectedResetBody = z.infer<typeof wire.ProtectedResetBodySchema>;
export type ProtectedStorePart = z.infer<typeof StorePartSchema>;
export type ProtectedStorePartBody = z.infer<typeof wire.ProtectedStorePartBodySchema>;
export type ProtectedStoreEndBody = z.infer<typeof wire.ProtectedStoreEndBodySchema>;
export type ProtectedStoreOpenBody = z.infer<typeof wire.ProtectedStoreOpenBodySchema>;
export type ProtectedStoresAside = z.infer<typeof wire.ProtectedStoresAsideSchema>;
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

const [partOpen, partAside, partOver, partNone] = wire.ProtectedStorePartSchema.options;
/** Beside chats that stay closed stands until when a yes opens them: null where there is no end to that. */
export const StorePartSchema = z
  .discriminatedUnion('state', [
    partOpen,
    partAside.extend({ until: InstantSchema.nullable() }),
    partOver,
    partNone,
  ])
  .meta({ id: 'ProtectedStorePart' });

/** The older keys or front pieces of a sealed copy: those of a key below the version `before`. */
export const CopyKeysQuerySchema = z
  .strictObject({
    copy: z.uuid(),
    before: z.coerce.number().int().min(1).max(2_147_483_647),
  })
  .meta({ id: 'ProtectedCopyKeysQuery' });
export type CopyKeysQuery = z.infer<typeof CopyKeysQuerySchema>;

/** Which pieces of a sealed copy: those below `before`, the newest first. */
export const CopyPiecesQuerySchema = z
  .strictObject({
    copy: z.uuid(),
    before: z.coerce.number().int().min(1).max(2_147_483_647),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .meta({ id: 'ProtectedCopyPiecesQuery' });
export type CopyPiecesQuery = z.infer<typeof CopyPiecesQuerySchema>;

/** The form that uploads a large piece. */
export const CopyUploadSchema = z
  .object({ upload: z.object({ url: z.string(), fields: z.record(z.string(), z.string()) }) })
  .meta({ id: 'ProtectedCopyUpload' });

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

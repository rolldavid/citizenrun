import type * as wire from '@citizenrun/messaging/schemas/protected';
import type { z } from 'zod';

// The shapes of the routes of protected chats, by name.

export type ProtectedChangeBody = z.infer<typeof wire.ProtectedChangeBodySchema>;
export type ProtectedChatBody = z.infer<typeof wire.ProtectedChatBodySchema>;
export type ProtectedClaimBody = z.infer<typeof wire.ProtectedClaimBodySchema>;
export type ProtectedClaimed = z.infer<typeof wire.ProtectedClaimedSchema>;
export type ProtectedDeviceList = z.infer<typeof wire.ProtectedDeviceListSchema>;
export type ProtectedDevices = z.infer<typeof wire.ProtectedDevicesSchema>;
export type ProtectedEnvelopes = z.infer<typeof wire.ProtectedEnvelopesSchema>;
export type ProtectedFetchBody = z.infer<typeof wire.ProtectedFetchBodySchema>;
export type ProtectedFetchedBody = z.infer<typeof wire.ProtectedFetchedBodySchema>;
export type ProtectedIdentities = z.infer<typeof wire.ProtectedIdentitiesSchema>;
export type ProtectedIdentitiesBody = z.infer<typeof wire.ProtectedIdentitiesBodySchema>;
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
export type ProtectedTextBody = z.infer<typeof wire.ProtectedTextBodySchema>;

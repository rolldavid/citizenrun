import * as wire from '@citizenrun/messaging/schemas/protected';
import type { Handler } from 'hono';
import type { z } from 'zod';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import type { ApiEnv as RouterEnv, ApiRoute } from '../../router.ts';
import {
  addEntry,
  answerPairing,
  givePackages,
  giveProofValue,
  openPairing,
  readOwnDevices,
  readOwnPairing,
  resetIdentity,
  signInDevice,
} from '../../services/protected/devices.ts';
import { claim, readIdentities } from '../../services/protected/people.ts';
import {
  ClaimBodySchema,
  IdentitiesBodySchema,
  IdentitiesSchema,
} from '../../services/protected/wire.ts';
import {
  CHANGE_BODY_BYTES,
  COPY_KEYS_BODY_BYTES,
  openTo,
  protectedRoute,
} from '../protected-route.ts';

// The devices of protected chats: the own ones, and what others need of them.

/** `GET /v1/chat-devices`: the own devices; 404 for an account that never had one. */
const listChatDevicesRoute = protectedRoute({
  method: 'get',
  path: '/chat-devices',
  operationId: 'listChatDevices',
  says: 'The own devices with the signed list they stand on.',
  rateLimit: 'protected.read',
  answer: wire.ProtectedDevicesSchema,
  errors: ['not_found'],
});

const listChatDevicesHandler =
  (deps: Deps): Handler<RouterEnv> =>
  async (c) => {
    const viewer = await openTo(deps, c);
    return respond(c, wire.ProtectedDevicesSchema, await readOwnDevices(deps, viewer));
  };

/** `POST /v1/chat-devices/proofs`: a value to sign. */
const giveChatDeviceValueRoute = protectedRoute({
  method: 'post',
  path: '/chat-devices/proofs',
  operationId: 'giveChatDeviceValue',
  says: 'A value for this session, which a device signs once.',
  rateLimit: 'protected.devices',
  answer: wire.ProtectedProofValueSchema,
  errors: [],
});

const giveChatDeviceValueHandler =
  (deps: Deps): Handler<RouterEnv> =>
  async (c) => {
    const viewer = await openTo(deps, c);
    return respond(c, wire.ProtectedProofValueSchema, await giveProofValue(deps, viewer));
  };

/** `POST /v1/chat-devices/proofs/answer`: ties the session to the device that signed the value. */
const answerChatDeviceValueRoute = protectedRoute({
  method: 'post',
  path: '/chat-devices/proofs/answer',
  operationId: 'answerChatDeviceValue',
  says: 'The session belongs to that device.',
  rateLimit: 'protected.devices',
  body: wire.ProtectedProofBodySchema,
  errors: ['proof_invalid', 'device_not_active'],
});

const answerChatDeviceValueHandler =
  (
    deps: Deps,
  ): Handler<
    RouterEnv,
    string,
    {
      in: { json: unknown };
      out: { json: z.infer<typeof wire.ProtectedProofBodySchema> };
    }
  > =>
  async (c) => {
    const viewer = await openTo(deps, c);
    const body = c.req.valid('json');
    await signInDevice(deps, viewer, body);
    return c.body(null, 204);
  };

/** `POST /v1/chat-devices/entries`: the next signed entry of the own list. */
const addChatDeviceEntryRoute = protectedRoute({
  method: 'post',
  path: '/chat-devices/entries',
  operationId: 'addChatDeviceEntry',
  says: 'The entry is the newest of the list.',
  rateLimit: 'protected.entries',
  bodyLimitBytes: COPY_KEYS_BODY_BYTES,
  body: wire.ProtectedEntryBodySchema,
  answer: wire.ProtectedEntryTakenSchema,
  errors: [
    'signature_invalid',
    'list_changed',
    'list_ahead',
    'list_full',
    'device_not_active',
    'id_conflict',
    'passkey_touch_required',
    'wait_after_return',
    'daily_limit_reached',
    'copy_moved',
    'copy_invalid',
    'copy_full',
  ],
});

const addChatDeviceEntryHandler =
  (
    deps: Deps,
  ): Handler<
    RouterEnv,
    string,
    {
      in: { json: unknown };
      out: { json: z.infer<typeof wire.ProtectedEntryBodySchema> };
    }
  > =>
  async (c) => {
    const viewer = await openTo(deps, c);
    const body = c.req.valid('json');
    return respond(c, wire.ProtectedEntryTakenSchema, {
      number: await addEntry(deps, viewer, body),
    });
  };

/** `POST /v1/chat-devices/packages`: packages with which others bring this device in. */
const giveChatPackagesRoute = protectedRoute({
  method: 'post',
  path: '/chat-devices/packages',
  operationId: 'giveChatPackages',
  says: 'The packages are kept.',
  rateLimit: 'protected.write',
  bodyLimitBytes: 256 * 1024,
  body: wire.ProtectedPackagesBodySchema,
  answer: wire.ProtectedPackagesLeftSchema,
  errors: ['signature_invalid', 'clock_wrong', 'device_not_active', 'daily_limit_reached'],
});

const giveChatPackagesHandler =
  (
    deps: Deps,
  ): Handler<
    RouterEnv,
    string,
    {
      in: { json: unknown };
      out: { json: z.infer<typeof wire.ProtectedPackagesBodySchema> };
    }
  > =>
  async (c) => {
    const viewer = await openTo(deps, c);
    const body = c.req.valid('json');
    return respond(c, wire.ProtectedPackagesLeftSchema, {
      left: await givePackages(deps, viewer, body.packages),
    });
  };

/** `POST /v1/chat-devices/pairings`: a new device asks to be let in. */
const openChatPairingRoute = protectedRoute({
  method: 'post',
  path: '/chat-devices/pairings',
  operationId: 'openChatPairing',
  says: 'A device of the same account can answer it until then.',
  rateLimit: 'protected.devices',
  body: wire.ProtectedPairingBodySchema,
  answer: wire.ProtectedPairingOpenSchema,
  errors: ['daily_limit_reached'],
});

const openChatPairingHandler =
  (
    deps: Deps,
  ): Handler<
    RouterEnv,
    string,
    {
      in: { json: unknown };
      out: { json: z.infer<typeof wire.ProtectedPairingBodySchema> };
    }
  > =>
  async (c) => {
    const viewer = await openTo(deps, c);
    const body = c.req.valid('json');
    return respond(c, wire.ProtectedPairingOpenSchema, await openPairing(deps, viewer, body));
  };

/** `GET /v1/chat-devices/pairings/{id}`: a pairing of the own account. */
const getChatPairingRoute = protectedRoute({
  method: 'get',
  path: '/chat-devices/pairings/{id}',
  operationId: 'getChatPairing',
  says: 'The pairing, with its answer once there is one.',
  rateLimit: 'protected.read',
  params: wire.ProtectedIdParamsSchema,
  answer: wire.ProtectedPairingSchema,
  errors: ['not_found'],
});

const getChatPairingHandler =
  (
    deps: Deps,
  ): Handler<
    RouterEnv,
    string,
    {
      in: { param: Record<string, string> };
      out: { param: { id: string } };
    }
  > =>
  async (c) => {
    const viewer = await openTo(deps, c);
    const { id } = c.req.valid('param');
    return respond(c, wire.ProtectedPairingSchema, await readOwnPairing(deps, viewer, id));
  };

/** `POST /v1/chat-devices/pairings/{id}`: lets a new device in. */
const answerChatPairingRoute = protectedRoute({
  method: 'post',
  path: '/chat-devices/pairings/{id}',
  operationId: 'answerChatPairing',
  says: 'The new device is on the list and in the own group.',
  rateLimit: 'protected.entries',
  bodyLimitBytes: CHANGE_BODY_BYTES,
  params: wire.ProtectedIdParamsSchema,
  body: wire.ProtectedPairingAnswerBodySchema,
  answer: wire.ProtectedPlaceSchema,
  errors: [
    'not_found',
    'signature_invalid',
    'list_changed',
    'list_ahead',
    'list_full',
    'device_not_active',
    'device_not_in_chat',
    'period_over',
    'epoch_over',
    'members_changed',
    'state_old',
    'tree_missing',
    'too_many_changes',
    'wait_after_return',
    'later',
    'daily_limit_reached',
    'id_conflict',
    'copy_moved',
    'copy_invalid',
    'copy_full',
  ],
});

const answerChatPairingHandler =
  (
    deps: Deps,
  ): Handler<
    RouterEnv,
    string,
    {
      in: { param: Record<string, string>; json: unknown };
      out: { param: { id: string }; json: z.infer<typeof wire.ProtectedPairingAnswerBodySchema> };
    }
  > =>
  async (c) => {
    const viewer = await openTo(deps, c);
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    return respond(c, wire.ProtectedPlaceSchema, await answerPairing(deps, viewer, id, body));
  };

/** `POST /v1/chat-devices/reset`: begins anew without any old device, after a recent sign-in. */
const resetChatIdentityRoute = protectedRoute({
  method: 'post',
  path: '/chat-devices/reset',
  operationId: 'resetChatIdentity',
  says: 'A new list begins, and the old devices are out.',
  rateLimit: 'protected.entries',
  bodyLimitBytes: COPY_KEYS_BODY_BYTES,
  body: wire.ProtectedResetBodySchema,
  errors: [
    'recent_sign_in_required',
    'signature_invalid',
    'list_ahead',
    'list_changed',
    'id_conflict',
    'wait_after_return',
    'daily_limit_reached',
    'copy_moved',
    'copy_invalid',
    'copy_full',
  ],
});

const resetChatIdentityHandler =
  (
    deps: Deps,
  ): Handler<
    RouterEnv,
    string,
    {
      in: { json: unknown };
      out: { json: z.infer<typeof wire.ProtectedResetBodySchema> };
    }
  > =>
  async (c) => {
    const viewer = await openTo(deps, c);
    const body = c.req.valid('json');
    await resetIdentity(deps, viewer, body);
    return c.body(null, 204);
  };

/** `POST /v1/chat-identities`: the signed device lists of people. */
const readChatIdentitiesRoute = protectedRoute({
  method: 'post',
  path: '/chat-identities',
  operationId: 'readChatIdentities',
  says: 'The lists from the entry that is known on. Who has none is left out.',
  rateLimit: 'protected.read',
  body: IdentitiesBodySchema,
  answer: IdentitiesSchema,
  errors: [],
});

const readChatIdentitiesHandler =
  (
    deps: Deps,
  ): Handler<
    RouterEnv,
    string,
    {
      in: { json: unknown };
      out: { json: z.infer<typeof IdentitiesBodySchema> };
    }
  > =>
  async (c) => {
    const viewer = await openTo(deps, c);
    const body = c.req.valid('json');
    return respond(c, IdentitiesSchema, await readIdentities(deps, viewer, body));
  };

/** `POST /v1/chat-packages`: packages of the devices that are to be brought into a chat. */
const claimChatPackagesRoute = protectedRoute({
  method: 'post',
  path: '/chat-packages',
  operationId: 'claimChatPackages',
  says: 'One package of each device that has any.',
  rateLimit: 'protected.packages',
  body: ClaimBodySchema,
  answer: wire.ProtectedClaimedSchema,
  errors: ['not_found', 'device_not_active', 'later'],
});

const claimChatPackagesHandler =
  (
    deps: Deps,
  ): Handler<
    RouterEnv,
    string,
    {
      in: { json: unknown };
      out: { json: z.infer<typeof ClaimBodySchema> };
    }
  > =>
  async (c) => {
    const viewer = await openTo(deps, c);
    const body = c.req.valid('json');
    return respond(c, wire.ProtectedClaimedSchema, await claim(deps, viewer, body));
  };

export const devicesRoutes: readonly (readonly [ApiRoute, (deps: Deps) => Handler<RouterEnv>])[] = [
  [listChatDevicesRoute, listChatDevicesHandler],
  [giveChatDeviceValueRoute, giveChatDeviceValueHandler],
  [answerChatDeviceValueRoute, answerChatDeviceValueHandler],
  [addChatDeviceEntryRoute, addChatDeviceEntryHandler],
  [giveChatPackagesRoute, giveChatPackagesHandler],
  [openChatPairingRoute, openChatPairingHandler],
  [getChatPairingRoute, getChatPairingHandler],
  [answerChatPairingRoute, answerChatPairingHandler],
  [resetChatIdentityRoute, resetChatIdentityHandler],
  [readChatIdentitiesRoute, readChatIdentitiesHandler],
  [claimChatPackagesRoute, claimChatPackagesHandler],
];

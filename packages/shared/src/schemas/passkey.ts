import { z } from 'zod';
import { ConfirmsSchema, SignInIntentSchema, SignupDetailsSchema } from './auth.ts';
import { InstantSchema } from './common.ts';

// What a browser says of a passkey, written out member by member (D-1231, D-1232). Every object here is
// strict: a request that carries anything else, the results of an extension above all, is refused.

const base64Url = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .regex(/^[A-Za-z0-9_-]+$/);

/** A credential id: unpadded base64url of at most 1,023 bytes. */
export const PasskeyIdSchema = base64Url(1364);

// A challenge: 32 random bytes in unpadded base64url (L-keys).
const ChallengeSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

/** How a browser reaches the passkey: `internal`, `hybrid` and the like. */
const TransportsSchema = z.array(z.string().regex(/^[a-z-]{1,32}$/)).max(8);

/** A passkey that was just made. */
export const PasskeyRegistrationSchema = z
  .strictObject({
    id: PasskeyIdSchema,
    type: z.literal('public-key'),
    response: z.strictObject({
      clientDataJSON: base64Url(4096),
      attestationObject: base64Url(16_384),
      transports: TransportsSchema,
    }),
  })
  .meta({ id: 'PasskeyRegistration' });

export type PasskeyRegistration = z.infer<typeof PasskeyRegistrationSchema>;

/** A touch of a passkey that is there. */
export const PasskeyAssertionSchema = z
  .strictObject({
    id: PasskeyIdSchema,
    type: z.literal('public-key'),
    response: z.strictObject({
      clientDataJSON: base64Url(4096),
      authenticatorData: base64Url(4096),
      signature: base64Url(1024),
      userHandle: base64Url(128).nullable(),
    }),
  })
  .meta({ id: 'PasskeyAssertion' });

export type PasskeyAssertion = z.infer<typeof PasskeyAssertionSchema>;

/**
 * What a challenge is for; one made for one purpose is good for no other. `wait`: a passkey that signs in
 * only after the wait, so the way that signed in may be new (D-1257).
 */
export const PasskeyPurposeSchema = z.enum(['sign_in', 'sign_up', 'add', 'prove', 'wait']);

export type PasskeyPurpose = z.infer<typeof PasskeyPurposeSchema>;

/** The body of `POST /v1/auth/passkey/challenge`; `add`, `prove` and `wait` need a session. */
export const StartPasskeyBodySchema = z
  .strictObject({ purpose: PasskeyPurposeSchema })
  .meta({ id: 'StartPasskeyBody' });

export type StartPasskeyBody = z.infer<typeof StartPasskeyBodySchema>;

const KnownPasskeySchema = z.object({ id: PasskeyIdSchema, transports: z.array(z.string()) });

/** What the browser is asked with; good once, for a few minutes. */
export const PasskeyChallengeSchema = z
  .object({
    challenge: z.string(),
    /** The address the passkeys belong to. */
    rpId: z.string(),
    /** The handle of the passkey to be made: random, never the account's id. Null where none is made. */
    userHandle: z.string().nullable(),
    /** The account's passkeys: those that stand in the way of another one, or that may answer. */
    passkeys: z.array(KnownPasskeySchema),
    expiresAt: InstantSchema,
  })
  .meta({ id: 'PasskeyChallenge' });

export type PasskeyChallenge = z.infer<typeof PasskeyChallengeSchema>;

/** The body of `POST /v1/auth/passkey/sign-in`. */
export const SignInWithPasskeyBodySchema = z
  .strictObject({
    challenge: ChallengeSchema,
    credential: PasskeyAssertionSchema,
    intent: SignInIntentSchema.default('sign_in'),
    confirms: ConfirmsSchema.optional(),
  })
  .meta({ id: 'SignInWithPasskeyBody' });

export type SignInWithPasskeyBody = z.infer<typeof SignInWithPasskeyBodySchema>;

/** The body of `POST /v1/auth/passkey/sign-up`; `givesSecret` is null where the browser does not say. */
export const SignUpWithPasskeyBodySchema = z
  .strictObject({
    challenge: ChallengeSchema,
    credential: PasskeyRegistrationSchema,
    givesSecret: z.boolean().nullable(),
    signup: SignupDetailsSchema,
  })
  .meta({ id: 'SignUpWithPasskeyBody' });

export type SignUpWithPasskeyBody = z.infer<typeof SignUpWithPasskeyBodySchema>;

/** The body of `POST /v1/me/passkeys`. */
export const AddPasskeyBodySchema = z
  .strictObject({
    challenge: ChallengeSchema,
    credential: PasskeyRegistrationSchema,
    givesSecret: z.boolean().nullable(),
  })
  .meta({ id: 'AddPasskeyBody' });

export type AddPasskeyBody = z.infer<typeof AddPasskeyBodySchema>;

/** The body of `POST /v1/auth/passkey/prove`. */
export const ProvePasskeyBodySchema = z
  .strictObject({ challenge: ChallengeSchema, credential: PasskeyAssertionSchema })
  .meta({ id: 'ProvePasskeyBody' });

export type ProvePasskeyBody = z.infer<typeof ProvePasskeyBodySchema>;

/** One of the user's own passkeys. */
export const PasskeyViewSchema = z
  .object({
    id: PasskeyIdSchema,
    /** The password manager's name; null when it does not say, or is not one we know. */
    manager: z.string().nullable(),
    /** Whether it reaches the person's other devices. */
    syncs: z.boolean(),
    createdAt: InstantSchema,
    lastUsedAt: InstantSchema.nullable(),
  })
  .meta({ id: 'PasskeyView' });

export type PasskeyView = z.infer<typeof PasskeyViewSchema>;

/** The answer of `GET /v1/me/passkeys`, oldest first. */
export const PasskeyListSchema = z
  .object({ passkeys: z.array(PasskeyViewSchema) })
  .meta({ id: 'PasskeyList' });

export type PasskeyList = z.infer<typeof PasskeyListSchema>;

/**
 * The body of `POST /v1/me/waiting-way-in`: a new passkey, or the code sent to an address, for an
 * account whose only passkey is lost.
 */
export const WaitForWayInBodySchema = z
  .union([
    AddPasskeyBodySchema,
    z.strictObject({
      pendingToken: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
      code: z.string().regex(/^[0-9]{6}$/),
    }),
  ])
  .meta({ id: 'WaitForWayInBody' });

export type WaitForWayInBody = z.infer<typeof WaitForWayInBodySchema>;

/** The ways in that can be taken off besides a passkey. */
export const RemovableSignInMethodSchema = z.enum(['email', 'google']);

export type RemovableSignInMethod = z.infer<typeof RemovableSignInMethodSchema>;

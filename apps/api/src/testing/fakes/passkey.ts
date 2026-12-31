import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import type { PasskeyAssertion, PasskeyRegistration } from '@citizenrun/shared';
import { cbor, sha256 } from './restore-key.ts';
import type { Cbor } from './restore-key.ts';

/** What a test changes in a passkey's answer; every default is what a browser sends. */
export type PasskeyTweaks = {
  type?: string;
  origin?: string;
  rpId?: string;
  challenge?: string;
  flags?: number;
  counter?: number;
  fmt?: string;
  /** The algorithm the public key names. */
  alg?: number;
  /** Signs with another key. */
  signer?: FakePasskey;
  /** The handle a touch names; null when the browser names none. */
  userHandle?: string | null;
};

const USER_PRESENT = 0x01;
const USER_VERIFIED = 0x04;
const BACKUP_ELIGIBLE = 0x08;
const BACKED_UP = 0x10;
const ATTESTED_DATA = 0x40;

/** The flags of a passkey a password manager keeps, touched with the face, a finger or a code. */
export const CHECKED_TOUCH = USER_PRESENT | USER_VERIFIED | BACKUP_ELIGIBLE | BACKED_UP;
/** The same without the check. */
export const UNCHECKED_TOUCH = USER_PRESENT | BACKUP_ELIGIBLE | BACKED_UP;

const APPLE_AAGUID = 'fbfc3007154e4ecc8c0b6e020557d7bd';

/** A software passkey that answers as a browser does for `publicUrl`. */
export class FakePasskey {
  readonly id: string;
  userHandle: string | null = null;
  readonly #rawId = randomBytes(20);
  readonly #privateKey: KeyObject;
  readonly #cose: Map<number, Cbor>;
  readonly #origin: string;
  readonly #rpId: string;
  readonly #aaguid: string;

  constructor(publicUrl: string, options: { algorithm?: 'ES256' | 'RS256'; aaguid?: string } = {}) {
    this.id = this.#rawId.toString('base64url');
    const url = new URL(publicUrl);
    this.#origin = url.origin;
    this.#rpId = url.hostname;
    this.#aaguid = options.aaguid ?? APPLE_AAGUID;
    const pair =
      options.algorithm === 'RS256'
        ? generateKeyPairSync('rsa', { modulusLength: 2048 })
        : generateKeyPairSync('ec', { namedCurve: 'P-256' });
    this.#privateKey = pair.privateKey;
    const jwk = pair.publicKey.export({ format: 'jwk' });
    const bytes = (value: string | undefined): Buffer => Buffer.from(value ?? '', 'base64url');
    this.#cose =
      options.algorithm === 'RS256'
        ? new Map<number, Cbor>([
            [1, 3],
            [3, -257],
            [-1, bytes(jwk.n)],
            [-2, bytes(jwk.e)],
          ])
        : new Map<number, Cbor>([
            [1, 2],
            [3, -7],
            [-1, 1],
            [-2, bytes(jwk.x)],
            [-3, bytes(jwk.y)],
          ]);
  }

  /** The answer to a request to make this passkey under `userHandle`. */
  create(
    options: { challenge: string; userHandle: string | null },
    tweaks: PasskeyTweaks = {},
  ): PasskeyRegistration {
    this.userHandle = options.userHandle;
    const key = new Map(this.#cose);
    if (tweaks.alg !== undefined) {
      key.set(3, tweaks.alg);
    }
    const idLength = Buffer.alloc(2);
    idLength.writeUInt16BE(this.#rawId.length);
    const authData = Buffer.concat([
      this.#authenticatorData(ATTESTED_DATA, tweaks),
      Buffer.from(this.#aaguid, 'hex'),
      idLength,
      this.#rawId,
      cbor(key),
    ]);
    const statement = new Map<string, Cbor>();
    if (tweaks.fmt !== undefined) {
      statement.set('alg', -7);
      statement.set('sig', this.#sign(authData));
    }
    const attestationObject = cbor(
      new Map<string, Cbor>([
        ['fmt', tweaks.fmt ?? 'none'],
        ['attStmt', statement],
        ['authData', authData],
      ]),
    );
    return {
      id: this.id,
      type: 'public-key',
      response: {
        clientDataJSON: this.#clientData('webauthn.create', options.challenge, tweaks).toString(
          'base64url',
        ),
        attestationObject: attestationObject.toString('base64url'),
        transports: ['internal', 'hybrid'],
      },
    };
  }

  /** The answer to a touch over `challenge`. */
  get(challenge: string, tweaks: PasskeyTweaks = {}): PasskeyAssertion {
    const clientData = this.#clientData('webauthn.get', challenge, tweaks);
    const authenticatorData = this.#authenticatorData(0, tweaks);
    const signed = Buffer.concat([authenticatorData, sha256(clientData)]);
    return {
      id: this.id,
      type: 'public-key',
      response: {
        clientDataJSON: clientData.toString('base64url'),
        authenticatorData: authenticatorData.toString('base64url'),
        signature: (tweaks.signer ?? this).#sign(signed).toString('base64url'),
        userHandle: tweaks.userHandle === undefined ? this.userHandle : tweaks.userHandle,
      },
    };
  }

  #sign(data: Uint8Array): Buffer {
    return sign('sha256', data, this.#privateKey);
  }

  #clientData(type: string, challenge: string, tweaks: PasskeyTweaks): Buffer {
    return Buffer.from(
      JSON.stringify({
        type: tweaks.type ?? type,
        challenge: tweaks.challenge ?? challenge,
        origin: tweaks.origin ?? this.#origin,
        crossOrigin: false,
      }),
      'utf8',
    );
  }

  #authenticatorData(extraFlags: number, tweaks: PasskeyTweaks): Buffer {
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(tweaks.counter ?? 0);
    const flags = (tweaks.flags ?? CHECKED_TOUCH) | extraFlags;
    return Buffer.concat([sha256(tweaks.rpId ?? this.#rpId), Buffer.from([flags]), counter]);
  }
}

import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { RESTORE_KEY_RP_ID } from '@citizenrun/shared';
import type { CreateRestoreKeyBody, RestoreSessionBody } from '@citizenrun/shared';

/** The fixture signing certificates of the test app, in the form of ANDROID_CERT_FINGERPRINTS. */
export const FIXTURE_CERT_FINGERPRINT = Array.from({ length: 32 }, () => 'A1').join(':');
export const FIXTURE_UPLOAD_FINGERPRINT = Array.from({ length: 32 }, () => 'B2').join(':');

/** The origin Android writes for an app signed with the certificate. */
export function apkOrigin(fingerprint: string): string {
  const digest = Buffer.from(fingerprint.replaceAll(':', ''), 'hex');
  return `android:apk-key-hash:${digest.toString('base64url')}`;
}

/** What a test changes in a key's answer; every default is what a phone writes. */
export type RestoreKeyTweaks = {
  type?: string;
  origin?: string;
  rpId?: string;
  challenge?: string;
  flags?: number;
  counter?: number;
  /** The attestation format; anything but `none` also carries a statement. */
  fmt?: string;
  /** The COSE algorithm the public key names. */
  alg?: number;
  /** Signs with another key than the one that was registered. */
  signer?: FakeRestoreKey;
};

/** The CBOR values the fakes write. */
export type Cbor = number | string | Uint8Array | Map<number | string, Cbor>;

const FLAG_USER_PRESENT = 0x01;
const FLAG_BACKUP_ELIGIBLE = 0x08;
const FLAG_ATTESTED_DATA = 0x40;
const ES256 = -7;

function cborHead(major: number, value: number): Buffer {
  const prefix = major << 5;
  if (value < 24) {
    return Buffer.from([prefix | value]);
  }
  if (value < 256) {
    return Buffer.from([prefix | 24, value]);
  }
  return Buffer.from([prefix | 25, value >> 8, value & 0xff]);
}

/** The few CBOR forms an attestation object uses. */
export function cbor(value: Cbor): Buffer {
  if (typeof value === 'number') {
    return value >= 0 ? cborHead(0, value) : cborHead(1, -1 - value);
  }
  if (typeof value === 'string') {
    const bytes = Buffer.from(value, 'utf8');
    return Buffer.concat([cborHead(3, bytes.length), bytes]);
  }
  if (value instanceof Uint8Array) {
    return Buffer.concat([cborHead(2, value.length), value]);
  }
  const members = [...value].flatMap(([key, member]) => [cbor(key), cbor(member)]);
  return Buffer.concat([cborHead(5, value.size), ...members]);
}

/** The SHA-256 of `data`. */
export function sha256(data: string | Uint8Array): Buffer {
  return createHash('sha256').update(data).digest();
}

/**
 * A software restore key: an ES256 key pair that answers as Play services does, with user presence,
 * no user verification and a counter of 0.
 */
export class FakeRestoreKey {
  readonly id: string;
  readonly #rawId: Buffer;
  readonly #privateKey: KeyObject;
  readonly #x: Buffer;
  readonly #y: Buffer;

  constructor(id?: string) {
    this.#rawId = id === undefined ? randomBytes(32) : Buffer.from(id, 'base64url');
    this.id = this.#rawId.toString('base64url');
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    this.#privateKey = privateKey;
    const { x, y } = publicKey.export({ format: 'jwk' });
    if (typeof x !== 'string' || typeof y !== 'string') {
      throw new Error('The key pair has no coordinates.');
    }
    this.#x = Buffer.from(x, 'base64url');
    this.#y = Buffer.from(y, 'base64url');
  }

  /** The key's answer to a creation request over `nonce`, as the client sends it. */
  create(nonce: string, tweaks: RestoreKeyTweaks = {}): CreateRestoreKeyBody['credential'] {
    const publicKey = cbor(
      new Map<number, Cbor>([
        [1, 2],
        [3, tweaks.alg ?? ES256],
        [-1, 1],
        [-2, this.#x],
        [-3, this.#y],
      ]),
    );
    const idLength = Buffer.alloc(2);
    idLength.writeUInt16BE(this.#rawId.length);
    const authData = Buffer.concat([
      this.#authenticatorData(FLAG_ATTESTED_DATA, tweaks),
      Buffer.alloc(16),
      idLength,
      this.#rawId,
      publicKey,
    ]);
    const fmt = tweaks.fmt ?? 'none';
    const attestationObject = cbor(
      new Map<string, Cbor>([
        ['fmt', fmt],
        [
          'attStmt',
          fmt === 'none'
            ? new Map<string, Cbor>()
            : new Map<string, Cbor>([
                ['alg', ES256],
                ['sig', this.#sign(authData)],
              ]),
        ],
        ['authData', authData],
      ]),
    );
    return {
      id: this.id,
      type: 'public-key',
      response: {
        clientDataJSON: this.#clientData('webauthn.create', nonce, tweaks).toString('base64url'),
        attestationObject: attestationObject.toString('base64url'),
      },
    };
  }

  /** The key's answer to a get request over `nonce`, as the client sends it. */
  get(nonce: string, tweaks: RestoreKeyTweaks = {}): RestoreSessionBody['credential'] {
    const clientData = this.#clientData('webauthn.get', nonce, tweaks);
    const authenticatorData = this.#authenticatorData(0, tweaks);
    const signed = Buffer.concat([authenticatorData, sha256(clientData)]);
    return {
      id: this.id,
      type: 'public-key',
      response: {
        clientDataJSON: clientData.toString('base64url'),
        authenticatorData: authenticatorData.toString('base64url'),
        signature: (tweaks.signer ?? this).#sign(signed).toString('base64url'),
      },
    };
  }

  #sign(data: Uint8Array): Buffer {
    return sign('sha256', data, this.#privateKey);
  }

  #clientData(type: string, nonce: string, tweaks: RestoreKeyTweaks): Buffer {
    return Buffer.from(
      JSON.stringify({
        type: tweaks.type ?? type,
        challenge: tweaks.challenge ?? nonce,
        origin: tweaks.origin ?? apkOrigin(FIXTURE_CERT_FINGERPRINT),
        androidPackageName: 'org.example.fixture',
      }),
      'utf8',
    );
  }

  #authenticatorData(extraFlags: number, tweaks: RestoreKeyTweaks): Buffer {
    const rpId = tweaks.rpId ?? RESTORE_KEY_RP_ID;
    if (rpId === null) {
      throw new Error('The brand has no domain, so no restore key can be made.');
    }
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(tweaks.counter ?? 0);
    const flags = (tweaks.flags ?? FLAG_USER_PRESENT | FLAG_BACKUP_ELIGIBLE) | extraFlags;
    return Buffer.concat([sha256(rpId), Buffer.from([flags]), counter]);
  }
}

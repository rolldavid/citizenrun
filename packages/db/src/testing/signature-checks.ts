import { createHash, randomUUID } from 'node:crypto';
import type {
  CheckedList,
  CheckedSealed,
  SignatureChecks,
} from '@citizenrun/messaging/server/protected';

// The signature checks of tests: no key and no signature. What a device made is read as it stands, and
// what does not follow from the entry before, or names another device, is refused.

type DeviceClass = CheckedList['newest']['deviceClass'];
export type FakeEntry = {
  account: string;
  identity: string;
  number: number;
  previous: string | null;
  action: CheckedList['newest']['action'];
  device: string;
  deviceClass: DeviceClass;
  by: string;
  /** Whose place the device takes, with `swap` and `recovery_replace`. */
  gone?: string;
  /** The passkey somebody touched, for taking one off. */
  touchedBy?: string;
  /** Of a passkey taken off: added by a device that came after the one that signs. */
  addedLater?: boolean;
  time: number;
  request: string | null;
};

const hashOf = (bytes: Uint8Array): string => createHash('sha384').update(bytes).digest('hex');
export const fakeHash = (text: string): string => hashOf(Buffer.from(text));
const keyOf = (device: string): string => fakeHash(`key ${device}`);

export const fakeBytes = (value: unknown): Buffer => Buffer.from(JSON.stringify(value));
const read = (bytes: Uint8Array): unknown => JSON.parse(Buffer.from(bytes).toString('utf8'));
/** The signature of a sign-in, and a package, of a device. */
export const fakeProof = (device: string, session: string, value: string): Buffer =>
  fakeBytes({ device, session, value });
export const fakePackage = (device: string, salt: string, expiresAt: number): Buffer =>
  fakeBytes({ device, salt, expiresAt });

/** A sealed key or piece, which says what it is. `bytes`: how long it is then, at least. */
export const fakeSealed = (says: CheckedSealed, bytes = 0): Buffer => {
  const salt = randomUUID();
  const without = fakeBytes({ ...says, salt }).length;
  return fakeBytes({ ...says, salt: salt.padEnd(salt.length + Math.max(0, bytes - without), '.') });
};

function refuse(): never {
  throw new Error('This is not signed as it has to be.');
}

/** As many entries as the real checks take, and how far ahead of the server one can be dated. */
const LIST_ENTRIES = 256;
const DAY = 86_400;
/** What the check of a list leaves for the next entry. */
type Kept = { devices: CheckedList['devices']; last: { entry: FakeEntry; hash: string } | null };

const checkList: SignatureChecks['checkList'] = (account, entries, now) =>
  readOn(account, { devices: [], last: null }, entries, now);

const checkNext: SignatureChecks['checkNext'] = (account, head, state, entries, now) => {
  const kept = read(state) as Kept;
  if (kept.last?.hash !== head.hash || kept.last.entry.number !== head.number) {
    throw Object.assign(new Error('This is of another list.'), { code: 'state_old' });
  }
  return readOn(account, kept, entries, now);
};

function readOn(
  account: string,
  from: Kept,
  entries: readonly Uint8Array[],
  now: number,
): CheckedList {
  let { devices, last } = from;
  for (const bytes of entries) {
    const entry = read(bytes) as FakeEntry; // made by the helpers of a test
    const { device, deviceClass, action, number, previous, by } = entry;
    if (number > LIST_ENTRIES) {
      throw Object.assign(new Error('The list has its end.'), { code: 'list_full' });
    }
    const follows =
      number === (last?.entry.number ?? 0) + 1 &&
      previous === (last?.hash ?? null) &&
      (last === null ? action === 'first' : devices.some((one) => one.device === by));
    if (entry.account !== account || !follows) {
      refuse();
    }
    if (entry.time > now + DAY) {
      throw Object.assign(new Error('This is dated ahead.'), { code: 'list_ahead' });
    }
    const goes =
      { replace: by, swap: entry.gone, recovery_replace: entry.gone }[action as string] ?? device;
    devices = devices.filter((one) => one.device !== goes);
    if (action !== 'remove' && action !== 'recovery_remove') {
      devices = [...devices, { device, deviceClass, signatureKey: keyOf(device) }];
    }
    last = { entry, hash: hashOf(bytes) };
  }
  if (last === null) {
    return refuse();
  }
  const { entry, hash } = last;
  const { identity, number, action, device, deviceClass, by, time, request } = entry;
  const { gone = null, touchedBy = null, addedLater = false } = entry;
  const signatureKey = keyOf(device);
  return {
    account,
    identity,
    number,
    hash,
    devices,
    newest: {
      number,
      hash,
      action,
      device,
      deviceClass,
      by,
      gone,
      touchedBy,
      addedLater,
      time,
      request,
      signatureKey,
    },
    state: fakeBytes({ devices, last } satisfies Kept),
  };
}

const sameAs = (given: unknown, wanted: object): void => {
  for (const [key, value] of Object.entries(wanted)) {
    if ((given as Record<string, unknown>)[key] !== value) {
      refuse();
    }
  }
};

export const fakeSignatureChecks: SignatureChecks = {
  hashOf,
  checkList,
  checkNext,
  checkProof: ({ device }, session, value, signature) => {
    sameAs(read(signature), { device, session, value: Buffer.from(value).toString('base64url') });
  },
  checkPackage: ({ device }, bytes, now) => {
    const found = read(bytes);
    sameAs(found, { device });
    const { expiresAt } = found as { expiresAt: number }; // made by the helper above
    if (expiresAt <= now) {
      throw Object.assign(new Error('This is over.'), { code: 'clock_wrong' });
    }
    return { expiresAt };
  },
  checkSealed: (state, bytes) => {
    const says = read(bytes) as CheckedSealed; // made by the helper above
    if (!(read(state) as Kept).devices.some(({ device }) => device === says.by)) {
      refuse();
    }
    return says;
  },
  readRoster: (bytes) => read(bytes) as ReturnType<SignatureChecks['readRoster']>,
};

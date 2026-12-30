import { createHash } from 'node:crypto';
import type { CheckedList, SignatureChecks } from '@citizenrun/messaging/server/protected';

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
export const fakePackage = (device: string, salt: string): Buffer => fakeBytes({ device, salt });

function refuse(): never {
  throw new Error('This is not signed as it has to be.');
}

function checkList(account: string, entries: readonly Uint8Array[]): CheckedList {
  let devices: CheckedList['devices'] = [];
  let last: { entry: FakeEntry; hash: string } | null = null;
  for (const bytes of entries) {
    const entry = read(bytes) as FakeEntry; // made by the helpers of a test
    const { device, deviceClass, action, number, previous, by } = entry;
    const follows =
      number === (last?.entry.number ?? 0) + 1 &&
      previous === (last?.hash ?? null) &&
      (last === null ? action === 'first' : devices.some((one) => one.device === by));
    if (entry.account !== account || !follows) {
      refuse();
    }
    devices = devices.filter((one) => one.device !== (action === 'replace' ? by : device));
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
  const signatureKey = keyOf(device);
  return {
    account,
    identity,
    number,
    hash,
    devices,
    newest: { number, hash, action, device, deviceClass, by, time, request, signatureKey },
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
  checkProof: ({ device }, session, value, signature) => {
    sameAs(read(signature), { device, session, value: Buffer.from(value).toString('base64url') });
  },
  checkPackage: ({ device }, bytes) => {
    sameAs(read(bytes), { device });
  },
};

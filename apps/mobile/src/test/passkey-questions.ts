import { vi } from 'vitest';

import type { DeviceNow, OwnDevice, PasskeyQuestions } from '@/lib/chats-questions';
import type { OpenChats } from '@/lib/protected-chats';
import type { PasskeySecret } from '@/platform/passkey';

import { privateChats } from './private-chats';

// A client that answers about passkeys and the sealed copy, as it was agreed with its builder.

/** All that the client says of the copy; the app reads less of it. */
type CopyView = Awaited<ReturnType<OpenChats['chats']['copy']>>;

/** What the client fails with. */
export const askedError = (code: string, detail: string | null = null): Error =>
  Object.assign(new Error(code), { code, detail });

export const ownDevice = (device: string, fields: Partial<OwnDevice> = {}): OwnDevice => ({
  device,
  deviceClass: 'web',
  name: null,
  isThis: false,
  since: 1_794_000_000,
  lastSeenOn: null,
  isNew: false,
  isLeaving: false,
  addedBy: device,
  ...fields,
});

export const copyPasskey = (
  device: string,
  fields: Partial<CopyView['passkeys'][number]> = {},
): CopyView['passkeys'][number] => ({
  device,
  since: 1_794_000_100,
  addedBy: 'here',
  isChecked: true,
  isLeaving: false,
  ...fields,
});

export function chatsWithPasskeys(
  account: string,
  start: {
    device?: Partial<DeviceNow>;
    devices?: OwnDevice[];
    passkeys?: CopyView['passkeys'];
  } = {},
) {
  const stub = privateChats(account);
  /** The secrets as they were at each question: whoever asks wipes them after it. */
  const given: number[][] = [];
  const secrets: PasskeySecret[] = [];
  const note = (secret: PasskeySecret): void => {
    secrets.push(secret);
    given.push(secret.type === 'prf' ? [...secret.output] : []);
    // The client keeps none that it was given.
    if (secret.type === 'prf') secret.output.fill(0);
  };
  const now = {
    device: { ...stub.now.device, ...start.device },
    devices: start.devices ?? [ownDevice('here', { isThis: true })],
    copy: {
      passkeys: start.passkeys ?? [],
      isComing: false,
      isBehind: false,
      isDamaged: false,
      needsTouch: false,
      state: 'ready',
      isFull: false,
      waitsSince: null,
      closed: 0,
    } as CopyView,
    /** Whether a change wants a touch that was not given yet. */
    wantsTouch: false,
    /** The entry of the passkey that is touched, or null for one that is on no list. */
    touched: 'pass' as string | null,
  };
  let hasTouch = false;
  const change = (): void => {
    if (now.wantsTouch && !hasTouch) throw askedError('passkey_needed');
    hasTouch = false;
  };
  const questions = {
    copy: vi.fn<OpenChats['chats']['copy']>(() =>
      // Without the chats there is no list here that could say anything of it.
      now.device.state === 'new'
        ? Promise.reject(askedError('device_not_active'))
        : Promise.resolve(now.copy),
    ),
    comeBack: vi.fn<PasskeyQuestions['comeBack']>(({ secret }) => {
      note(secret);
      if (now.touched === null) return Promise.reject(askedError('archive_damaged'));
      const until = Math.floor(Date.now() / 1_000) + 3_600;
      now.device = { ...now.device, state: 'active', returned: { until, passkey: now.touched } };
      return Promise.resolve({ passkey: now.touched });
    }),
    addPasskey: vi.fn<PasskeyQuestions['addPasskey']>(async ({ secret }) => {
      await Promise.resolve();
      note(secret);
      change();
      now.copy = { ...now.copy, passkeys: [...now.copy.passkeys, copyPasskey('pass')] };
      return { passkey: 'pass', opens: true };
    }),
    checkPasskey: vi.fn<PasskeyQuestions['checkPasskey']>(({ secret }) => {
      note(secret);
      hasTouch = now.touched !== null;
      return Promise.resolve({ passkey: now.touched, opens: hasTouch });
    }),
    removePasskey: vi.fn<PasskeyQuestions['removePasskey']>(async ({ passkey }) => {
      await Promise.resolve();
      change();
      const passkeys = now.copy.passkeys.filter(({ device }) => device !== passkey);
      now.copy = { ...now.copy, passkeys };
      return null;
    }),
    leave: vi.fn<PasskeyQuestions['leave']>(() => Promise.resolve(null)),
    stay: vi.fn<PasskeyQuestions['stay']>(() => {
      now.devices = now.devices.map((one) => (one.isThis ? { ...one, isLeaving: false } : one));
      return Promise.resolve({ isLeaving: false });
    }),
    settleReturn: vi.fn<PasskeyQuestions['settleReturn']>(() => {
      now.device = { ...now.device, returned: null };
      return Promise.resolve(null);
    }),
    seeCopy: vi.fn<PasskeyQuestions['seeCopy']>(() =>
      now.device.state === 'new'
        ? Promise.reject(askedError('device_not_active'))
        : Promise.resolve(null),
    ),
  } satisfies PasskeyQuestions;
  const removeDevice = vi.fn(async ({ device }: { device: string }): Promise<null> => {
    await Promise.resolve();
    change();
    now.devices = now.devices.filter((one) => one.device !== device);
    return null;
  });
  return {
    now,
    given,
    secrets,
    stub,
    chats: {
      ...stub.chats,
      device: vi.fn(() => Promise.resolve(now.device)),
      devices: vi.fn(() => Promise.resolve(now.devices)),
      removeDevice,
      ...questions,
    },
  };
}

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ChatsTouch, ChatsWindow } from '@/features/auth';
import { lendSignIn } from '@/lib/sign-in-first';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { ChatsSecret } from '@/platform/passkey/chats-secret';
import { askedError, chatsWithPasskeys, copyPasskey, ownDevice } from '@/test/passkey-questions';

import { createPrivatePasskey } from './private-passkey';

const ACCOUNT = 'an-account';
const BYTES = [7, 7, 7];
const secretOf = (): ChatsSecret =>
  new ChatsSecret({ type: 'prf', credential: 'a-credential', output: new Uint8Array(BYTES) });
const given = (): Promise<ChatsTouch> => Promise.resolve({ kind: 'given', secret: secretOf() });

async function passkeyOf(start: Parameters<typeof chatsWithPasskeys>[1] = {}) {
  const client = chatsWithPasskeys(ACCOUNT, start);
  const window = {
    prepare: vi.fn<ChatsWindow['prepare']>(),
    open: vi.fn<ChatsWindow['open']>(given),
    keep: vi.fn<ChatsWindow['keep']>(given),
  };
  const state = { isHere: true, mayKeep: true };
  const way = createPrivatePasskey({
    chats: client.chats,
    window,
    readMe: () => fixtureMe(),
    mayKeep: () => state.mayKeep,
    isStillHere: () => state.isHere,
  });
  await way.read();
  return { ...client, window, state, way };
}

/** No bytes of any touch are left with whoever asked. */
function expectWiped(secrets: Awaited<ReturnType<typeof passkeyOf>>['secrets']): void {
  for (const secret of secrets) {
    expect(secret.type === 'prf' && secret.output.every((byte) => byte === 0)).toBe(true);
  }
}

let giveBack: (() => void) | null = null;
afterEach(() => {
  giveBack?.();
  giveBack = null;
});

describe('how the passkey of the private chats stands', () => {
  it('is what the server says where the chats are not here, and nothing can be made', async () => {
    const { way } = await passkeyOf({
      device: { state: 'new', hasOthers: true, hasPasskey: true },
    });
    expect(way.now()).toEqual({ hasPasskey: true, canMake: false, keys: null, copy: null });
  });

  it('counts no passkey that was not seen to open the chats, and none that goes', async () => {
    const unseen = await passkeyOf({ passkeys: [copyPasskey('pass', { isChecked: false })] });
    expect(unseen.way.now()).toMatchObject({ hasPasskey: false, canMake: true });
    const going = await passkeyOf({ passkeys: [copyPasskey('pass', { isLeaving: true })] });
    expect(going.way.now()).toMatchObject({ hasPasskey: false, keys: { leaving: ['pass'] } });
  });

  it.each([
    ['the list is in two versions', { device: { isListForged: true } }],
    [
      'another place came back and alone changes the list',
      { device: { changesFrom: 1_795_000_000 } },
    ],
    ['this place waits for its keys', { device: { state: 'waiting' as const } }],
  ])('makes none while %s', async (_name, start) => {
    expect((await passkeyOf(start)).way.now().canMake).toBe(false);
  });

  it('makes none on a new place without one of before, and none while they are switched off', async () => {
    const { way, now, state } = await passkeyOf();
    now.copy = { ...now.copy, needsTouch: true };
    await way.read();
    expect(way.now().canMake).toBe(false);
    now.copy = { ...now.copy, passkeys: [copyPasskey('pass', { isChecked: false })] };
    await way.read();
    expect(way.now()).toMatchObject({ canMake: true, hasPasskey: false });
    state.mayKeep = false;
    await way.read();
    expect(way.now().canMake).toBe(false);
  });

  it('says in whose hour the list is, and until when', async () => {
    const until = 1_795_000_000;
    const only = { until: new Date(until * 1_000).toISOString() };
    const back = await passkeyOf({ device: { returned: { until, passkey: 'pass' } } });
    expect(back.way.now().keys?.only).toEqual({ ...only, isThis: true });
    const other = await passkeyOf({ device: { changesFrom: until } });
    expect(other.way.now().keys?.only).toEqual({ ...only, isThis: false });
  });

  it('tells what has not got into the copy for a day, or finds no room in it', async () => {
    const { way, now } = await passkeyOf();
    const quiet = now.copy;
    for (const waits of [{ waitsSince: 1_794_000_000 }, { isFull: true }]) {
      now.copy = { ...quiet, ...waits };
      await way.read();
      expect(way.now().copy?.isWaiting).toBe(true);
    }
    // A tab of the version before answers without the time.
    const { waitsSince: _, ...ofBefore } = quiet;
    for (const waits of [quiet, ofBefore]) {
      now.copy = waits as typeof quiet;
      await way.read();
      expect(way.now().copy?.isWaiting).toBe(false);
    }
  });

  it('tells only of what changed, and keeps the newest answer', async () => {
    const { way, now } = await passkeyOf();
    const heard = vi.fn();
    way.onChange(heard);
    const before = way.now();
    await way.read();
    expect(way.now()).toBe(before);
    expect(heard).not.toHaveBeenCalled();
    now.copy = { ...now.copy, isBehind: true };
    await Promise.all([way.read(), way.read()]);
    expect(way.now().copy).toEqual({ isBehind: true, isDamaged: false, isWaiting: false });
    expect(heard).toHaveBeenCalledTimes(1);
  });
});

describe('opening the chats with it', () => {
  const away = { device: { state: 'new' as const, hasOthers: true, hasPasskey: true } };

  it('hands the secret over once, says which passkey it was, and wipes it', async () => {
    const { way, given: seen, secrets } = await passkeyOf(away);
    await expect(way.open()).resolves.toEqual({ opens: true, passkey: 'pass' });
    expect(seen).toEqual([BYTES]);
    expectWiped(secrets);
  });

  it('opens with the touch of the sign-in as well', async () => {
    const { way, window, given: seen, secrets } = await passkeyOf(away);
    await expect(way.openWith(secretOf())).resolves.toEqual({ opens: true, passkey: 'pass' });
    expect(window.open).not.toHaveBeenCalled();
    expect(seen).toEqual([BYTES]);
    expectWiped(secrets);
  });

  it('says that one opens nothing of this account, and tries again at the next press', async () => {
    const { way, now, secrets } = await passkeyOf(away);
    now.touched = null;
    await expect(way.open()).resolves.toEqual({ opens: false, passkey: null });
    now.touched = 'pass';
    await expect(way.open()).resolves.toMatchObject({ opens: true });
    expectWiped(secrets);
  });

  it('wipes the secret too where the client fails', async () => {
    const { way, chats, secrets } = await passkeyOf(away);
    chats.comeBack.mockImplementationOnce(({ secret }) => {
      secrets.push(secret);
      return Promise.reject(askedError('offline'));
    });
    await expect(way.open()).rejects.toMatchObject({ code: 'offline' });
    expectWiped(secrets);
  });

  it('goes by what is here where the answer went with the page that opened them', async () => {
    const { way, now, chats } = await passkeyOf(away);
    chats.comeBack.mockRejectedValueOnce(askedError('passkey_cancelled'));
    await expect(way.open()).rejects.toMatchObject({ code: 'passkey_cancelled' });
    chats.comeBack.mockImplementationOnce(() => {
      now.device = { ...now.device, state: 'active' };
      return Promise.reject(askedError('passkey_cancelled'));
    });
    await expect(way.open()).resolves.toEqual({ opens: true, passkey: null });
  });

  it('hands nothing over once somebody else is here', async () => {
    const { way, window, state, chats } = await passkeyOf(away);
    const touched = secretOf();
    window.open.mockImplementationOnce(() => {
      state.isHere = false;
      return Promise.resolve({ kind: 'given', secret: touched });
    });
    await expect(way.open()).rejects.toThrow();
    expect(chats.comeBack).not.toHaveBeenCalled();
    expect(touched.take()).toBeNull();
  });

  it.each(['closed', 'cannotThis', 'cannotHere'] as const)('passes on %s', async (kind) => {
    const { way, window, chats } = await passkeyOf(away);
    window.open.mockResolvedValueOnce({ kind });
    await expect(way.open()).resolves.toBe(kind);
    expect(chats.comeBack).not.toHaveBeenCalled();
  });
});

describe('keeping the chats with one', () => {
  it('puts it on the list', async () => {
    const { way, secrets } = await passkeyOf();
    await expect(way.make()).resolves.toBe('made');
    expect(way.now().hasPasskey).toBe(true);
    expectWiped(secrets);
  });

  it('calls none kept that was not seen to open the copy', async () => {
    const { way, chats } = await passkeyOf();
    chats.addPasskey.mockResolvedValueOnce({ passkey: 'pass', opens: false });
    await expect(way.make()).rejects.toThrow();
  });

  it('takes a new touch where another place gave the copy a new key meanwhile', async () => {
    const { chats, window, way } = await passkeyOf();
    chats.addPasskey.mockRejectedValueOnce(askedError('refused', 'copy_moved'));
    await expect(way.make()).rejects.toMatchObject({ code: 'refused' });
    expect(way.now().hasPasskey).toBe(false);
    await expect(way.make()).resolves.toBe('made');
    expect(window.keep).toHaveBeenCalledTimes(2);
  });

  it('asks for a new sign-in where the server wants one, and goes on by itself', async () => {
    const { way, window, chats } = await passkeyOf();
    window.keep.mockResolvedValueOnce({ kind: 'signInFirst', refusal: null });
    const told = vi.mocked(chats.sync).mockClear();
    const sheet = vi.fn((done: (isSignedIn: boolean) => void) => {
      done(true);
    });
    giveBack = lendSignIn(sheet);
    await expect(way.make()).resolves.toBe('made');
    expect(sheet).toHaveBeenCalledTimes(1);
    expect(window.keep).toHaveBeenCalledTimes(2);
    // The server refuses a passkey from a place it has not heard of in the new session.
    expect(told).toHaveBeenCalledTimes(1);
    const at = (mock: { mock: { invocationCallOrder: number[] } }, turn: number) =>
      mock.mock.invocationCallOrder[turn] ?? 0;
    expect(at(told, 0)).toBeGreaterThan(at(sheet, 0));
    expect(at(told, 0)).toBeLessThan(at(window.keep, 1));
    expect(chats.addPasskey).toHaveBeenCalledTimes(1);
  });

  it('says what the server wants of it, as often as another way is too new, and else asks once', async () => {
    const { way, window } = await passkeyOf();
    const refusal = { code: 'older_way_in_required', retryAfterSeconds: 86_400 } as const;
    const tooNew = { kind: 'signInFirst', refusal } as const;
    const said: unknown[] = [];
    giveBack = lendSignIn((done, told) => {
      said.push(told);
      done(true);
    });
    window.keep.mockResolvedValueOnce(tooNew).mockResolvedValueOnce(tooNew);
    await expect(way.make()).resolves.toBe('made');
    expect(said).toEqual([refusal, refusal]);
    window.keep.mockResolvedValue({ kind: 'signInFirst', refusal: null });
    await expect(way.make()).rejects.toThrow();
    expect(said).toHaveLength(3);
  });

  it('makes nothing where that sheet is closed', async () => {
    const { way, window, chats } = await passkeyOf();
    window.keep.mockResolvedValue({ kind: 'signInFirst', refusal: null });
    giveBack = lendSignIn((done) => {
      done(false);
    });
    await expect(way.make()).resolves.toBe('closed');
    expect(chats.addPasskey).not.toHaveBeenCalled();
  });

  it('touches one of before first where this place may not add one alone', async () => {
    const { way, now, window, chats, secrets } = await passkeyOf({
      passkeys: [copyPasskey('pass', { isChecked: false })],
    });
    now.wantsTouch = true;
    // It is not known yet: nothing is made, and the next press begins with the other one.
    await expect(way.make()).rejects.toMatchObject({ code: 'passkey_needed' });
    now.copy = { ...now.copy, needsTouch: true };
    await way.read();
    await expect(way.make()).resolves.toBe('made');
    expect(window.open).toHaveBeenCalledTimes(1);
    expect(chats.checkPasskey.mock.invocationCallOrder[0]).toBeLessThan(
      chats.addPasskey.mock.invocationCallOrder[1] ?? 0,
    );
    expectWiped(secrets);
  });

  it('knows one as made whose answer went with the page that made it', async () => {
    const { way, now, chats } = await passkeyOf();
    chats.addPasskey.mockImplementationOnce(() => {
      now.copy = { ...now.copy, passkeys: [copyPasskey('pass')] };
      return Promise.reject(askedError('passkey_cancelled'));
    });
    await expect(way.make()).resolves.toBe('made');
  });
});

describe('a passkey that was just added to sign in with', () => {
  it('keeps the chats with what it gave as it was made, and no second touch', async () => {
    const { way, window, given: seen, secrets } = await passkeyOf();
    await expect(way.keepNew(secretOf())).resolves.toBe('made');
    expect(window.keep).not.toHaveBeenCalled();
    expect(way.now().hasPasskey).toBe(true);
    expect(seen).toEqual([BYTES]);
    expectWiped(secrets);
  });

  it('is touched once more where it gave nothing as it was made', async () => {
    const { way, window } = await passkeyOf();
    await expect(way.keepNew(null)).resolves.toBe('made');
    expect(window.keep).toHaveBeenCalledTimes(1);
  });

  it('goes on the list after a touch of the one before it, and not without', async () => {
    const { way, now, window, chats } = await passkeyOf({ passkeys: [copyPasskey('pass')] });
    now.copy = { ...now.copy, needsTouch: true };
    await way.read();
    const unused = [secretOf(), secretOf()] as const;
    window.open.mockResolvedValueOnce({ kind: 'closed' });
    await expect(way.keepNew(unused[0])).resolves.toBe('closed');
    window.open.mockRejectedValueOnce(new Error('offline'));
    await expect(way.keepNew(unused[1])).rejects.toThrow('offline');
    for (const secret of unused) expect(secret.leftMs).toBe(0);
    expect(chats.addPasskey).not.toHaveBeenCalled();
    await expect(way.keepNew(secretOf())).resolves.toBe('made');
  });

  it('counts for nothing where it was not seen to open the copy', async () => {
    const { way, chats } = await passkeyOf();
    chats.addPasskey.mockResolvedValueOnce({ passkey: 'pass', opens: false });
    await expect(way.keepNew(secretOf())).rejects.toThrow();
  });
});

describe('taking something off the list', () => {
  const two = {
    devices: [ownDevice('here', { isThis: true }), ownDevice('other')],
    passkeys: [copyPasskey('pass')],
  };

  it('goes without a touch where none is wanted', async () => {
    const { way, window } = await passkeyOf(two);
    await expect(way.remove(['other'])).resolves.toBe('removed');
    expect(window.open).not.toHaveBeenCalled();
    expect(way.now().keys?.list.map(({ device }) => device)).toEqual(['here', 'pass']);
  });

  it('asks for a touch where the client wants one, and one for each', async () => {
    const { way, now, window, secrets } = await passkeyOf(two);
    now.wantsTouch = true;
    await expect(way.remove(['other', 'pass'])).resolves.toBe('removed');
    expect(window.open).toHaveBeenCalledTimes(2);
    expect(way.now().keys?.list.map(({ device }) => device)).toEqual(['here']);
    expectWiped(secrets);
  });

  it('keeps what is gone where the second touch is not given, and goes on with the rest', async () => {
    const { way, now, window, chats } = await passkeyOf(two);
    now.wantsTouch = true;
    window.open.mockImplementationOnce(given).mockResolvedValueOnce({ kind: 'closed' });
    await expect(way.remove(['other', 'pass'])).resolves.toBe('closed');
    expect(way.now().keys?.list.map(({ device }) => device)).toEqual(['here', 'pass']);
    chats.removePasskey.mockClear();
    await expect(way.remove(['other', 'pass'])).resolves.toBe('removed');
    expect(chats.removeDevice).toHaveBeenCalledTimes(2);
    // The window opens at the press itself: nothing is asked before it.
    expect(chats.removePasskey).toHaveBeenCalledTimes(1);
  });

  it('says so where the passkey that was touched is on no list', async () => {
    const { way, now, chats } = await passkeyOf(two);
    now.wantsTouch = true;
    now.touched = null;
    await expect(way.remove(['other'])).resolves.toBe('cannotThis');
    expect(chats.removeDevice).toHaveBeenCalledTimes(1);
  });

  it('is done for the person once it waits by itself, and not where it failed', async () => {
    const { way, now, chats } = await passkeyOf(two);
    chats.removeDevice.mockRejectedValueOnce(askedError('refused', 'change_refused'));
    await expect(way.remove(['other'])).rejects.toMatchObject({ code: 'refused' });
    chats.removeDevice.mockImplementationOnce(() => {
      now.devices = now.devices.map((one) =>
        one.device === 'other' ? { ...one, isLeaving: true } : one,
      );
      return Promise.reject(askedError('refused', 'wait_after_return'));
    });
    await expect(way.remove(['other'])).resolves.toBe('waits');
    expect(way.now().keys?.leaving).toEqual(['other']);
    await expect(way.remove(['other'])).resolves.toBe('waits');
    expect(chats.removeDevice).toHaveBeenCalledTimes(2);
  });

  describe('within an hour after a passkey brought a place in', () => {
    const now_ = (): number => Math.floor(Date.now() / 1_000);
    const stranger = (ago: number) => ({
      devices: [
        ownDevice('here', { isThis: true }),
        ownDevice('other', { addedBy: 'pass', since: now_() - ago }),
      ],
      passkeys: [copyPasskey('pass')],
    });
    /** The server as it is: without a touch the place stays, and goes later. */
    const holdTheHour = ({ chats, now }: Awaited<ReturnType<typeof passkeyOf>>): void => {
      chats.removeDevice.mockImplementation(({ device }) => {
        if (chats.checkPasskey.mock.calls.length > 0 && now.touched !== null) {
          now.devices = now.devices.filter((one) => one.device !== device);
          return Promise.resolve(null);
        }
        now.devices = now.devices.map((one) =>
          one.device === device ? { ...one, isLeaving: true } : one,
        );
        return Promise.reject(askedError('later', 'wait_after_return'));
      });
    };

    it('takes it off at once with a touch that comes first', async () => {
      const made = await passkeyOf(stranger(600));
      holdTheHour(made);
      await expect(made.way.remove(['other'])).resolves.toBe('removed');
      expect(made.window.open).toHaveBeenCalledOnce();
      expect(made.chats.removeDevice).toHaveBeenCalledOnce();
      expectWiped(made.secrets);
    });

    it.each([
      ['the touch is not given', () => Promise.resolve({ kind: 'closed' as const })],
      ['the window does not open', () => Promise.reject(new Error('offline'))],
    ])('says that it waits where %s', async (_what, answer) => {
      const made = await passkeyOf(stranger(600));
      holdTheHour(made);
      made.window.open.mockImplementationOnce(answer);
      await expect(made.way.remove(['other'])).resolves.toBe('waits');
      expect(made.way.now().keys?.leaving).toEqual(['other']);
    });

    it('says that it waits also where the list is read again meanwhile', async () => {
      const made = await passkeyOf(stranger(600));
      holdTheHour(made);
      made.window.open.mockResolvedValueOnce({ kind: 'closed' });
      const { devices } = made.chats;
      const answer = devices.getMockImplementation();
      // The chats tell of the change while the press reads what became of it, and that answer comes later.
      devices.mockImplementationOnce(() => {
        devices.mockImplementationOnce(async () => {
          await new Promise((resolve) => setTimeout(resolve, 5));
          return answer?.() ?? [];
        });
        void made.way.read();
        return answer?.() ?? Promise.resolve([]);
      });
      await expect(made.way.remove(['other'])).resolves.toBe('waits');
    });

    it('fails where the touch for what waits comes to nothing', async () => {
      const made = await passkeyOf(stranger(600));
      holdTheHour(made);
      made.window.open.mockResolvedValueOnce({ kind: 'closed' });
      await expect(made.way.remove(['other'])).resolves.toBe('waits');
      made.chats.removeDevice.mockClear();
      made.window.open.mockRejectedValueOnce(new Error('offline'));
      await expect(made.way.remove(['other'])).rejects.toThrow('offline');
      expect(made.chats.removeDevice).not.toHaveBeenCalled();
      expect(made.way.now().keys?.hurried).toEqual(['other']);
    });

    it('takes off at once what waits for the hour, each time a touch is given for it', async () => {
      const made = await passkeyOf(stranger(600));
      holdTheHour(made);
      made.window.open.mockResolvedValueOnce({ kind: 'closed' });
      await expect(made.way.remove(['other'])).resolves.toBe('waits');
      expect(made.way.now().keys?.hurried).toEqual(['other']);
      // Without the touch nothing is asked of the server again: it waits as before.
      made.chats.removeDevice.mockClear();
      made.window.open.mockResolvedValueOnce({ kind: 'closed' });
      await expect(made.way.remove(['other'])).resolves.toBe('closed');
      made.window.open.mockResolvedValueOnce({ kind: 'cannotThis' });
      await expect(made.way.remove(['other'])).resolves.toBe('cannotThis');
      expect(made.chats.removeDevice).not.toHaveBeenCalled();
      await expect(made.way.remove(['other'])).resolves.toBe('removed');
      expect(made.chats.removeDevice).toHaveBeenCalledOnce();
      expect(made.way.now().keys?.hurried).toBeUndefined();
      expectWiped(made.secrets);
    });

    it('hurries nothing that waits for a connection, nor where no passkey can be touched', async () => {
      const going = { addedBy: 'pass', isLeaving: true };
      const devices = (ago: number) => [
        ownDevice('here', { isThis: true }),
        ownDevice('other', { ...going, since: now_() - ago }),
      ];
      const late = await passkeyOf({ devices: devices(4_000), passkeys: [copyPasskey('pass')] });
      const none = await passkeyOf({
        devices: devices(600),
        passkeys: [copyPasskey('pass', { isLeaving: true })],
      });
      for (const { way, window } of [late, none]) {
        expect(way.now().keys?.hurried).toBeUndefined();
        await expect(way.remove(['other'])).resolves.toBe('waits');
        expect(window.open).not.toHaveBeenCalled();
      }
    });

    it('asks for it too while another place has the hour, and not for what is older', async () => {
      const made = await passkeyOf({ ...two, device: { changesFrom: now_() + 900 } });
      holdTheHour(made);
      await expect(made.way.remove(['other'])).resolves.toBe('removed');
      expect(made.window.open).toHaveBeenCalledOnce();
      const later = await passkeyOf(stranger(4_000));
      await expect(later.way.remove(['other'])).resolves.toBe('removed');
      expect(later.window.open).not.toHaveBeenCalled();
    });
  });

  it('leaves, and says what the copy lacks', async () => {
    const { way, chats } = await passkeyOf(two);
    chats.leave.mockRejectedValueOnce(askedError('copy_behind'));
    await expect(way.leave(false)).resolves.toBe('behind');
    await expect(way.leave(true)).resolves.toBe('left');
    expect(chats.leave.mock.calls.map(([ask]) => ask.withoutCopy)).toEqual([false, true]);
    expect(chats.stay).not.toHaveBeenCalled();
  });

  it.each([
    ['offline', 'offline'],
    ['no_answer', 'refused'],
    ['later', 'refused'],
  ])('keeps no wish to leave that the server did not take: %s', async (code, answer) => {
    const { way, now, chats } = await passkeyOf(two);
    chats.leave.mockImplementationOnce(() => {
      now.devices = now.devices.map((one) => ({ ...one, isLeaving: one.isThis }));
      return Promise.reject(askedError(code));
    });
    await expect(way.leave(false)).resolves.toBe(answer);
    expect(chats.stay).toHaveBeenCalledOnce();
    expect(way.now().keys?.leaving).toEqual([]);
  });

  it('says that it goes on where the server may have it already', async () => {
    const { way, now, chats } = await passkeyOf(two);
    chats.leave.mockImplementationOnce(() => {
      now.devices = now.devices.map((one) => ({ ...one, isLeaving: one.isThis }));
      return Promise.reject(askedError('no_answer'));
    });
    chats.stay.mockResolvedValueOnce({ isLeaving: true });
    await expect(way.leave(false)).resolves.toBe('goes');
    expect(way.now().keys?.leaving).toEqual(['here']);
  });
});

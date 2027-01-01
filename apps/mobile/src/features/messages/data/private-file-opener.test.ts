import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { FileClient } from '@/lib/private-files';

import { createPrivateFileOpener } from './private-file-opener';
import type { PrivateFileOpener } from './private-file-opener';

type Input = Omit<Parameters<FileClient<never>['openFile']>[0], 'chat'>;
type Answer = Awaited<ReturnType<FileClient<never>['openFile']>>;
type Asked = Input & { answer: (state: Answer['state']) => void; release: () => void };

let asked: Asked[];
const open = (input: Input): Promise<Answer> =>
  new Promise((resolve) => {
    const release = vi.fn<() => void>();
    const uri = `blob:${input.message}`;
    asked.push({
      ...input,
      release,
      answer: (state) => {
        resolve(state === 'ready' ? { state, uri, release } : { state });
      },
    });
  });
const fixtureOpener = (): PrivateFileOpener => {
  const opener = createPrivateFileOpener();
  opener.serve(open);
  return opener;
};
const at = (index: number): Asked => {
  const one = asked[index];
  if (one === undefined) throw new Error(`nothing was asked at ${String(index)}`);
  return one;
};
const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 8; turn += 1) await Promise.resolve();
};
const photo = (message: string) => ({ message, part: 'whole' }) as const;
const still = (message: string) => ({ message, part: 'small' }) as const;

beforeEach(() => {
  asked = [];
});

describe('the pictures on screen', () => {
  it('are opened by themselves, a few at a time, and each once', async () => {
    const opener = fixtureOpener();
    opener.begin();
    opener.show(['a', 'b', 'c', 'd'].map(photo));
    opener.show(['a', 'b', 'c', 'd'].map(photo));
    expect(asked.map(({ message }) => message)).toEqual(['a', 'b', 'c']);
    at(0).onShare(0.4);
    expect(opener.get().openings).toMatchObject({ a: { state: 'opening', share: 0.4 } });
    at(0).answer('ready');
    await settle();
    expect(opener.get().links).toEqual({ 'a:full': 'blob:a' });
    expect(opener.get().openings).not.toHaveProperty('a');
    expect(asked.map(({ message }) => message)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('say why they are not there, and are not asked for again by themselves', async () => {
    const opener = fixtureOpener();
    opener.begin();
    opener.show([photo('a')]);
    at(0).answer('no_connection');
    await settle();
    opener.show([photo('a')]);
    expect(opener.get().openings).toEqual({ a: { state: 'no_connection' } });
    expect(asked).toHaveLength(1);
    opener.again(photo('a'));
    expect(asked).toHaveLength(2);
    at(1).answer('gone');
    await settle();
    expect(opener.get().openings).toEqual({ a: { state: 'gone' } });
  });

  it('a still says nothing of itself', async () => {
    const opener = fixtureOpener();
    opener.begin();
    opener.show([still('v')]);
    at(0).onShare(0.5);
    at(0).answer('gone');
    await settle();
    expect(opener.get()).toEqual({ openings: {}, links: {} });
  });

  it('one that cannot be drawn is opened once more, and is damaged then', async () => {
    const opener = fixtureOpener();
    opener.begin();
    opener.show([photo('a')]);
    at(0).answer('ready');
    await settle();
    opener.broken(photo('a'));
    expect(at(0).release).toHaveBeenCalledOnce();
    at(1).answer('ready');
    await settle();
    opener.broken(photo('a'));
    await settle();
    expect(asked).toHaveLength(2);
    expect(opener.get()).toEqual({ openings: { a: { state: 'damaged' } }, links: {} });
  });

  it('are freed once enough others were seen after them', async () => {
    const opener = fixtureOpener();
    opener.begin();
    for (const [index, name] of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].entries()) {
      opener.show([photo(name)]);
      at(index).answer('ready');
      await settle();
    }
    expect(asked.map(({ release }) => vi.mocked(release).mock.calls.length)).toEqual([
      1, 0, 0, 0, 0, 0, 0, 0,
    ]);
    expect(opener.get().links).not.toHaveProperty('a:full');
    // Back on screen it is opened again.
    opener.show([photo('a')]);
    expect(asked).toHaveLength(9);
  });
});

describe('a video and a file', () => {
  it('one video is open at a time, and the one that was asked for last plays', async () => {
    const opener = fixtureOpener();
    opener.begin();
    const first = opener.play('a');
    const second = opener.play('b');
    expect(at(0).signal.aborted).toBe(true);
    at(1).answer('ready');
    await expect(second).resolves.toBe('blob:b');
    at(0).answer('ready');
    await expect(first).resolves.toBeNull();
    expect(at(0).release).toHaveBeenCalledOnce();
    expect(at(1).release).not.toHaveBeenCalled();
    await expect(opener.play('b')).resolves.toBe('blob:b');
    expect(asked).toHaveLength(2);
  });

  it('can be stopped, and says nothing then', async () => {
    const opener = fixtureOpener();
    opener.begin();
    const taken = opener.take('a');
    at(0).onShare(0.3);
    opener.stop('a');
    expect(at(0).signal.aborted).toBe(true);
    at(0).onShare(0.9);
    at(0).answer('cancelled');
    await expect(taken).resolves.toBeNull();
    expect(opener.get().openings).toEqual({});
  });

  it('is the asker’s to release', async () => {
    const opener = fixtureOpener();
    const end = opener.begin();
    const taken = opener.take('a');
    at(0).answer('ready');
    await expect(taken).resolves.toMatchObject({ uri: 'blob:a' });
    end();
    expect(at(0).release).not.toHaveBeenCalled();
  });
});

it('nothing stays open once the chat is left, also not what arrives later', async () => {
  const opener = fixtureOpener();
  const end = opener.begin();
  opener.show([photo('a'), photo('b')]);
  const played = opener.play('v');
  at(0).answer('ready');
  at(2).answer('ready');
  await settle();
  end();
  at(1).answer('ready');
  await settle();
  await played;
  expect(asked.map(({ release }) => vi.mocked(release).mock.calls.length)).toEqual([1, 1, 1]);
  expect(opener.get()).toEqual({ openings: {}, links: {} });
  await expect(opener.take('c')).resolves.toBeNull();
  expect(asked).toHaveLength(3);
});

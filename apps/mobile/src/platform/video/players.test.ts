import { beforeEach, describe, expect, it, vi } from 'vitest';

import type * as NativeIndex from './index.native';
import type * as WebIndex from './index.web';
import { createMuteStore } from './mute-store';
import { createPlayerPool } from './players';
import type { PlayerLike, PoolSource } from './players';

/** A player that records what it is asked, in order, with the number it was made as. */
class RecordingPlayer implements PlayerLike {
  static made: RecordingPlayer[] = [];
  readonly id: number;
  readonly calls: unknown[][] = [];
  loop = false;
  muted = false;
  playing = false;
  constructor() {
    RecordingPlayer.made.push(this);
    this.id = RecordingPlayer.made.length;
  }
  play(): void {
    this.calls.push(['play']);
    this.playing = true;
  }
  pause(): void {
    this.calls.push(['pause']);
    this.playing = false;
  }
  replaceAsync(source: unknown): Promise<void> {
    this.calls.push(['replaceAsync', source]);
    return Promise.resolve();
  }
}

const shared = vi.hoisted(() => ({
  appState: [] as ((state: string) => void)[],
  made: [] as { replaced: unknown[] }[],
}));

vi.mock('expo-video', () => ({
  createVideoPlayer: () => {
    const player = {
      loop: false,
      muted: false,
      playing: false,
      replaced: [] as unknown[],
      play: () => undefined,
      pause: () => undefined,
      replaceAsync(source: unknown) {
        player.replaced.push(source);
        return Promise.resolve();
      },
    };
    shared.made.push(player);
    return player;
  },
  VideoView: () => null,
}));

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  AppState: {
    addEventListener: (_type: 'change', listener: (state: string) => void) => {
      shared.appState.push(listener);
      return { remove: () => undefined };
    },
  },
}));

function source(id: string): PoolSource {
  return { uri: `https://media.example.test/${id}.mp4`, cacheKey: id };
}

function pool(): ReturnType<typeof createPlayerPool<RecordingPlayer>> {
  return createPlayerPool({
    create: () => new RecordingPlayer(),
    toSource: (from) => ({ uri: from.uri }),
  });
}

function replaced(player: RecordingPlayer | undefined): unknown[] {
  return (player?.calls ?? []).filter(([op]) => op === 'replaceAsync').map(([, value]) => value);
}

beforeEach(() => {
  RecordingPlayer.made = [];
  shared.appState = [];
  shared.made = [];
});

describe('the player pool', () => {
  it('a second surface takes the player', () => {
    const players = pool();
    const a = Symbol('a');
    const b = Symbol('b');
    const notified = vi.fn();
    players.subscribe(notified);
    players.acquire(a, 'a', source('a'));
    const player = players.playerFor(a);
    expect(player).not.toBeNull();
    expect(player?.loop).toBe(true);
    players.acquire(b, 'b', source('b'));
    expect(players.playerFor(a)).toBeNull();
    expect(players.playerFor(b)).toBe(player);
    expect(replaced(player ?? undefined)).toEqual([
      { uri: 'https://media.example.test/a.mp4' },
      { uri: 'https://media.example.test/b.mp4' },
    ]);
    expect(players.activeId()).toBe('b');
    expect(notified).toHaveBeenCalledTimes(2);
  });

  it('a preload is shown by swapping', () => {
    const players = pool();
    const a = Symbol('a');
    const b = Symbol('b');
    players.acquire(a, 'a', source('a'));
    const first = players.playerFor(a);
    players.preload('b', source('b'));
    const spare = RecordingPlayer.made[1];
    expect(replaced(spare)).toEqual([{ uri: 'https://media.example.test/b.mp4' }]);
    expect(spare?.calls.some(([op]) => op === 'play')).toBe(false);

    players.acquire(b, 'b', source('b'));
    expect(players.playerFor(b)).toBe(spare);
    // No second load of b: the spare already holds it.
    expect(replaced(spare)).toEqual([{ uri: 'https://media.example.test/b.mp4' }]);
    // The old active player is paused and emptied.
    expect(first?.calls.slice(-2)).toEqual([['pause'], ['replaceAsync', null]]);
    expect(players.activeId()).toBe('b');
  });

  it('never more than two players', () => {
    const players = pool();
    for (let index = 0; index < 10; index += 1) {
      players.acquire(Symbol('owner'), `item-${String(index)}`, source(`item-${String(index)}`));
      players.preload(`next-${String(index)}`, source(`next-${String(index)}`));
    }
    expect(RecordingPlayer.made).toHaveLength(2);
  });

  it('release frees the decoder', () => {
    const players = pool();
    const a = Symbol('a');
    players.acquire(a, 'a', source('a'));
    const player = players.playerFor(a);
    const stale = Symbol('stale');
    players.release(stale);
    expect(players.activeId()).toBe('a');
    players.release(a);
    expect(player?.calls.slice(-2)).toEqual([['pause'], ['replaceAsync', null]]);
    expect(players.activeId()).toBeNull();
    expect(players.playerFor(a)).toBeNull();
    const before = player?.calls.length;
    players.release(a);
    expect(player?.calls.length).toBe(before);
  });

  it('cancel a preload', () => {
    const players = pool();
    players.preload('b', source('b'));
    const spare = RecordingPlayer.made[0];
    players.cancelPreload('c');
    expect(replaced(spare)).toEqual([{ uri: 'https://media.example.test/b.mp4' }]);
    players.cancelPreload('b');
    expect(replaced(spare)).toEqual([{ uri: 'https://media.example.test/b.mp4' }, null]);
    // A later preload replaces an earlier one.
    players.preload('c', source('c'));
    expect(replaced(spare).at(-1)).toEqual({ uri: 'https://media.example.test/c.mp4' });
  });

  it('a clip that is already active is not loaded ahead again', () => {
    const players = pool();
    const a = Symbol('a');
    players.acquire(a, 'a', source('a'));
    players.preload('a', source('a'));
    expect(RecordingPlayer.made).toHaveLength(1);
  });

  it('background pauses, foreground resumes only what wanted to play', () => {
    const players = pool();
    const a = Symbol('a');
    players.acquire(a, 'a', source('a'));
    const player = players.playerFor(a);
    players.setWantsPlay(a, true);
    player?.play();
    players.background();
    expect(player?.playing).toBe(false);
    players.foreground();
    expect(player?.playing).toBe(true);

    players.setWantsPlay(a, false);
    players.background();
    players.foreground();
    expect(player?.playing).toBe(false);

    // Another owner's wish changes nothing.
    players.setWantsPlay(Symbol('other'), true);
    players.foreground();
    expect(player?.playing).toBe(false);
  });

  it('a failed load is dropped', async () => {
    const players = createPlayerPool({
      create: () => {
        const player = new RecordingPlayer();
        player.replaceAsync = () => Promise.reject(new Error('fixture load failure'));
        return player;
      },
      toSource: (from) => from.uri,
    });
    expect(() => {
      players.acquire(Symbol('a'), 'a', source('a'));
    }).not.toThrow();
    await Promise.resolve();
  });
});

describe('the mute store', () => {
  it('mute starts on and resets in the background', () => {
    const store = createMuteStore();
    expect(store.get()).toBe(true);
    const seen: boolean[] = [];
    const stop = store.subscribe(() => seen.push(store.get()));
    store.set(false);
    expect(seen).toEqual([false]);
    store.resetToMuted();
    expect(store.get()).toBe(true);
    expect(seen).toEqual([false, true]);
    stop();
    store.set(false);
    expect(seen).toEqual([false, true]);
  });
});

describe('the modules', () => {
  it('phones load with caching', async () => {
    vi.resetModules();
    const { video } = await vi.importActual<typeof NativeIndex>('./index.native');
    video.controller.preload('clip', source('clip'));
    expect(shared.made).toHaveLength(1);
    expect(shared.made[0]?.replaced).toEqual([
      { uri: 'https://media.example.test/clip.mp4', useCaching: true },
    ]);
    expect(video.controller.getActiveId()).toBeNull();
    expect(video.visibleThreshold).toBe(60);
  });

  it("the web's source is the URL alone", async () => {
    vi.resetModules();
    const { video } = await vi.importActual<typeof WebIndex>('./index.web');
    // The web loads the player library on demand: the first preload waits for it.
    video.controller.preload('clip', source('clip'));
    expect(shared.made).toEqual([]);
    await vi.waitFor(() => {
      expect(shared.made[0]?.replaced).toEqual([{ uri: 'https://media.example.test/clip.mp4' }]);
    });
    video.controller.cancelPreload('clip');
    expect(shared.made[0]?.replaced).toEqual([
      { uri: 'https://media.example.test/clip.mp4' },
      null,
    ]);
  });

  it('players are made only when needed', async () => {
    vi.resetModules();
    await vi.importActual<typeof NativeIndex>('./index.native');
    expect(shared.made).toEqual([]);
    expect(shared.appState).toHaveLength(1);
  });
});

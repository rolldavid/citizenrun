import { act, render, screen } from '@testing-library/react';
import type { JSX } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as NativeIndex from './index.native';
import type * as WebIndex from './index.web';
import type { VideoModule, VideoSurfaceProps } from './types';

type Listener = (payload: { status: string }) => void;

/** expo-video's player as the surface uses it, recording each call. */
class FakePlayer {
  loop = false;
  muted = false;
  playing = false;
  status = 'idle';
  /** What play() returns: nothing, as the installed web player, or a promise. */
  playResult: () => unknown = () => undefined;
  /** Whether play() starts playback. */
  starts = true;
  readonly calls: unknown[][] = [];
  private readonly listeners = new Map<string, Set<Listener>>();

  play(): unknown {
    this.calls.push(['play']);
    if (this.starts) this.playing = true;
    return this.playResult();
  }
  pause(): void {
    this.calls.push(['pause']);
    this.playing = false;
  }
  replaceAsync(source: unknown): Promise<void> {
    this.calls.push(['replaceAsync', source]);
    return Promise.resolve();
  }
  addListener(event: string, listener: Listener): { remove(): void } {
    const set = this.listeners.get(event) ?? new Set<Listener>();
    set.add(listener);
    this.listeners.set(event, set);
    return {
      remove: () => {
        set.delete(listener);
      },
    };
  }
  emit(event: string, payload: { status: string }): void {
    for (const listener of [...(this.listeners.get(event) ?? [])]) listener(payload);
  }
  plays(): number {
    return this.calls.filter(([op]) => op === 'play').length;
  }
}

const lab = vi.hoisted(() => ({
  os: 'ios',
  players: [] as unknown[],
  views: [] as Record<string, unknown>[],
  appState: [] as ((state: string) => void)[],
}));

/** expo-video as every test sees it; a test that swaps it is put back after it (see afterEach). */
const fakeExpoVideo = vi.hoisted(() => async () => {
  const { createElement } = await import('react');
  return {
    createVideoPlayer: () => {
      const player = new FakePlayer();
      lab.players.push(player);
      return player;
    },
    VideoView: (props: Record<string, unknown>) => {
      lab.views.push(props);
      return createElement('div', { 'data-testid': props['testID'] });
    },
  };
});

vi.mock('expo-video', fakeExpoVideo);

vi.mock('react-native', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    Platform: {
      get OS() {
        return lab.os;
      },
    },
    AppState: {
      addEventListener: (_type: 'change', listener: (state: string) => void) => {
        lab.appState.push(listener);
        return { remove: () => undefined };
      },
    },
  };
});

function playerAt(index: number): FakePlayer {
  const player = lab.players[index];
  if (!(player instanceof FakePlayer)) throw new Error('no player was made');
  return player;
}

function lastView(testID: string): Record<string, unknown> {
  const view = lab.views.findLast((props) => props['testID'] === testID);
  if (view === undefined) throw new Error('the surface drew no view');
  return view;
}

async function load(file: 'native' | 'web', os = 'ios'): Promise<VideoModule> {
  lab.os = os;
  vi.resetModules();
  return file === 'native'
    ? (await vi.importActual<typeof NativeIndex>('./index.native')).video
    : (await vi.importActual<typeof WebIndex>('./index.web')).video;
}

function props(itemId: string, more: Partial<VideoSurfaceProps> = {}): VideoSurfaceProps {
  return {
    itemId,
    source: { uri: `https://media.example.test/${itemId}.mp4`, cacheKey: itemId },
    muted: true,
    playing: false,
    contentFit: 'contain',
    testID: `video.surface-${itemId}`,
    ...more,
  };
}

/** Lets the web surface finish loading its player library and draw. */
async function webLoaded(): Promise<void> {
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  await act(async () => {
    await Promise.resolve();
  });
}

function setVisibility(state: 'visible' | 'hidden'): void {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

beforeEach(() => {
  lab.players = [];
  lab.views = [];
  lab.appState = [];
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
});

afterEach(() => {
  vi.useRealTimers();
  // Puts the fake back after a test that made the library fail to load, whatever the order.
  vi.doMock('expo-video', fakeExpoVideo);
});

describe('video.Surface', () => {
  it('a clip that says when it is over plays once; any other begins again', async () => {
    const { Surface } = await load('native');
    const onEnd = vi.fn();
    const view = render(<Surface {...props('a', { onEnd })} />);
    const player = playerAt(0);
    expect(player.loop).toBe(false);
    act(() => {
      player.emit('playToEnd', { status: 'idle' });
    });
    expect(onEnd).toHaveBeenCalledTimes(1);
    view.rerender(<Surface {...props('a')} />);
    expect(player.loop).toBe(true);
  });

  it('keeps nothing of a clip on the device that has no key', async () => {
    const { Surface } = await load('native');
    const uri = 'https://media.example.test/private.mp4';
    render(<Surface {...props('a', { source: { uri, cacheKey: null } })} />);
    expect(playerAt(0).calls).toContainEqual(['replaceAsync', { uri, useCaching: false }]);
  });

  it('two surfaces never show one player', async () => {
    const { Surface } = await load('native');
    const view = render(<Surface {...props('a')} />);
    expect(screen.getByTestId('video.surface-a')).toBeDefined();
    view.rerender(
      <>
        <Surface {...props('a')} />
        <Surface {...props('b', { contentFit: 'cover' })} />
      </>,
    );
    expect(screen.queryByTestId('video.surface-a')).toBeNull();
    expect(screen.getByTestId('video.surface-b')).toBeDefined();
    const b = lastView('video.surface-b');
    expect(b['nativeControls']).toBe(false);
    expect(b['contentFit']).toBe('cover');
    expect(b['player']).toBe(playerAt(0));
    expect(lab.players).toHaveLength(1);
  });

  it('props drive the player', async () => {
    const { Surface } = await load('native');
    const view = render(<Surface {...props('a', { muted: true, playing: false })} />);
    const player = playerAt(0);
    expect(player.muted).toBe(true);
    expect(player.calls.at(-1)).toEqual(['pause']);
    view.rerender(<Surface {...props('a', { muted: false, playing: false })} />);
    expect(player.muted).toBe(false);
    view.rerender(<Surface {...props('a', { muted: false, playing: true })} />);
    expect(player.calls.at(-1)).toEqual(['play']);
    view.rerender(<Surface {...props('a', { muted: false, playing: false })} />);
    expect(player.calls.at(-1)).toEqual(['pause']);
  });

  it('the first frame is reported', async () => {
    const { Surface } = await load('native');
    const onFirstFrame = vi.fn();
    render(<Surface {...props('a', { onFirstFrame })} />);
    const onFirstFrameRender = lastView('video.surface-a')['onFirstFrameRender'] as () => void; // the surface hands the view a function
    onFirstFrameRender();
    expect(onFirstFrame).toHaveBeenCalledTimes(1);
  });

  it('unmount releases', async () => {
    const { Surface, controller } = await load('native');
    const view = render(<Surface {...props('b', { playing: true })} />);
    expect(controller.getActiveId()).toBe('b');
    const player = playerAt(0);
    view.unmount();
    expect(player.calls.slice(-2)).toEqual([['pause'], ['replaceAsync', null]]);
    expect(controller.getActiveId()).toBeNull();
  });

  it('errors are a static code', async () => {
    const { Surface } = await load('native');
    const onError = vi.fn();
    render(<Surface {...props('a', { onError })} />);
    act(() => {
      playerAt(0).emit('statusChange', { status: 'loading' });
      playerAt(0).emit('statusChange', { status: 'error' });
    });
    expect(onError.mock.calls).toEqual([['video.playback_failed']]);
  });

  it('android uses a texture view', async () => {
    const android = await load('native', 'android');
    render(<android.Surface {...props('a')} />);
    expect(lastView('video.surface-a')['surfaceType']).toBe('textureView');

    const ios = await load('native', 'ios');
    render(<ios.Surface {...props('b')} />);
    expect(lastView('video.surface-b')).not.toHaveProperty('surfaceType');

    const web = await load('web');
    render(<web.Surface {...props('c')} />);
    await webLoaded();
    expect(lastView('video.surface-c')).not.toHaveProperty('surfaceType');
  });
});

describe('a refused autoplay on the web', () => {
  it('web reports a refused autoplay: a ready player still not playing after a second', async () => {
    vi.useFakeTimers();
    const { Surface } = await load('web');
    const onAutoplayBlocked = vi.fn();
    const view = render(<Surface {...props('a', { playing: true, onAutoplayBlocked })} />);
    await webLoaded();
    const player = playerAt(0);
    player.starts = false;
    player.status = 'readyToPlay';
    // The first play() ran before the scripting above; the player reports it never started.
    player.playing = false;
    act(() => {
      vi.advanceTimersByTime(999);
    });
    expect(onAutoplayBlocked).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(onAutoplayBlocked).toHaveBeenCalledTimes(1);
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(onAutoplayBlocked).toHaveBeenCalledTimes(1);
    expect(player.plays()).toBe(1);
    view.rerender(<Surface {...props('a', { playing: true, onAutoplayBlocked })} />);
    expect(player.plays()).toBe(1);
  });

  it('web reports a refused autoplay: the play() promise rejects with NotAllowedError', async () => {
    const { Surface } = await load('web');
    const onAutoplayBlocked = vi.fn();
    lab.players = [];
    // The player made for this surface refuses at once.
    const view = render(<Surface {...props('a', { playing: false })} />);
    await webLoaded();
    const player = playerAt(0);
    player.starts = false;
    player.playResult = () =>
      Promise.reject(Object.assign(new Error('fixture refusal'), { name: 'NotAllowedError' }));
    view.rerender(<Surface {...props('a', { playing: true, onAutoplayBlocked })} />);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(onAutoplayBlocked).toHaveBeenCalledTimes(1);
    expect(player.plays()).toBe(1);
  });

  it('a player that is loading waits until it is ready', async () => {
    vi.useFakeTimers();
    const { Surface } = await load('web');
    const onAutoplayBlocked = vi.fn();
    render(<Surface {...props('a', { playing: true, onAutoplayBlocked })} />);
    await webLoaded();
    const player = playerAt(0);
    player.playing = false;
    player.status = 'loading';
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(onAutoplayBlocked).not.toHaveBeenCalled();
    act(() => {
      player.status = 'readyToPlay';
      player.emit('statusChange', { status: 'readyToPlay' });
      vi.advanceTimersByTime(1000);
    });
    expect(onAutoplayBlocked).toHaveBeenCalledTimes(1);
  });

  it('a video that plays, a hidden page and phones report nothing', async () => {
    vi.useFakeTimers();
    const web = await load('web');
    const onAutoplayBlocked = vi.fn();
    render(<web.Surface {...props('a', { playing: true, onAutoplayBlocked })} />);
    await webLoaded();
    playerAt(0).status = 'readyToPlay';
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(onAutoplayBlocked).not.toHaveBeenCalled();

    lab.players = [];
    const hidden = await load('web');
    render(<hidden.Surface {...props('b', { playing: true, onAutoplayBlocked })} />);
    await webLoaded();
    const paused = playerAt(0);
    paused.status = 'readyToPlay';
    paused.playing = false;
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(onAutoplayBlocked).not.toHaveBeenCalled();

    lab.players = [];
    const phone = await load('native');
    render(<phone.Surface {...props('c', { playing: true, onAutoplayBlocked })} />);
    const still = playerAt(0);
    still.status = 'readyToPlay';
    still.playing = false;
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(onAutoplayBlocked).not.toHaveBeenCalled();
  });
});

describe('video.useMuted', () => {
  function Probe({ video, id }: { video: VideoModule; id: string }): JSX.Element {
    const sound = video.useMuted();
    return (
      <button
        type="button"
        data-testid={`probe.muted-${id}`}
        onClick={() => {
          sound.setMuted(!sound.muted);
        }}
      >
        {String(sound.muted)}
      </button>
    );
  }

  function read(id: string): string | null {
    return screen.getByTestId(`probe.muted-${id}`).textContent;
  }

  it('useMuted is shared: a hidden page mutes again', async () => {
    const video = await load('web');
    render(
      <>
        <Probe video={video} id="one" />
        <Probe video={video} id="two" />
      </>,
    );
    expect([read('one'), read('two')]).toEqual(['true', 'true']);
    act(() => {
      screen.getByTestId('probe.muted-one').click();
    });
    expect([read('one'), read('two')]).toEqual(['false', 'false']);
    setVisibility('hidden');
    expect([read('one'), read('two')]).toEqual(['true', 'true']);
  });

  it('useMuted is shared: the background mutes again', async () => {
    const video = await load('native');
    render(
      <>
        <Probe video={video} id="one" />
        <Probe video={video} id="two" />
      </>,
    );
    act(() => {
      screen.getByTestId('probe.muted-two').click();
    });
    expect([read('one'), read('two')]).toEqual(['false', 'false']);
    act(() => {
      for (const listener of lab.appState) listener('background');
    });
    expect([read('one'), read('two')]).toEqual(['true', 'true']);
  });

  it('the background pauses and a return resumes a video that was playing', async () => {
    const video = await load('native');
    render(<video.Surface {...props('a', { playing: true })} />);
    const player = playerAt(0);
    expect(player.playing).toBe(true);
    act(() => {
      for (const listener of lab.appState) listener('background');
    });
    expect(player.playing).toBe(false);
    act(() => {
      for (const listener of lab.appState) listener('active');
    });
    expect(player.playing).toBe(true);
  });

  it('a hidden page pauses and a shown page resumes', async () => {
    const video = await load('web');
    render(<video.Surface {...props('a', { playing: true })} />);
    await webLoaded();
    const player = playerAt(0);
    setVisibility('hidden');
    expect(player.playing).toBe(false);
    setVisibility('visible');
    expect(player.playing).toBe(true);
  });
});

describe('the web loads its player on demand', () => {
  it('a surface draws once the library has loaded', async () => {
    const { Surface } = await load('web');
    render(<Surface {...props('a')} />);
    expect(screen.queryByTestId('video.surface-a')).toBeNull();
    expect(lab.players).toEqual([]);
    await webLoaded();
    expect(screen.getByTestId('video.surface-a')).toBeDefined();
    // A later surface draws at once.
    render(<Surface {...props('b')} />);
    expect(screen.getByTestId('video.surface-b')).toBeDefined();
  });

  it('a library that cannot load is a playback failure', async () => {
    vi.doMock('expo-video', () => Promise.reject(new Error('fixture chunk failure')));
    const { Surface } = await load('web');
    const onError = vi.fn();
    render(<Surface {...props('a', { onError })} />);
    await webLoaded();
    await act(async () => {
      await Promise.resolve();
    });
    expect(onError.mock.calls).toEqual([['video.playback_failed']]);
    expect(screen.queryByTestId('video.surface-a')).toBeNull();
  });
});

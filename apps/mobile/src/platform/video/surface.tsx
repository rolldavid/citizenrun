import { VideoView } from 'expo-video';
import type { VideoPlayer, VideoViewProps } from 'expo-video';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ComponentProps, ComponentType, ReactElement } from 'react';

import type { PlayerLike, PlayerPool } from './players';
import type { VideoSurfaceProps } from './types';

// PM-video's surface: the player view of the one active player, shown only by the surface that holds
// it, so two surfaces never show one player (D-177).

/** How long a ready player may stay paused after play() before the web counts it as a refused autoplay (PM-video). */
const AUTOPLAY_REFUSAL_MS = 1000;

/** A player whose status and events the surface reads; the pool's players are expo-video's. */
type SurfacePlayer = Pick<VideoPlayer, 'status' | 'playing' | 'addListener'>;

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    'then' in value &&
    typeof value.then === 'function'
  );
}

function isNotAllowed(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    error.name === 'NotAllowedError'
  );
}

/** Starts playback and hands on what play() returned: the web player may return the browser's promise. */
function startPlayback(player: PlayerLike): unknown {
  return player.play();
}

function pageVisible(): boolean {
  return typeof document === 'undefined' || document.visibilityState === 'visible';
}

/**
 * Watches one play() on the web: the browser refused it when the promise it returns rejects with
 * NotAllowedError, or, where the player does not hand that promise on, when a ready player on a
 * visible page is still not playing AUTOPLAY_REFUSAL_MS after the call. Reports once; returns the stop.
 */
function watchAutoplay(player: SurfacePlayer, played: unknown, refused: () => void): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let waitForReady: { remove(): void } | null = null;

  function report(): void {
    if (stopped) {
      return;
    }
    stop();
    refused();
  }

  function check(): void {
    timer = null;
    if (stopped) {
      return;
    }
    if (player.status !== 'readyToPlay') {
      // Not loaded yet: the wait starts again once it is.
      waitForReady ??= player.addListener('statusChange', ({ status }) => {
        if (status === 'readyToPlay' && timer === null) {
          timer = setTimeout(check, AUTOPLAY_REFUSAL_MS);
        }
      });
      return;
    }
    if (pageVisible() && !player.playing) {
      report();
    }
  }

  function stop(): void {
    stopped = true;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    waitForReady?.remove();
    waitForReady = null;
  }

  if (isThenable(played)) {
    Promise.resolve(played).catch((error: unknown) => {
      if (isNotAllowed(error)) {
        report();
      }
    });
  }
  timer = setTimeout(check, AUTOPLAY_REFUSAL_MS);
  return stop;
}

export function createSurface(
  pool: PlayerPool<VideoPlayer>,
  options: { viewProps: Partial<VideoViewProps>; webAutoplayCheck: boolean },
): ComponentType<VideoSurfaceProps> {
  function Surface(props: VideoSurfaceProps): ReactElement | null {
    const { itemId, source, muted, playing, contentFit, testID } = props;
    const { uri, cacheKey } = source;
    const [owner] = useState(() => Symbol('video surface'));
    // The callbacks of the latest render, so a new callback re-subscribes nothing.
    const latest = useRef(props);
    useEffect(() => {
      latest.current = props;
    });

    useEffect(() => {
      pool.acquire(owner, itemId, { uri, cacheKey });
      return () => {
        pool.release(owner);
      };
    }, [owner, itemId, uri, cacheKey]);

    const read = (): VideoPlayer | null => pool.playerFor(owner);
    const player = useSyncExternalStore(pool.subscribe, read, read);

    useEffect(() => {
      if (player !== null) {
        player.muted = muted;
      }
    }, [player, muted]);

    useEffect(() => {
      if (player === null) {
        return undefined;
      }
      pool.setWantsPlay(owner, playing);
      if (!playing) {
        player.pause();
        return undefined;
      }
      const played = startPlayback(player);
      if (!options.webAutoplayCheck) {
        return undefined;
      }
      // Nothing retries a refused start (D-543): the caller shows its play block.
      return watchAutoplay(player, played, () => {
        pool.setWantsPlay(owner, false);
        latest.current.onAutoplayBlocked?.();
      });
    }, [owner, player, playing]);

    const once = props.onEnd !== undefined;
    useEffect(() => {
      if (player === null || !once) {
        return undefined;
      }
      player.loop = false;
      const subscription = player.addListener('playToEnd', () => {
        latest.current.onEnd?.();
      });
      return () => {
        subscription.remove();
        player.loop = true;
      };
    }, [player, once]);

    useEffect(() => {
      if (player === null) {
        return undefined;
      }
      const subscription = player.addListener('statusChange', ({ status }) => {
        if (status === 'error') {
          latest.current.onError?.('video.playback_failed');
        }
      });
      return () => {
        subscription.remove();
      };
    }, [player]);

    if (player === null) {
      return null;
    }
    const held: unknown = player;
    return (
      <VideoView
        {...options.viewProps}
        player={held as NonNullable<ComponentProps<typeof VideoView>['player']>} // the web typing names its own player class, which createVideoPlayer makes there
        contentFit={contentFit}
        nativeControls={false}
        testID={testID}
        onFirstFrameRender={() => {
          latest.current.onFirstFrame?.();
        }}
      />
    );
  }
  return Surface;
}

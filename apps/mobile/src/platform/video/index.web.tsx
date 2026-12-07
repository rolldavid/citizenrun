import type * as ExpoVideo from 'expo-video';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ComponentType, ReactElement } from 'react';

import { createMuteStore } from './mute-store';
import { createPlayerPool } from './players';
import type { VideoModule, VideoSurfaceProps } from './types';

// PM-video on the web: the browser's <video> element through expo-video (D-034). A browser that
// refuses to start a muted video is reported to the caller, and nothing retries (D-543). The player
// library and the surface load on demand, the first time a list loads a clip ahead or a surface
// mounts, so no route carries them in its first chunks (D-164).

type Loaded = { lib: typeof ExpoVideo; Surface: ComponentType<VideoSurfaceProps> };

let loaded: Loaded | null = null;
let loading: Promise<Loaded> | null = null;

const pool = createPlayerPool<ExpoVideo.VideoPlayer>({
  create: () => {
    if (loaded === null) {
      // Players are made only after the library has loaded: every caller waits for it.
      throw new Error('video.not_loaded');
    }
    return loaded.lib.createVideoPlayer(null);
  },
  toSource: (source) => ({ uri: source.uri }),
});
const store = createMuteStore();

/** The library and the surface built on it; a failed load is tried again by the next caller. */
function load(): Promise<Loaded> {
  loading ??= Promise.all([import('expo-video'), import('./surface')]).then(
    ([lib, surface]) => {
      loaded = {
        lib,
        Surface: surface.createSurface(pool, { viewProps: {}, webAutoplayCheck: true }),
      };
      return loaded;
    },
    (error: unknown) => {
      loading = null;
      throw error;
    },
  );
  return loading;
}

/** Runs now when the library is loaded, else once it is; nothing runs when it cannot load. */
function whenLoaded(run: () => void): void {
  if (loaded !== null) {
    run();
    return;
  }
  load().then(run, () => undefined);
}

// A hidden page pauses the playing video and turns sound off again (D-543).
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      pool.background();
      store.resetToMuted();
    } else {
      pool.foreground();
    }
  });
}

/** Draws nothing until the surface has loaded; a load that fails is the video's playback failure. */
function Surface(props: VideoSurfaceProps): ReactElement | null {
  const [Ready, setReady] = useState<ComponentType<VideoSurfaceProps> | null>(
    () => loaded?.Surface ?? null,
  );
  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  });
  useEffect(() => {
    if (Ready !== null) {
      return undefined;
    }
    let live = true;
    load().then(
      (done) => {
        if (live) setReady(() => done.Surface);
      },
      () => {
        if (live) latest.current.onError?.('video.playback_failed');
      },
    );
    return () => {
      live = false;
    };
  }, [Ready]);
  return Ready === null ? null : <Ready {...props} />;
}

function useMuted(): { muted: boolean; setMuted(muted: boolean): void } {
  return {
    muted: useSyncExternalStore(store.subscribe, store.get, store.get),
    setMuted: store.set,
  };
}

export const video: VideoModule = {
  visibleThreshold: 60,
  controller: {
    preload: (itemId, source) => {
      whenLoaded(() => {
        pool.preload(itemId, source);
      });
    },
    cancelPreload: (itemId) => {
      whenLoaded(() => {
        pool.cancelPreload(itemId);
      });
    },
    getActiveId: pool.activeId,
  },
  Surface,
  useMuted,
};

export type * from './types';

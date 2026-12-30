import { createVideoPlayer } from 'expo-video';
import type { VideoPlayer } from 'expo-video';
import { useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';

import { createMuteStore } from './mute-store';
import { createPlayerPool } from './players';
import { createSurface } from './surface';
import type { VideoModule } from './types';

// PM-video on iOS and Android (D-034, D-177; never expo-av, D-161). Stable URLs per media key let the
// player's cache hit (D-249).

const pool = createPlayerPool<VideoPlayer>({
  create: () => createVideoPlayer(null),
  toSource: (source) => ({ uri: source.uri, useCaching: source.cacheKey !== null }),
});
const store = createMuteStore();

// Leaving the app pauses the playing video and turns sound off again (D-543).
AppState.addEventListener('change', (state) => {
  if (state === 'active') {
    pool.foreground();
  } else {
    pool.background();
    store.resetToMuted();
  }
});

function useMuted(): { muted: boolean; setMuted(muted: boolean): void } {
  return {
    muted: useSyncExternalStore(store.subscribe, store.get, store.get),
    setMuted: store.set,
  };
}

export const video: VideoModule = {
  visibleThreshold: 60,
  controller: {
    preload: pool.preload,
    cancelPreload: pool.cancelPreload,
    getActiveId: pool.activeId,
  },
  // Cells are clipped and may overlap, which Android draws only with a texture view (D-177).
  Surface: createSurface(pool, {
    viewProps: Platform.OS === 'android' ? { surfaceType: 'textureView' } : {},
    webAutoplayCheck: false,
  }),
  useMuted,
};

export type * from './types';

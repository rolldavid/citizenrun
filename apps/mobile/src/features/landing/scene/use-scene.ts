import { useEffect, useState } from 'react';

import type * as Pictures from './index';
import type * as Wide from './wide/index';

type Scene = typeof Pictures;
type WideParts = typeof Wide;

/** The pictures' own file, asked for after the words are drawn; null until then, and where it never comes. */
export function useScene(): Scene | null {
  const [scene, setScene] = useState<Scene | null>(null);
  useEffect(() => {
    let isGone = false;
    import('./index').then(
      (loaded) => {
        if (!isGone) setScene(() => loaded);
      },
      () => undefined, // the page is whole in words
    );
    return () => {
      isGone = true;
    };
  }, []);
  return scene;
}

/** The scene of a wide window, asked for the first time there is one that may move; `null` until then. */
export function useWideScene(isAsked: boolean): { wide: WideParts | null; hasFailed: boolean } {
  const [wide, setWide] = useState<WideParts | null>(null);
  const [hasFailed, setFailed] = useState(false);
  useEffect(() => {
    if (!isAsked || wide !== null) return;
    let isGone = false;
    import('./wide/index').then(
      (loaded) => {
        if (!isGone) setWide(() => loaded);
      },
      () => {
        if (!isGone) setFailed(true);
      },
    );
    return () => {
      isGone = true;
    };
  }, [isAsked, wide]);
  return { wide, hasFailed };
}

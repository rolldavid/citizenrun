import { useEffect, useState } from 'react';

import type * as Pictures from './index';

type Scene = typeof Pictures;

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

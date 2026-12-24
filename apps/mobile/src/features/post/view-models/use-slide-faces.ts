import { SLIDE_FONT_IDS } from '@citizenrun/shared/slide';
import { useEffect } from 'react';

import { slideImage } from '@/platform/slide-image';

/** The faces draw the starters and the slides, so they load with whatever shows the studio. */
export function useSlideFaces(): void {
  useEffect(() => {
    void slideImage.loadFonts(SLIDE_FONT_IDS);
  }, []);
}

import * as fixtures from '@/features/post/view-models/create.fixtures';
import type { PostStudioViewModel } from '@/features/post/view-models/create.types';

import type { StudioStill } from './create-studio';
import { NOTHING_SHOWN } from './use-stage-gestures';

/** The fixtures that stand for a moment of a gesture, each with what is drawn at that moment. */
export const CREATE_STILLS: ReadonlyMap<PostStudioViewModel, StudioStill> = new Map([
  [
    fixtures.createTextSnapped,
    { shown: { ...NOTHING_SHOWN, phase: 'moving', touch: true, guideX: 540, guideY: 675 } },
  ],
  [fixtures.createTurning, { shown: { ...NOTHING_SHOWN, phase: 'turning', degrees: -4 } }],
  [
    fixtures.createBin,
    { shown: { ...NOTHING_SHOWN, phase: 'moving', touch: true, bin: true, overBin: true } },
  ],
  [fixtures.createStickerTray, { stickers: true }],
  [fixtures.createStripDragging, { carried: { index: 2, to: 1, x: -50, y: -8 } }],
]);

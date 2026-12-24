import type { SlideDesign, SlideFontId } from '@citizenrun/shared/slide';
import type { ComponentType } from 'react';

/** A drawn slide: a file:// URI of an image on phones; on the web a name of the drawing itself, which
 *  `upload.preparePhoto` reads and nothing else does. */
export type SlideImage = { uri: string; width: number; height: number };

export type SlideImageOutcome = { kind: 'ready'; image: SlideImage } | { kind: 'failed' };

export interface SlideImageModule {
  // PM-slide-image
  /** Loads the faces a slide is drawn in. Never rejects: a face that cannot load is drawn in another.
   *  Phones: they are in the app already. Web: call it when the editor opens, never before. */
  loadFonts(fonts: readonly SlideFontId[]): Promise<void>;
  /** Draws a slide at its full size. `photoUri` is the photo under the words, already cropped to the
   *  slide's ratio; null when the slide has a background. One at a time, in the order asked. */
  render(design: SlideDesign, photoUri: string | null): Promise<SlideImageOutcome>;
  /** Frees a drawn slide. Safe to call twice. */
  release(image: SlideImage): void;
  /** How far above their place a system sets words whose line is shorter than their face, in the unit
   *  of the two heights. Only iOS does: it puts all that is missing over the words, where the others
   *  put half of it under them. */
  lift(face: number, line: number): number;
  /** Phones: draws the slides `render` is asked for, so it must be mounted, behind an opaque ground,
   *  on the screen that calls it; without one, `render` fails. Web: nothing. */
  Host: ComponentType;
}

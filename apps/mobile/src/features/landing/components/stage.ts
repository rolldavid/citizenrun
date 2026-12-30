import { landingWide } from '@citizenrun/shared/landing';

/** A wide window, and how the landing's stage stands in its middle. */
export type Stage = { width: number; height: number; scale: number; left: number; top: number };

/** Null where the window is not wide and high enough for it. */
export function stageIn(width: number, height: number): Stage | null {
  const { least } = landingWide;
  if (width < least.width || height < least.height) return null;
  const scale = Math.min(width / landingWide.width, height / landingWide.height);
  return {
    width,
    height,
    scale,
    left: (width - landingWide.width * scale) / 2,
    top: (height - landingWide.height * scale) / 2,
  };
}

/** A text's size in the window: its size on the stage, and never under the least. */
export function sizeOn({ scale }: Stage, [onStage, least]: readonly [number, number]): number {
  return Math.max(least, onStage * scale);
}

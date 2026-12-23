import type { JSX } from 'react';

import { HeroFrame } from './hero-frame';
import type { HeroFrameProps } from './hero-frame';
import { Pill } from './pill';
import type { PillProps } from './pill';

export type HeroProps = Omit<HeroFrameProps, 'pill'> & { pill?: PillProps | null };

/**
 * C-Hero: the top of welcome, of sign-up and of the office page: the one hero of a screen. The
 * hero gradient with its two glows and two round lower corners, behind the status bar; an optional
 * white pill or the lockup, the title and one or two lines, kept clear of the strong part of the
 * coral glow. A drawing stands on a white plate at the right of the title, or before it on a wide
 * block, at its light-theme colors in both themes. What is given as `overlap` rides up over the
 * lower edge. The title is the screen's heading; the hero grows with its text and never stands
 * inside a card.
 */
export function Hero({ pill = null, ...frame }: HeroProps): JSX.Element {
  return <HeroFrame {...frame} pill={pill === null ? null : <Pill {...pill} />} />;
}

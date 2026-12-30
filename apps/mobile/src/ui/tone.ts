import { assertNever } from '@citizenrun/shared';
import { createContext } from 'react';
import type { Context } from 'react';

import type { ThemeColors } from './tokens';

export type TextTone =
  | 'primary'
  | 'secondary'
  /** Under 4.5:1 on most grounds: for a mark, or for words where the pair has been measured. */
  | 'quiet'
  | 'inverse'
  | 'inverseSecondary'
  | 'onAccent'
  | 'onHighlight'
  | 'brand'
  | 'onBrand'
  | 'onHero'
  | 'onHeroSecondary'
  | 'heroInk'
  | 'onTintBlue'
  | 'onTintCoral'
  | 'onTintViolet'
  | 'danger'
  | 'success'
  | 'disabled'
  | 'onMedia'
  | 'inherit';

export type ResolvedTone = Exclude<TextTone, 'inherit'>;

/** The token each tone draws in. */
export function toneColor(colors: ThemeColors, tone: ResolvedTone): string {
  switch (tone) {
    case 'primary':
      return colors.text;
    case 'secondary':
      return colors.textSecondary;
    case 'quiet':
      return colors.rule;
    case 'inverse':
      return colors.inverseText;
    case 'inverseSecondary':
      return colors.inverseTextSecondary;
    case 'onAccent':
      return colors.onAccent;
    case 'onHighlight':
      return colors.onHighlight;
    case 'brand':
      return colors.brandText;
    case 'onBrand':
      return colors.onBrand;
    case 'onHero':
      return colors.onHero;
    case 'onHeroSecondary':
      return colors.onHeroSecondary;
    case 'heroInk':
      return colors.heroInk;
    case 'onTintBlue':
      return colors.onTintBlue;
    case 'onTintCoral':
      return colors.onTintCoral;
    case 'onTintViolet':
      return colors.onTintViolet;
    case 'danger':
      return colors.danger;
    case 'success':
      return colors.success;
    case 'disabled':
      return colors.disabledText;
    case 'onMedia':
      return colors.onMediaControl;
    default:
      return assertNever(tone);
  }
}

/** The resolved tone of the nearest C-Text; null outside any C-Text. */
export const ToneContext: Context<ResolvedTone | null> = createContext<ResolvedTone | null>(null);

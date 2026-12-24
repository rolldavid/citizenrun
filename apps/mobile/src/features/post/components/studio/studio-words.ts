import type { TFunction } from '@citizenrun/shared';
import type {
  SlideAlign,
  SlideBackgroundId,
  SlideFontId,
  SlidePlate,
  SlideToneId,
} from '@citizenrun/shared/slide';

// The names of what the studio offers, each by its own literal key.

export function backgroundName(id: SlideBackgroundId, t: TFunction): string {
  switch (id) {
    case 'daybreak':
      return t('post:studio.backgroundName.daybreak');
    case 'dusk':
      return t('post:studio.backgroundName.dusk');
    case 'dawn':
      return t('post:studio.backgroundName.dawn');
    case 'cobalt':
      return t('post:studio.backgroundName.cobalt');
    case 'violet':
      return t('post:studio.backgroundName.violet');
    case 'plum':
      return t('post:studio.backgroundName.plum');
    case 'ink':
      return t('post:studio.backgroundName.ink');
    case 'green':
      return t('post:studio.backgroundName.green');
    case 'coral':
      return t('post:studio.backgroundName.coral');
    case 'sun':
      return t('post:studio.backgroundName.sun');
    case 'white':
      return t('post:studio.backgroundName.white');
    case 'sky':
      return t('post:studio.backgroundName.sky');
    case 'lilac':
      return t('post:studio.backgroundName.lilac');
    case 'blush':
      return t('post:studio.backgroundName.blush');
  }
}

export function toneName(id: SlideToneId, t: TFunction): string {
  switch (id) {
    case 'white':
      return t('post:studio.colorName.white');
    case 'ink':
      return t('post:studio.colorName.ink');
    case 'sun':
      return t('post:studio.colorName.sun');
    case 'coral':
      return t('post:studio.colorName.coral');
    case 'cobalt':
      return t('post:studio.colorName.cobalt');
    case 'violet':
      return t('post:studio.colorName.violet');
    case 'green':
      return t('post:studio.colorName.green');
    case 'plum':
      return t('post:studio.colorName.plum');
  }
}

export function fontName(id: SlideFontId, t: TFunction): string {
  switch (id) {
    case 'jakarta-bold':
      return t('post:studio.fontName.bold');
    case 'instrument-serif':
      return t('post:studio.fontName.editorial');
    case 'anton':
      return t('post:studio.fontName.poster');
    case 'zilla-slab':
      return t('post:studio.fontName.headline');
    case 'space-mono':
      return t('post:studio.fontName.typewriter');
    case 'caveat-brush':
      return t('post:studio.fontName.marker');
  }
}

export function plateName(id: SlidePlate, t: TFunction): string {
  switch (id) {
    case 'none':
      return t('post:studio.plateName.none');
    case 'fill':
      return t('post:studio.plateName.fill');
    case 'veil':
      return t('post:studio.plateName.veil');
  }
}

export function alignName(id: SlideAlign, t: TFunction): string {
  switch (id) {
    case 'left':
      return t('post:studio.alignName.left');
    case 'center':
      return t('post:studio.alignName.center');
    case 'right':
      return t('post:studio.alignName.right');
  }
}

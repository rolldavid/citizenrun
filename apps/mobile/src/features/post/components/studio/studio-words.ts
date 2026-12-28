import type { TFunction } from '@citizenrun/shared';
import { SLIDE_STICKER_IDS } from '@citizenrun/shared/slide';
import type {
  EmojiGroupId,
  SlideAlign,
  SlideBackgroundId,
  SlideFontId,
  SlidePlate,
  SlideStickerId,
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

/** The app's own stickers, in the order they are offered. */
export const DRAWN_STICKERS = SLIDE_STICKER_IDS.filter(
  (id): id is DrawnSticker => id !== 'emoji' && id !== 'mention' && id !== 'place',
);
export type DrawnSticker = Exclude<SlideStickerId, 'emoji' | 'mention' | 'place'>;

/** What a sticker says, or, for a drawing without words, what it is. */
export function stickerWords(id: DrawnSticker, t: TFunction): string {
  switch (id) {
    case 'run':
      return t('post:studio.sticker.run');
    case 'open-seat':
      return t('post:studio.sticker.openSeat');
    case 'im-running':
      return t('post:studio.sticker.imRunning');
    case 'vote':
      return t('post:studio.sticker.vote');
    case 'meet-me':
      return t('post:studio.sticker.meetMe');
    case 'my-town':
      return t('post:studio.sticker.myTown');
    case 'thank-you':
      return t('post:studio.sticker.thankYou');
    case 'join-us':
      return t('post:studio.sticker.joinUs');
    case 'hello':
      return t('post:studio.sticker.hello');
    case 'today':
      return t('post:studio.sticker.today');
    case 'star':
      return t('post:studio.sticker.star');
    case 'heart':
      return t('post:studio.sticker.heart');
    case 'check':
      return t('post:studio.sticker.check');
    case 'arrow':
      return t('post:studio.sticker.arrow');
    case 'circle':
      return t('post:studio.sticker.circle');
    case 'underline':
      return t('post:studio.sticker.underline');
    case 'sparkles':
      return t('post:studio.sticker.sparkles');
    case 'sun':
      return t('post:studio.sticker.sun');
    case 'megaphone':
      return t('post:studio.sticker.megaphone');
    case 'ballot':
      return t('post:studio.sticker.ballot');
  }
}

export function emojiGroupName(id: EmojiGroupId, t: TFunction): string {
  switch (id) {
    case 'smileys':
      return t('post:studio.emojiGroup.smileys');
    case 'hands':
      return t('post:studio.emojiGroup.hands');
    case 'hearts':
      return t('post:studio.emojiGroup.hearts');
    case 'civic':
      return t('post:studio.emojiGroup.civic');
    case 'places':
      return t('post:studio.emojiGroup.places');
    case 'nature':
      return t('post:studio.emojiGroup.nature');
    case 'food':
      return t('post:studio.emojiGroup.food');
    case 'party':
      return t('post:studio.emojiGroup.party');
  }
}

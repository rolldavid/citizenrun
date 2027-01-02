import { formatInstant, localDateTimeIn } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';

import { dayText } from '@/lib/private-chats';

import type { OwnPasskey, OwnPlace, PlaceName } from '../view-models/places.types';

import type { SealedCtx } from './present-sealed';

const NO_BREAK = '\u00a0';

/** For a name in a sentence: "Chrome on a Mac" breaks before its "on", never within what follows. */
export function keepName(name: string): string {
  return name.replace(
    / on (?:an? )?/u,
    (words) => ` ${words.trim().replace(/ /gu, NO_BREAK)}${NO_BREAK}`,
  );
}

/** The name of a place by itself. */
export function placeText(name: PlaceName, t: TFunction): string {
  switch (name.kind) {
    case 'browser':
      return name.name ?? t('places:browser');
    case 'iphone':
      return t('places:iphone');
    case 'ipad':
      return t('places:ipad');
    case 'apple':
      return t('places:apple');
    case 'android':
      return t('places:android');
  }
}

/** The name of a place inside a sentence. */
function placeWithin(name: PlaceName, t: TFunction): string {
  switch (name.kind) {
    case 'browser':
      return name.name === null ? t('places:inBrowser') : keepName(name.name);
    case 'iphone':
      return t('places:onIphone');
    case 'ipad':
      return t('places:onIpad');
    case 'apple':
      return t('places:onApple');
    case 'android':
      return t('places:onAndroid');
  }
}

/** Something opens in a browser and on a phone. */
export function openText(name: PlaceName, t: TFunction): string {
  const place = placeWithin(name, t);
  return name.kind === 'browser' ? t('places:openIn', { place }) : t('places:openOn', { place });
}

export function openedText(name: PlaceName, t: TFunction): string {
  const place = placeWithin(name, t);
  return name.kind === 'browser'
    ? t('places:openedIn', { place })
    : t('places:openedOn', { place });
}

export function newText(name: PlaceName, t: TFunction): string {
  const place = placeWithin(name, t);
  return name.kind === 'browser' ? t('places:newIn', { place }) : t('places:newOn', { place });
}

/** The question of a browser whose chats are closed, and since when it is logged in. */
export const asksText = (name: PlaceName, t: TFunction): string =>
  name.kind === 'browser'
    ? t('places:openIn', { place: placeWithin(name, t) })
    : t('places:openOn', { place: placeWithin(name, t) });

export function signedInText(at: string, ctx: SealedCtx): string {
  const { t, zone, locale, now } = ctx;
  const time = formatInstant(at, zone, locale, 'time');
  const isToday = localDateTimeIn(zone, new Date(at)).date === localDateTimeIn(zone, now).date;
  return isToday
    ? t('places:signedInToday', { time })
    : t('places:signedInOn', { time, day: dayText(at, ctx) });
}

/** The place somebody holds in their hands, and the words that take the chats out of it. */
export function hereText(
  name: PlaceName,
  t: TFunction,
): { title: string; remove: string; ask: string } {
  switch (name.kind) {
    case 'browser':
      return {
        title: t('places:thisBrowser'),
        remove: t('places:here.browser'),
        ask: t('places:ask.browser'),
      };
    case 'iphone':
      return {
        title: t('places:thisIphone'),
        remove: t('places:here.iphone'),
        ask: t('places:ask.iphone'),
      };
    case 'ipad':
      return {
        title: t('places:thisIpad'),
        remove: t('places:here.ipad'),
        ask: t('places:ask.ipad'),
      };
    case 'apple':
    case 'android':
      return {
        title: t('places:thisDevice'),
        remove: t('places:here.device'),
        ask: t('places:ask.device'),
      };
  }
}

/** The line under a place: when it was last used, or since when it is there. */
export function usedText(place: OwnPlace, ctx: SealedCtx): string {
  const { t, now, zone } = ctx;
  if (place.isLeaving) return t('places:leaving');
  if (place.isThis) return t('places:usedToday');
  if (place.usedAt === null) return t('places:added', { day: dayText(place.addedAt, ctx) });
  const dayOf = (at: Date): string => localDateTimeIn(zone, at).date;
  return dayOf(new Date(place.usedAt)) === dayOf(now)
    ? t('places:usedToday')
    : t('places:lastUsed', { day: dayText(place.usedAt, ctx) });
}

/** The line under a passkey: when it was made, and where, if that is known. */
export function madeText({ addedAt, place, isLeaving }: OwnPasskey, ctx: SealedCtx): string {
  const { t } = ctx;
  if (isLeaving) return t('places:leaving');
  const day = dayText(addedAt, ctx);
  if (place === null) return t('places:added', { day });
  const where = placeWithin(place, t);
  return place.kind === 'browser'
    ? t('places:addedIn', { day, place: where })
    : t('places:addedOn', { day, place: where });
}

export function waitText(until: string, { t, zone, locale }: SealedCtx): string {
  return t('places:wait', { time: formatInstant(until, zone, locale, 'time') });
}

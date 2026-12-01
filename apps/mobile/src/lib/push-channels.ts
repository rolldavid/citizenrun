import type { TFunction } from 'i18next';

import type { PushChannelId } from '@/platform/push';

/** The names of the Android channels every account has, translated for `push.initialize` (D-542). */
export type EveryAccountChannelNames = Readonly<Record<Exclude<PushChannelId, 'admin'>, string>>;

/** A translate function that reads the `notifications` catalog; the app's i18n instance's `t` is one. */
export type ChannelNamesT = TFunction<readonly ['common', 'notifications']>;

/** Each key is written out so the catalog check sees it used; no admin channel exists (D-801). */
export function pushChannelNames(t: ChannelNamesT): EveryAccountChannelNames {
  return {
    social: t('notifications:channel.social'),
    messages: t('notifications:channel.messages'),
    civic: t('notifications:channel.civic'),
    deadlines: t('notifications:channel.deadlines'),
    account: t('notifications:channel.account'),
  };
}

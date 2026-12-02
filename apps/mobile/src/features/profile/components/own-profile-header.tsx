import { assertNever, parseSafeUrl } from '@citizenrun/shared';
import type { Me, TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import type { Href } from '@/lib/view-models/common.types';
import { Button } from '@/ui/components/button';
import { ProfileHeader } from '@/ui/components/profile-header';
import { Tabs } from '@/ui/components/tabs';
import type { TabsProps } from '@/ui/components/tabs';

import type { OwnProfileTab } from '../view-models/own-profile.types';

/** The translate function of the header's parts, as a presenter takes it. */
function useHeaderT(): TFunction {
  const { t } = useTranslation('profile');
  // The typed t accepts catalog keys only; each key here is written with its namespace.
  return t as unknown as TFunction;
}

/**
 * The viewer's own header (SCR-profile): the photo or the initials, the name as the screen's first
 * heading, the bio, the link by its domain, and the one way into editing them. No counts are drawn.
 */
export function OwnProfileHeader({ me, editHref }: { me: Me; editHref: Href }): JSX.Element {
  const t = useHeaderT();
  // A link that is no https address with a host is not offered as one.
  const link = me.link === null ? null : parseSafeUrl(me.link);
  return (
    <ProfileHeader
      image={me.avatar === null ? null : { key: me.avatar.key, url: me.avatar.url }}
      name={me.name}
      handle={me.handle}
      tag={null}
      lines={[]}
      bio={me.bio}
      link={me.link === null || link === null ? null : { href: me.link, domain: link.domain }}
      photoCredit={null}
      stats={[]}
      actions={[
        <Button
          key="edit"
          variant="secondary"
          size="sm"
          label={t('profile:own.edit')}
          href={editHref}
          testID="profile.edit"
        />,
      ]}
      notice={null}
      note={me.avatarPending ? t('profile:own.avatarPending') : null}
      testID="profile.header"
    />
  );
}

export type OwnProfileTabsProps = {
  tabs: readonly OwnProfileTab[];
  active: OwnProfileTab;
  onChange: (tab: OwnProfileTab) => void;
};

/** The profile's sections as C-Tabs: one word a tab, in the order the view-model gives them. */
export function OwnProfileTabs({ tabs, active, onChange }: OwnProfileTabsProps): JSX.Element {
  const t = useHeaderT();
  const words = tabs.flatMap((id): TabsProps['tabs'][number][] => {
    switch (id) {
      case 'running':
        return [{ id, label: t('profile:tabs.running') }];
      case 'bookmarks':
        return [{ id, label: t('profile:tabs.bookmarks') }];
      case 'posts':
        // The section of posts arrives with them; until then it is not offered.
        return [];
      default:
        return assertNever(id);
    }
  });
  return (
    <Tabs
      tabs={words}
      active={active}
      onChange={(id) => {
        const next = tabs.find((tab) => tab === id);
        if (next !== undefined) onChange(next);
      }}
      label={t('profile:tabs.label')}
      testID="profile.tab"
    />
  );
}

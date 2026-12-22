import { assertNever, parseSafeUrl } from '@citizenrun/shared';
import type { Me, TFunction, UserProfile } from '@citizenrun/shared';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import type { Href } from '@/lib/view-models/common.types';
import { Button } from '@/ui/components/button';
import { ProfileHeader } from '@/ui/components/profile-header';
import { Tag } from '@/ui/components/tag';
import { Tabs } from '@/ui/components/tabs';
import type { TabsProps } from '@/ui/components/tabs';

import type { OwnProfileTab } from '../view-models/own-profile.types';

import type { CandidacyTag } from './candidacy-status';
import { presentUserHeader } from './present-user-header';

/** The translate function of the header's parts, as a presenter takes it. */
function useHeaderT(): TFunction {
  const { t } = useTranslation('profile');
  // The typed t accepts catalog keys only; each key here is written with its namespace.
  return t as unknown as TFunction;
}

export type OwnProfileHeaderProps = {
  me: Me;
  /** The viewer's public profile, for its counts; null draws none. */
  profile: UserProfile | null;
  /** The status of the newest candidacy of the person the viewer owns; null draws no tag. */
  tag: CandidacyTag | null;
  editHref: Href;
  onOpenFollowers: () => void;
  onOpenFollowing: () => void;
};

/** What the owner alone is told under the bio: a photo or a bio that is still being checked. */
function ownerNote(me: Me, t: TFunction): string | null {
  const lines = [
    me.avatarPending ? t('profile:own.avatarPending') : null,
    me.bioHeld ? t('profile:own.bioHeld') : null,
  ].filter((line) => line !== null);
  // Whole sentences, one after the other.
  return lines.length === 0 ? null : lines.join(' ');
}

/**
 * The viewer's own header (SCR-profile): the photo or the initials, the name as the screen's first
 * heading with the status of the viewer's own candidacy beside it, the bio, the link by its domain,
 * the counts of the public profile, and the one way into editing them. The words are the viewer's own record, so a bio or a photo still being checked is
 * shown with its note; the counts are the public profile's, and two of them open their lists.
 */
export function OwnProfileHeader({
  me,
  profile,
  tag,
  editHref,
  onOpenFollowers,
  onOpenFollowing,
}: OwnProfileHeaderProps): JSX.Element {
  const t = useHeaderT();
  // A link that is no https address with a host is not offered as one.
  const link = me.link === null ? null : parseSafeUrl(me.link);
  const counts =
    profile === null
      ? null
      : presentUserHeader(profile, t, {
          actions: [],
          notice: null,
          onOpenFollowers,
          onOpenFollowing,
        });
  return (
    <ProfileHeader
      image={me.avatar === null ? null : { key: me.avatar.key, url: me.avatar.url }}
      name={me.name}
      handle={me.handle}
      tag={tag === null ? null : <Tag label={tag.label} variant={tag.variant} />}
      lines={[]}
      bio={me.bio}
      link={me.link === null || link === null ? null : { href: me.link, domain: link.domain }}
      photoCredit={null}
      stats={counts?.stats ?? []}
      {...(counts?.statPartTestIDs === undefined
        ? {}
        : { statPartTestIDs: counts.statPartTestIDs })}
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
      note={ownerNote(me, t)}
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
        return [{ id, label: t('profile:tabs.posts') }];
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

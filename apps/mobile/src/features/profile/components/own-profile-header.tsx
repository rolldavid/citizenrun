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
import { useBreakpoint } from '@/ui/shells/use-breakpoint';

import { OWN_PROFILE_TABS } from '../view-models/own-profile.build';
import type { OwnProfileTab } from '../view-models/own-profile.types';

import type { CandidacyTag } from './candidacy-status';
import { presentUserStats, STAT_TEST_IDS, USER_HEADER_TEST_ID } from './present-user-header';
import { ProfileTabsRow } from './profile-tabs';
import { RunningChip } from './running-chip';

/** The translate function of the header's parts, as a presenter takes it, and the language. */
function useHeaderT(): { t: TFunction; locale: string } {
  const { t, i18n } = useTranslation(['profile', 'common']);
  // The typed t accepts catalog keys only; each key here is written with its namespace.
  return { t: t as unknown as TFunction, locale: i18n.language };
}

export type OwnProfileHeaderProps = {
  me: Me;
  /** The viewer's public profile, for its counts; null draws none. */
  profile: UserProfile | null;
  /** The status of the race, else of the newest candidacy, of the person the viewer owns; null draws no tag. */
  tag: CandidacyTag | null;
  editHref: Href;
  settingsHref: Href;
  onOpenFollowers: () => void;
  onOpenFollowing: () => void;
};

/** What the owner alone is told under the bio: a photo or a bio that is still in review. */
function ownerNotes(me: Me, t: TFunction): { label: string; said: string }[] {
  return [
    ...(me.avatarPending
      ? [{ label: t('profile:own.avatarPending'), said: t('profile:own.avatarPendingSaid') }]
      : []),
    ...(me.bioHeld
      ? [{ label: t('profile:own.bioHeld'), said: t('profile:own.bioHeldSaid') }]
      : []),
  ];
}

/**
 * The viewer's own header (SCR-profile): C-ProfileHeader with the name as the screen's first
 * heading, the figures of the public profile, which open their lists, and what the viewer
 * runs for in public, with "Edit profile" and "Settings" as its buttons. The words are the
 * viewer's own record, so a bio or a photo still in review is shown with its tag. The status
 * of the viewer's own candidacy stands beside the name or the handle where no run says it.
 */
export function OwnProfileHeader({
  me,
  profile,
  tag,
  editHref,
  settingsHref,
  onOpenFollowers,
  onOpenFollowing,
}: OwnProfileHeaderProps): JSX.Element {
  const { t, locale } = useHeaderT();
  const compact = useBreakpoint().breakpoint === 'compact';
  // A link that is no https address with a host is not offered as one.
  const link = me.link === null ? null : parseSafeUrl(me.link);
  const running = profile?.running[0];
  return (
    <ProfileHeader
      image={me.avatar === null ? null : { key: me.avatar.key, url: me.avatar.url }}
      name={me.name}
      handle={me.handle ?? ''}
      tag={
        tag === null || running !== undefined ? null : (
          <Tag label={tag.label} variant={tag.variant} />
        )
      }
      bio={me.bio}
      link={me.link === null || link === null ? null : { href: me.link, domain: link.domain }}
      stats={
        profile === null
          ? []
          : presentUserStats(profile.counts, t, { locale, onOpenFollowers, onOpenFollowing })
      }
      statPartTestIDs={STAT_TEST_IDS}
      actions={[
        <Button
          key="edit"
          variant="secondary"
          label={t('profile:own.edit')}
          href={editHref}
          fullWidth={compact}
          testID="profile.edit"
        />,
        // On a phone the gear of the bar over the header is the way into settings.
        ...(compact
          ? []
          : [
              <Button
                key="settings"
                variant="secondary"
                icon="settings"
                label={t('profile:own.settings')}
                href={settingsHref}
                testID="profile.settings"
              />,
            ]),
      ]}
      chip={
        running === undefined ? null : (
          <RunningChip entry={running} officeHref={`/office/${running.office.slug}`} t={t} />
        )
      }
      notice={null}
      notes={ownerNotes(me, t)}
      testID={USER_HEADER_TEST_ID}
    />
  );
}

export type OwnProfileTabsProps = {
  active: OwnProfileTab;
  onChange: (tab: OwnProfileTab) => void;
};

/** The profile's sections as C-Tabs: one word a tab, in their order. */
export function OwnProfileTabs({ active, onChange }: OwnProfileTabsProps): JSX.Element {
  const { t } = useHeaderT();
  const words = OWN_PROFILE_TABS.map((id): TabsProps['tabs'][number] => {
    switch (id) {
      case 'running':
        return { id, label: t('profile:tabs.running') };
      case 'bookmarks':
        return { id, label: t('profile:tabs.bookmarks') };
      default:
        return assertNever(id);
    }
  });
  return (
    <ProfileTabsRow>
      <Tabs
        tabs={words}
        active={active}
        onChange={(id) => {
          const next = OWN_PROFILE_TABS.find((tab) => tab === id);
          if (next !== undefined) onChange(next);
        }}
        label={t('profile:tabs.label')}
        testID="profile.tab"
      />
    </ProfileTabsRow>
  );
}

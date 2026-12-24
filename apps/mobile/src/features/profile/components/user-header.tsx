import type { TFunction } from '@citizenrun/shared';
import type { JSX, ReactElement } from 'react';

import { Button } from '@/ui/components/button';
import { FollowButton } from '@/ui/components/follow-button';
import { ProfileHeader } from '@/ui/components/profile-header';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';

import type { UserProfileViewModel } from '../view-models/user-profile.types';

import { HelpButton } from './help-button';
import { hasMessage, MessageButton } from './message-button';
import { presentUserHeader } from './present-user-header';
import { RunningChip } from './running-chip';

type UserData = Extract<UserProfileViewModel, { status: 'ready' }>['data'];

export type UserHeaderProps = {
  data: UserData;
  /** The profile is shown from the cache with no connection: nothing that writes can be pressed. */
  stale: boolean;
  /** The way to the page's menu; null where the menu has nothing in it. */
  more: ReactElement | null;
  t: TFunction;
  locale: string;
};

/** A handle as it is written. */
const AT = '@';

/**
 * The buttons beside the name, in order: Unblock alone on an account the viewer has just blocked;
 * otherwise the way into editing on the viewer's own page or Follow, the solid one, on anyone
 * else's, then Message wherever the view-model offers it. On a phone they share a row.
 */
function actionsOf(
  { data, stale, t }: Pick<UserHeaderProps, 'data' | 'stale' | 't'>,
  fullWidth: boolean,
): ReactElement[] {
  const { profile } = data;
  if (data.blockedByViewer) {
    return [
      <Button
        key="unblock"
        variant="secondary"
        label={stale ? t('common:states.offlineAction') : t('profile:user.unblock')}
        {...(stale ? { disabled: true } : { onPress: data.onUnblock })}
        fullWidth={fullWidth}
        testID="profile.unblock"
      />,
    ];
  }
  const actions: ReactElement[] = [];
  if (data.editHref !== null) {
    actions.push(
      <Button
        key="edit"
        variant="secondary"
        label={t('profile:own.edit')}
        href={data.editHref}
        fullWidth={fullWidth}
        testID="profile.edit"
      />,
    );
  } else if (data.onToggleFollow !== null) {
    actions.push(
      <FollowButton
        key="follow"
        following={profile.viewer.following}
        onToggle={data.onToggleFollow}
        emphasis="lead"
        fullWidth={fullWidth}
        subject={profile.name ?? AT + profile.handle}
        itemKey={`user:${profile.id}`}
        testID="profile.follow"
      />,
    );
  }
  const message = { href: data.messageHref, onAsk: data.onAskToMessage };
  if (data.editHref === null && hasMessage(message)) {
    actions.push(<MessageButton key="message" {...message} fullWidth={fullWidth} t={t} />);
  }
  return actions;
}

/**
 * The header of an account's page (SCR-u-handle): C-ProfileHeader as every profile draws it, with
 * the account's figures, its buttons and what it runs for. "I'll help" stands with the other
 * buttons for an account that takes offers. An account the viewer has just blocked shows who it
 * is, one sentence and Unblock, and nothing else.
 */
export function UserHeader(props: UserHeaderProps): JSX.Element {
  const { data, stale, more, t, locale } = props;
  const compact = useBreakpoint().breakpoint === 'compact';
  const [running] = data.running;
  return (
    <ProfileHeader
      {...presentUserHeader(data.profile, t, {
        locale,
        actions: actionsOf(props, compact),
        notice: data.blockedByViewer ? t('profile:user.blocked') : null,
        onOpenFollowers: data.onOpenFollowers,
        onOpenFollowing: data.onOpenFollowing,
      })}
      more={more}
      support={
        data.help === null || data.blockedByViewer ? null : (
          <HelpButton help={data.help} stale={stale} fullWidth={compact} t={t} />
        )
      }
      chip={
        running === undefined ? null : (
          <RunningChip entry={running.entry} officeHref={running.officeHref} t={t} />
        )
      }
    />
  );
}

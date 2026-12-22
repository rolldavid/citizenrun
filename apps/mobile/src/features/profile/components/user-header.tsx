import type { TFunction } from '@citizenrun/shared';
import type { JSX, ReactElement } from 'react';

import { Button } from '@/ui/components/button';
import { FollowButton } from '@/ui/components/follow-button';
import { ProfileHeader } from '@/ui/components/profile-header';

import type { UserProfileViewModel } from '../view-models/user-profile.types';

import { HelpButton } from './help-button';
import { MessageButton } from './message-button';
import { presentUserHeader } from './present-user-header';

type UserData = Extract<UserProfileViewModel, { status: 'ready' }>['data'];

export type UserHeaderProps = {
  data: UserData;
  /** The profile is shown from the cache with no connection: nothing that writes can be pressed. */
  stale: boolean;
  t: TFunction;
};

/** A handle as it is written. */
const AT = '@';

/**
 * The actions of the header, in order: Unblock alone on an account the viewer has just blocked;
 * otherwise the way into editing on the viewer's own page or Follow on anyone else's, then Message
 * wherever the view-model holds its link, then "I'll help" for an account that takes offers.
 */
function actionsOf({ data, stale, t }: UserHeaderProps): ReactElement[] {
  const { profile } = data;
  if (data.blockedByViewer) {
    return [
      stale ? (
        <Button
          key="unblock"
          variant="secondary"
          label={t('common:states.offlineAction')}
          disabled={true}
          testID="profile.unblock"
        />
      ) : (
        <Button
          key="unblock"
          variant="secondary"
          label={t('profile:user.unblock')}
          onPress={data.onUnblock}
          testID="profile.unblock"
        />
      ),
    ];
  }
  const actions: ReactElement[] = [];
  if (data.editHref !== null) {
    actions.push(
      <Button
        key="edit"
        variant="secondary"
        size="sm"
        label={t('profile:own.edit')}
        href={data.editHref}
        testID="profile.edit"
      />,
    );
  } else if (data.onToggleFollow !== null) {
    actions.push(
      <FollowButton
        key="follow"
        following={profile.viewer.following}
        onToggle={data.onToggleFollow}
        subject={profile.name ?? AT + profile.handle}
        itemKey={`user:${profile.id}`}
        testID="profile.follow"
      />,
    );
  }
  if (data.messageHref !== null) {
    actions.push(<MessageButton key="message" href={data.messageHref} t={t} />);
  }
  if (data.help !== null) {
    actions.push(<HelpButton key="help" help={data.help} stale={stale} t={t} />);
  }
  return actions;
}

/**
 * The header of an account's page (SCR-u-handle): C-ProfileHeader as every profile draws it, with
 * the account's counts and its actions. An account the viewer has just blocked shows who it is,
 * one sentence and Unblock, and nothing else.
 */
export function UserHeader(props: UserHeaderProps): JSX.Element {
  const { data, t } = props;
  return (
    <ProfileHeader
      {...presentUserHeader(data.profile, t, {
        actions: actionsOf(props),
        notice: data.blockedByViewer ? t('profile:user.blocked') : null,
        onOpenFollowers: data.onOpenFollowers,
        onOpenFollowing: data.onOpenFollowing,
      })}
    />
  );
}

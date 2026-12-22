import type { TFunction } from '@citizenrun/shared';
import type { ReactElement } from 'react';

import type { PersonReadyData } from '@/features/profile/view-models/person.types';
import { Button } from '@/ui/components/button';
import { FollowButton } from '@/ui/components/follow-button';

import { HelpButton } from './help-button';
import { MessageButton } from './message-button';
import { OutsideLinkAction } from './outside-link-action';
import { PERSON_TEST_IDS } from './person-test-ids';
import { outsideLinkDomain } from './present-person';

export type PersonActionsInput = {
  /** Opens the claim dialog. */
  onClaim: () => void;
  /** Opens the links sheet. */
  onEditLinks: () => void;
  /** The page is shown from the cache with no connection: what writes cannot be pressed. */
  stale: boolean;
};

/**
 * The actions of a person's header, in order. A retired profile has none. The owner gets the ways
 * into editing and nothing else. Everyone else gets Follow, then, where the view-model holds each:
 * "I'll help", Donate and Volunteer with the site each opens, Message, and "Claim this profile".
 * With no connection the actions that write say so and wait; the ones that only open a page stay.
 */
export function personActions(
  data: PersonReadyData,
  t: TFunction,
  open: PersonActionsInput,
): readonly ReactElement[] {
  const { person, owner, help, claim, links } = data;
  if (person.retiredAt !== null) {
    return [];
  }
  const offline = t('common:states.offlineAction');
  const actions: ReactElement[] = [];

  if (owner !== null) {
    actions.push(
      <Button
        key="edit"
        variant="secondary"
        label={t('profile:own.edit')}
        href={owner.editHref}
        testID={PERSON_TEST_IDS.editProfile}
      />,
    );
    if (person.tools.links) {
      actions.push(
        <Button
          key="links"
          variant="quiet"
          label={open.stale ? offline : t('profile:links.edit')}
          disabled={open.stale}
          onPress={open.onEditLinks}
          testID={PERSON_TEST_IDS.editLinks}
        />,
        <Button
          key="photo"
          variant="quiet"
          label={open.stale ? offline : t('profile:own.changePhoto')}
          disabled={open.stale}
          busy={!open.stale && owner.photoUpload.status === 'uploading'}
          onPress={owner.onChoosePhoto}
          testID={PERSON_TEST_IDS.changePhoto}
        />,
      );
    }
    return actions;
  }

  if (data.onToggleFollow !== null) {
    actions.push(
      <FollowButton
        key="follow"
        following={person.viewer.following}
        onToggle={data.onToggleFollow}
        subject={person.name}
        itemKey={`person:${person.id}`}
        testID={PERSON_TEST_IDS.follow}
      />,
    );
  }
  if (help !== null) {
    actions.push(<HelpButton key="help" help={help} stale={open.stale} t={t} />);
  }
  // Each is a plain link to the campaign's own page as sent, drawn where the view-model offers it
  // and the address is an https link to open.
  const { donateUrl, volunteerUrl } = person;
  const donateDomain = outsideLinkDomain(donateUrl);
  if (links.donate !== null && donateUrl !== null && donateDomain !== null) {
    actions.push(
      <OutsideLinkAction
        key="donate"
        label={t('profile:person.donate')}
        href={donateUrl}
        domain={donateDomain}
        testID={PERSON_TEST_IDS.donate}
        domainTestID={PERSON_TEST_IDS.donateDomain}
      />,
    );
  }
  const volunteerDomain = outsideLinkDomain(volunteerUrl);
  if (links.volunteer !== null && volunteerUrl !== null && volunteerDomain !== null) {
    actions.push(
      <OutsideLinkAction
        key="volunteer"
        label={t('profile:person.volunteer')}
        href={volunteerUrl}
        domain={volunteerDomain}
        testID={PERSON_TEST_IDS.volunteer}
        domainTestID={PERSON_TEST_IDS.volunteerDomain}
      />,
    );
  }
  if (data.messageHref !== null) {
    actions.push(<MessageButton key="message" href={data.messageHref} t={t} />);
  }
  if (claim !== null && claim.status === 'none') {
    actions.push(
      <Button
        key="claim"
        variant="secondary"
        label={open.stale ? offline : t('profile:person.claim')}
        disabled={open.stale}
        onPress={open.onClaim}
        testID={PERSON_TEST_IDS.claim}
      />,
    );
  }
  return actions;
}

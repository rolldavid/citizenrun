import type { TFunction } from '@citizenrun/shared';
import { Fragment } from 'react';
import type { ReactElement } from 'react';

import type { PersonReadyData } from '@/features/profile/view-models/person.types';
import { Button } from '@/ui/components/button';
import { FollowButton } from '@/ui/components/follow-button';

import { CampaignLink } from './campaign-link';
import { HelpButton } from './help-button';
import { hasMessage, MessageButton } from './message-button';
import { PERSON_TEST_IDS } from './person-test-ids';
import { outsideLinkDomain } from './present-person';
import type { PersonSupport } from './present-person';

export type PersonActionsInput = {
  /** Opens the links sheet. */
  onEditLinks: () => void;
  /** The page is shown from the cache with no connection: what writes cannot be pressed. */
  stale: boolean;
  /** Votes or money stand open: nothing of the app's own asks the reader to act. */
  besideMoney: boolean;
  /** Beside Follow; null draws nothing and keeps no room. */
  discuss: ReactElement | null;
  /** The campaign's own pages as public records give them, for a profile that names none itself. */
  support: PersonSupport | null;
};

/** What a person's page offers: the main two, side by side, then the smaller ones on the page itself. */
export type PersonActions = { main: readonly ReactElement[]; quiet: readonly ReactElement[] };

const NONE: PersonActions = { main: [], quiet: [] };

/** The owner's ways into editing, and into the discussion about them. */
function ownerActions(
  data: PersonReadyData,
  t: TFunction,
  { onEditLinks, stale, discuss }: PersonActionsInput,
): PersonActions {
  const { person, owner } = data;
  if (owner === null) {
    return NONE;
  }
  const offline = t('common:states.offlineAction');
  return {
    main: [
      <Button
        key="edit"
        variant="secondary"
        label={t('profile:own.edit')}
        href={owner.editHref}
        fullWidth={true}
        testID={PERSON_TEST_IDS.editProfile}
      />,
      ...(discuss === null ? [] : [<Fragment key="discuss">{discuss}</Fragment>]),
    ],
    quiet: person.tools.links
      ? [
          <Button
            key="links"
            variant="quiet"
            label={stale ? offline : t('profile:links.edit')}
            disabled={stale}
            onPress={onEditLinks}
            testID={PERSON_TEST_IDS.editLinks}
          />,
          <Button
            key="photo"
            variant="quiet"
            label={stale ? offline : t('profile:own.changePhoto')}
            disabled={stale}
            busy={!stale && owner.photoUpload.status === 'uploading'}
            onPress={owner.onChoosePhoto}
            testID={PERSON_TEST_IDS.changePhoto}
          />,
        ]
      : [],
  };
}

/**
 * What a person's page offers. A retired profile has nothing, and the owner gets the way into editing
 * and Discuss. Everyone else gets Follow and Discuss side by side, each half as wide as what holds
 * them; then as small ones, where the page has each: "I'll help", Message, and the campaign's own
 * Donate and Volunteer. Beside open votes or money the app's own Message is not drawn (D-948); "I'll
 * help" never is, because those sections then stand on screens of their own.
 */
export function personActions(
  data: PersonReadyData,
  t: TFunction,
  input: PersonActionsInput,
): PersonActions {
  const { person, owner, help, links } = data;
  if (person.retiredAt !== null) {
    return NONE;
  }
  if (owner !== null) {
    return ownerActions(data, t, input);
  }
  const main: ReactElement[] = [];
  const quiet: ReactElement[] = [];
  if (data.onToggleFollow !== null) {
    main.push(
      <FollowButton
        key="follow"
        following={person.viewer.following}
        onToggle={data.onToggleFollow}
        emphasis="lead"
        fullWidth={true}
        subject={person.name}
        itemKey={`person:${person.id}`}
        testID={PERSON_TEST_IDS.follow}
      />,
    );
  }
  if (input.discuss !== null) {
    main.push(<Fragment key="discuss">{input.discuss}</Fragment>);
  }
  if (help !== null && !input.besideMoney) {
    quiet.push(<HelpButton key="help" help={help} stale={input.stale} t={t} />);
  }
  const message = { href: data.messageHref, onAsk: data.onAskToMessage };
  if (hasMessage(message) && !input.besideMoney) {
    quiet.push(<MessageButton key="message" {...message} variant="quiet" t={t} />);
  }
  // Each opens the campaign's own page as sent, where the address is an https link to open: the
  // one the owner gave, else the one public records give.
  const campaign = (
    kind: 'donate' | 'volunteer',
    label: string,
    ownUrl: string | null,
    openID: string,
    ownIDs: { link: string; domain: string },
  ): void => {
    const ownDomain = links[kind] === null ? null : outsideLinkDomain(ownUrl);
    const found = input.support?.header.find((link) => link.id === kind);
    const target =
      ownUrl !== null && ownDomain !== null
        ? { href: ownUrl, domain: ownDomain, ids: ownIDs }
        : found === undefined
          ? null
          : {
              href: found.href,
              domain: found.host,
              ids: { link: found.testID, domain: ownIDs.domain },
            };
    if (target !== null) {
      quiet.push(
        <CampaignLink
          key={kind}
          label={label}
          href={target.href}
          domain={target.domain}
          t={t}
          testIDs={{ open: openID, ...target.ids }}
        />,
      );
    }
  };
  campaign('donate', t('profile:person.donate'), person.donateUrl, PERSON_TEST_IDS.donateOpen, {
    link: PERSON_TEST_IDS.donate,
    domain: PERSON_TEST_IDS.donateDomain,
  });
  campaign(
    'volunteer',
    t('profile:person.volunteer'),
    person.volunteerUrl,
    PERSON_TEST_IDS.volunteerOpen,
    { link: PERSON_TEST_IDS.volunteer, domain: PERSON_TEST_IDS.volunteerDomain },
  );
  return { main, quiet };
}

import type { TFunction } from '@citizenrun/shared';
import { useRef, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { HostInstance } from 'react-native';

import { Button } from '@/ui/components/button';
import { LeavePopover } from '@/ui/components/leave-popover';

export type CampaignLinkProps = {
  /** "Donate" or "Volunteer". */
  label: string;
  /** The campaign's own https page, as sent. */
  href: string;
  domain: string;
  t: TFunction;
  /** The button that asks, the link in the window it opens, and the site printed there. */
  testIDs: { open: string; link: string; domain: string };
};

/**
 * Donate or Volunteer on a person's page: a quiet button that opens a small window, which says that
 * the campaign's own page is about to open and on what site, with the plain link to it (INV-28).
 */
export function CampaignLink({ label, href, domain, t, testIDs }: CampaignLinkProps): JSX.Element {
  const anchor = useRef<HostInstance>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      {/* The window's anchor: a view of the button's own size, which a phone keeps in its tree. */}
      <View ref={anchor} collapsable={false}>
        <Button
          variant="quiet"
          label={label}
          trailingIcon="external"
          onPress={() => {
            setOpen(true);
          }}
          testID={testIDs.open}
        />
      </View>
      <LeavePopover
        open={open}
        onClose={() => {
          setOpen(false);
        }}
        anchor={anchor}
        title={t('profile:person.leaves')}
        href={href}
        domain={domain}
        openLabel={t('profile:person.leavesOpen')}
        testID={`${testIDs.link}-leave`}
        linkTestID={testIDs.link}
        domainTestID={testIDs.domain}
      />
    </>
  );
}

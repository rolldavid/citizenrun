import type { JSX, RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';

import { size, space } from '@/ui/tokens';

import { Button } from './button';
import { Popover } from './popover';
import { Text } from './text';

export type LeavePopoverProps = {
  open: boolean;
  onClose: () => void;
  /** The button that was pressed. */
  anchor: RefObject<HostInstance | null>;
  /** What is about to open, as one sentence: "This opens the campaign's own page". */
  title: string;
  /** The page as it was sent: "Open" is a plain link to it and nothing else. */
  href: string;
  /** The site it is on, printed whole. */
  domain: string;
  /** The word of the link that leaves. */
  openLabel: string;
  testID: string;
  /** The ids of the link that leaves and of the printed site. */
  linkTestID: string;
  domainTestID: string;
};

const FOOT: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  justifyContent: 'flex-end',
  gap: space.x2,
  paddingTop: space.x3,
};

/**
 * C-LeavePopover: says that a press leaves the app, and for where, before it does (INV-28). The
 * sentence, the site by its whole domain, a way back and a plain link to the page: the system
 * browser on a phone, a new tab on the web. The app takes no part in what happens there.
 */
export function LeavePopover({
  open,
  onClose,
  anchor,
  title,
  href,
  domain,
  openLabel,
  testID,
  linkTestID,
  domainTestID,
}: LeavePopoverProps): JSX.Element {
  const { t } = useTranslation('common');
  return (
    <Popover
      open={open}
      onClose={onClose}
      anchor={anchor}
      width={size.accountMenu}
      label={title}
      testID={testID}
    >
      <Text role="label">{title}</Text>
      <Text role="caption" tone="secondary" selectable={true} testID={domainTestID}>
        {domain}
      </Text>
      <View style={FOOT}>
        <Button
          variant="quiet"
          size="sm"
          label={t('cancel')}
          onPress={onClose}
          testID={`${testID}-cancel`}
        />
        <Button
          variant="primary"
          size="sm"
          label={openLabel}
          accessibilityLabel={t('ui.link.external', { label: openLabel })}
          trailingIcon="external"
          href={href}
          external={true}
          onPress={onClose}
          testID={linkTestID}
        />
      </View>
    </Popover>
  );
}

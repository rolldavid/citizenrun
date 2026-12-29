import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { size } from '@/ui/tokens';

import { Icon } from './icon';
import { Link } from './link';

export type OfficialLinkProps = {
  /** The official rule or instructions: an https address outside the app. */
  href: string;
  /** What it opens: "Read the official eligibility rule". */
  label: string;
  testID: string;
};

const TARGET: ViewStyle = {
  width: size.target,
  height: size.target,
  alignItems: 'center',
  justifyContent: 'center',
};

/**
 * C-OfficialLink: the small circled "i" beside a fact, which opens the one official text that
 * applies to it. It draws no words of its own, so its name says what it opens. A fact with no such
 * text has no icon: the caller draws this only with an address.
 */
export function OfficialLink({ href, label, testID }: OfficialLinkProps): JSX.Element {
  return (
    <Link href={href} external={true} variant="bare" label={label} testID={testID}>
      <View style={TARGET}>
        <Icon name="info" size="medium" tone="brand" />
      </View>
    </Link>
  );
}

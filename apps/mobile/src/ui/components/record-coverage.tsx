import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { size } from '@/ui/tokens';

import { Link } from './link';
import { Text } from './text';

export type RecordCoverageProps = {
  /** The one line that says why a record cannot be shown in full, the same for everyone in that state. */
  text: string;
  /** A body's own page of minutes, where one is sent. */
  link: { label: string; url: string } | null;
  testID: string;
};

// The link keeps a target's height to itself.
const LINK: ViewStyle = { minHeight: size.target, justifyContent: 'center' };

/**
 * C-RecordCoverage: the fixed state of a person whose record cannot be shown in full. One sentence
 * in the type of every other sentence, and under it the body's own page where one is sent, as a
 * link that opens outside the app. It is a fact about coverage: no drawing, no empty state and no
 * guess stands in for the record.
 */
export function RecordCoverage({ text, link, testID }: RecordCoverageProps): JSX.Element {
  return (
    <View testID={testID}>
      <Text role="body" selectable={true}>
        {text}
      </Text>
      {link === null ? null : (
        <View style={LINK}>
          <Text role="caption">
            <Link external={true} variant="inline" href={link.url} testID={`${testID}-link`}>
              {link.label}
            </Link>
          </Text>
        </View>
      )}
    </View>
  );
}

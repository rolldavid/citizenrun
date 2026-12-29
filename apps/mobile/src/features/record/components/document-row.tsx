import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Link } from '@/ui/components/link';
import { Text } from '@/ui/components/text';
import type { DocumentRowProps } from '@/ui/present/present-record';
import { size, space } from '@/ui/tokens';

export type { DocumentRowProps } from '@/ui/present/present-record';

const UNDER: ViewStyle = { marginTop: space.x1 };
const APART: ViewStyle = { marginTop: space.x2 };
// The document's link keeps a target's height to itself.
const LINK: ViewStyle = { minHeight: size.target, justifyContent: 'center' };
const LINK_LINE = { role: 'caption' } as const;

/**
 * C-DocumentRow: one filed document about a person, as the document itself. Its title as filed,
 * who published it and when, its own words in quotation marks where it is sent with them, and the
 * document as a link that opens outside the app. Nothing is summarised: the row names no outcome,
 * and carries no tag, mark or tint for what the document found.
 */
export function DocumentRow({ title, quote, meta, link, testID }: DocumentRowProps): JSX.Element {
  return (
    <View testID={testID}>
      <Text role="label" selectable={true}>
        {title}
      </Text>
      <View style={UNDER}>
        <Text role="meta" tone="secondary" selectable={true}>
          {meta}
        </Text>
      </View>
      {quote === null ? null : (
        <View style={APART}>
          <Text role="body" selectable={true}>
            {quote}
          </Text>
        </View>
      )}
      {link === null ? null : (
        <Link external={true} href={link.url} row={LINK} line={LINK_LINE} testID={`${testID}-open`}>
          {link.label}
        </Link>
      )}
    </View>
  );
}

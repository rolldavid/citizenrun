import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { size, space } from '@/ui/tokens';

import { Link } from './link';
import { Rule } from './rule';
import { Text } from './text';

export type ReceiptLinksProps = {
  form: 'list';
  links: readonly {
    id: string;
    /** The sentence that says what the link opens, as it was sent. */
    label: string;
    host: string;
    url: string;
  }[];
  /**
   * For a caller that opens an address itself. The link opens an outside address on every platform,
   * so this component never calls it.
   */
  onOpen: (url: string) => void;
  testID: string;
};

// Each link keeps a target's height to itself.
const ITEM: ViewStyle = {
  minHeight: size.target,
  justifyContent: 'center',
  paddingVertical: space.x3,
};
const HOST: ViewStyle = { marginTop: space.x1 };

/**
 * C-ReceiptLinks: the links a receipt opens, each a whole sentence that says what it opens, with
 * its host under it, a soft rule between two. A link opens outside the app. Nothing is fetched from
 * a link and no page is previewed; a label is never shortened. No link draws nothing.
 */
export function ReceiptLinks({ links, testID }: ReceiptLinksProps): JSX.Element | null {
  if (links.length === 0) {
    return null;
  }
  return (
    <View role="list">
      {links.map((link, index) => (
        <View key={link.id} role="listitem">
          {index === 0 ? null : <Rule variant="soft" />}
          <View style={ITEM}>
            <Text role="body">
              <Link external={true} href={link.url} testID={`${testID}-${String(index)}`}>
                {link.label}
              </Link>
            </Text>
            <View style={HOST}>
              <Text role="meta" tone="secondary" selectable={true}>
                {link.host}
              </Text>
            </View>
          </View>
        </View>
      ))}
    </View>
  );
}

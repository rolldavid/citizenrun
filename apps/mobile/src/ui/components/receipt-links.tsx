import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { size, space } from '@/ui/tokens';

import { useLineTarget } from './line-target';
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
const LINK_LINE = { role: 'body' } as const;
// The site's name stands right under the link and is part of its target: a press on it falls through.
const HOST: ViewStyle = { marginTop: space.x1 };

/**
 * C-ReceiptLinks: the links a receipt opens, each a whole sentence that says what it opens, with
 * its host under it, a soft rule between two. A link opens outside the app. Nothing is fetched from
 * a link and no page is previewed; a label is never shortened. No link draws nothing.
 */
export function ReceiptLinks({ links, testID }: ReceiptLinksProps): JSX.Element | null {
  const linkTarget = useLineTarget('body', 'text');
  if (links.length === 0) {
    return null;
  }
  return (
    <View role="list">
      {links.map((link, index) => (
        <View key={link.id} role="listitem">
          {index === 0 ? null : <Rule variant="soft" />}
          <View style={ITEM}>
            <Link
              external={true}
              href={link.url}
              line={LINK_LINE}
              drawn={linkTarget}
              testID={`${testID}-${String(index)}`}
            >
              {link.label}
            </Link>
            <View style={HOST} pointerEvents="none">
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

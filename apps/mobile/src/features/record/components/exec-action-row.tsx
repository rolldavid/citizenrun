import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Link } from '@/ui/components/link';
import { Text } from '@/ui/components/text';
import type { ExecActionRowProps } from '@/ui/present/present-record';
import { size, space } from '@/ui/tokens';

export type { ExecActionRowProps } from '@/ui/present/present-record';

const UNDER: ViewStyle = { marginTop: space.x1 };
// Each outside link keeps a target's height to itself.
const LINK: ViewStyle = { minHeight: size.target, justifyContent: 'center' };
const LINK_LINE = { role: 'caption' } as const;

/**
 * C-ExecActionRow: one executive act of an office. The act as the sentence that was sent, its date
 * and each official page as a link that opens outside the app. A signature, a veto, an order and an
 * agreement are sentences in one type: no kind has a tag, an icon or a tint, so none reads as
 * approved or opposed.
 */
export function ExecActionRow({ line, date, links, testID }: ExecActionRowProps): JSX.Element {
  return (
    <View testID={testID}>
      <Text role="body" selectable={true}>
        {line}
      </Text>
      <View style={UNDER}>
        <Text role="meta" tone="secondary">
          {date}
        </Text>
      </View>
      {links.map((link) => (
        <Link
          key={link.id}
          external={true}
          href={link.url}
          row={LINK}
          line={LINK_LINE}
          testID={`${testID}-link-${link.id}`}
        >
          {link.label}
        </Link>
      ))}
    </View>
  );
}

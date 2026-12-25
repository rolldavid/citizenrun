import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useLineTarget } from '@/ui/components/line-target';
import { Link } from '@/ui/components/link';
import { Text } from '@/ui/components/text';
import { UnderReview } from '@/ui/components/under-review';
import type { DocumentRowProps } from '@/ui/present/present-record';
import { rule, size, space } from '@/ui/tokens';

import { ReportButton } from './report-button';

export type { DocumentRowProps } from '@/ui/present/present-record';

const UNDER: ViewStyle = { marginTop: space.x1 };
const APART: ViewStyle = { marginTop: space.x2 };
// The document's link keeps a target's height to itself.
const LINK: ViewStyle = { minHeight: size.target, justifyContent: 'center' };
const LINK_LINE = { role: 'caption' } as const;
// The site's name stands right under the link and is part of its target: a press on it falls through.
// Over it the row leaves 3 points, up to the target of the row before.
const LINK_ROOM = { top: space.x1 - rule.hairline };
// The small button keeps its own width, under the link.
const CONTROL: ViewStyle = { alignItems: 'flex-start' };

/**
 * C-DocumentRow: one filed document about a person, as the document itself. Its title as filed,
 * who published it and when, its own words in quotation marks where it is sent with them, the
 * document as a link that opens outside the app with its host, and "Report a problem". Nothing is
 * summarised: the row names no outcome, and carries no tag, mark or tint for what the document
 * found. A held document keeps its title and shows the notice in place of its words and its link.
 */
export function DocumentRow({
  title,
  quote,
  meta,
  link,
  report,
  underReview,
  testID,
}: DocumentRowProps): JSX.Element {
  const linkTarget = useLineTarget('caption', 'text');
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
      {underReview !== null ? (
        <View style={APART}>
          <UnderReview text={underReview} testID={`${testID}-under-review`} />
        </View>
      ) : (
        <>
          {quote === null ? null : (
            <View style={APART}>
              <Text role="body" selectable={true}>
                {quote}
              </Text>
            </View>
          )}
          {link === null ? null : (
            <View style={LINK}>
              <Link
                external={true}
                href={link.url}
                line={LINK_LINE}
                drawn={linkTarget}
                room={LINK_ROOM}
                testID={`${testID}-open`}
              >
                {link.label}
              </Link>
              <View style={UNDER} pointerEvents="none">
                <Text role="meta" tone="secondary" selectable={true}>
                  {link.host}
                </Text>
              </View>
            </View>
          )}
          {report === null ? null : (
            <View style={CONTROL}>
              <ReportButton report={report} testID={`${testID}-report`} />
            </View>
          )}
        </>
      )}
    </View>
  );
}

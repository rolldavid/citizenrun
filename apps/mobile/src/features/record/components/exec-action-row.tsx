import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useLineTarget } from '@/ui/components/line-target';
import { Link } from '@/ui/components/link';
import { Text } from '@/ui/components/text';
import { UnderReview } from '@/ui/components/under-review';
import type { ExecActionRowProps } from '@/ui/present/present-record';
import { rule, size, space } from '@/ui/tokens';

import { ReportButton } from './report-button';

export type { ExecActionRowProps } from '@/ui/present/present-record';

const UNDER: ViewStyle = { marginTop: space.x1 };
// Each outside link keeps a target's height to itself.
const LINK: ViewStyle = { minHeight: size.target, justifyContent: 'center' };
const LINK_LINE = { role: 'caption' } as const;
// The site's name stands right under the link and is part of its target: a press on it falls through.
// Over it the row leaves 3 points, up to the target of the row before.
const LINK_ROOM = { top: space.x1 - rule.hairline };
// The small button keeps its own width, under the links.
const CONTROL: ViewStyle = { marginLeft: -space.x2, alignItems: 'flex-start' };

/**
 * C-ExecActionRow: one executive act of an office. The act as the sentence that was sent, its date,
 * each official page as a link that opens outside the app with its host, and "Report a problem"
 * where the act can be reported. A signature, a veto, an order and an agreement are sentences in
 * one type: no kind has a tag, an icon or a tint, so none reads as approved or opposed. A held act
 * is the notice and nothing of the act.
 */
export function ExecActionRow({
  line,
  date,
  links,
  report,
  underReview,
  testID,
}: ExecActionRowProps): JSX.Element {
  const linkTarget = useLineTarget('caption', 'text');
  if (underReview !== null) {
    return (
      <View testID={testID}>
        <UnderReview text={underReview} testID={`${testID}-under-review`} />
      </View>
    );
  }
  return (
    <View testID={testID}>
      {line === null ? null : (
        <Text role="body" selectable={true}>
          {line}
        </Text>
      )}
      {date === null ? null : (
        <View style={UNDER}>
          <Text role="meta" tone="secondary">
            {date}
          </Text>
        </View>
      )}
      {links.map((link) => (
        <View key={link.id} style={LINK}>
          <Link
            external={true}
            href={link.url}
            line={LINK_LINE}
            {...(link.host === null ? { row: LINK } : { drawn: linkTarget, room: LINK_ROOM })}
            testID={`${testID}-link-${link.id}`}
          >
            {link.label}
          </Link>
          {link.host === null ? null : (
            <View style={UNDER} pointerEvents="none">
              <Text role="meta" tone="secondary" selectable={true}>
                {link.host}
              </Text>
            </View>
          )}
        </View>
      ))}
      {report === null ? null : (
        <View style={CONTROL}>
          <ReportButton report={report} testID={`${testID}-report`} />
        </View>
      )}
    </View>
  );
}

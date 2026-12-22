import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Link } from '@/ui/components/link';
import { Text } from '@/ui/components/text';
import { UnderReview } from '@/ui/components/under-review';
import type { ExecActionRowProps } from '@/ui/present/present-record';
import { size, space } from '@/ui/tokens';

import { ReportButton } from './report-button';

export type { ExecActionRowProps } from '@/ui/present/present-record';

const UNDER: ViewStyle = { marginTop: space.x1 };
// Each outside link keeps a target's height to itself.
const LINK: ViewStyle = { minHeight: size.target, justifyContent: 'center' };
// The small button keeps its own width, under the links.
const CONTROL: ViewStyle = { alignItems: 'flex-start' };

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
          <Text role="caption">
            <Link
              external={true}
              variant="inline"
              href={link.url}
              testID={`${testID}-link-${link.id}`}
            >
              {link.label}
            </Link>
          </Text>
          {link.host === null ? null : (
            <View style={UNDER}>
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

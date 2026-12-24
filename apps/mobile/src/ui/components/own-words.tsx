import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { ReportControl } from '@/ui/present/present-funding';
import { size, space } from '@/ui/tokens';

import { Button } from './button';
import { Link } from './link';
import { Text } from './text';
import { UnderReview } from './under-review';

export type OwnWordsProps = {
  /** The person's quoted words, as the line was sent; null for a held quote. */
  line: string | null;
  /** Where the words were published: the page's domain and its address; null for a held quote. */
  source: { label: string; url: string } | null;
  /** The date the page was last checked, worded. */
  checked: string | null;
  /** Opens the earlier statements on the topic. */
  history: { label: string; onPress: () => void } | null;
  /**
   * Opens the report sheet, or with `href` the correction form for a reader with no session;
   * offline it is the disabled form.
   */
  report: ReportControl;
  /** The line of a held quote; null otherwise. */
  underReview: string | null;
  /**
   * For a caller that opens an address itself. The source opens an outside address on every
   * platform, so this component never calls it.
   */
  onOpen: (url: string) => void;
  testID: string;
};

const UNDER: ViewStyle = { marginTop: space.x1 };
// The source keeps a target's height to itself.
const SOURCE: ViewStyle = { minHeight: size.target, justifyContent: 'center' };
const CONTROLS: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  gap: space.x2,
  marginTop: space.x1,
  // A quiet button's words stand on the text's edge.
  marginLeft: -space.x2,
};

/**
 * C-OwnWords: a person's own quoted words on a topic. The line as it was sent, the page it is
 * from as a link that opens outside the app, the date the page was checked, and the controls for
 * earlier statements and for reporting. No word stands before or after the quote, and nothing
 * says what the person supports or believes. A held quote is the notice in place of the words and
 * their source.
 */
export function OwnWords({
  line,
  source,
  checked,
  history,
  report,
  underReview,
  testID,
}: OwnWordsProps): JSX.Element {
  const held = underReview !== null;
  return (
    <View testID={testID}>
      {held ? (
        <UnderReview text={underReview} />
      ) : (
        <>
          {line === null ? null : (
            <Text role="caption" tone="secondary" selectable={true}>
              {line}
            </Text>
          )}
          {source === null ? null : (
            <View style={SOURCE}>
              <Text role="caption">
                <Link
                  external={true}
                  variant="inline"
                  href={source.url}
                  testID={`${testID}-source`}
                >
                  {source.label}
                </Link>
              </Text>
            </View>
          )}
        </>
      )}
      {checked === null ? null : (
        <View style={held ? UNDER : null}>
          <Text role="meta" tone="secondary">
            {checked}
          </Text>
        </View>
      )}
      {history === null && report === null ? null : (
        <View style={CONTROLS}>
          {history === null ? null : (
            <Button
              variant="quiet"
              size="sm"
              label={history.label}
              onPress={history.onPress}
              testID={`${testID}-history`}
            />
          )}
          {report === null ? null : 'disabled' in report ? (
            <Button
              variant="quiet"
              size="sm"
              label={report.label}
              disabled={true}
              testID={`${testID}-report`}
            />
          ) : 'href' in report ? (
            <Button
              variant="quiet"
              size="sm"
              label={report.label}
              href={report.href}
              testID={`${testID}-report`}
            />
          ) : (
            <Button
              variant="quiet"
              size="sm"
              label={report.label}
              onPress={report.onPress}
              testID={`${testID}-report`}
            />
          )}
        </View>
      )}
    </View>
  );
}

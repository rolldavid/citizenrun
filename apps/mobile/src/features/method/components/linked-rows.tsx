import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Link } from '@/ui/components/link';
import { MoreRows, QUIET_FOCUS, useFirstRows } from '@/ui/components/more-rows';
import type { WebFocusProps } from '@/ui/components/more-rows';
import { Text } from '@/ui/components/text';
import type { LinkedFact } from '@/ui/present/present-method-money';
import { size, space } from '@/ui/tokens';

import type { MethodWords } from './method-words';

const ROW: ViewStyle = { paddingBottom: space.x3 };
// A name that opens a page keeps a target's height to itself.
const NAME_LINK: ViewStyle = { minHeight: size.target, justifyContent: 'center' };
const NAME: ViewStyle = { paddingTop: space.x3, paddingBottom: space.x1 };
const NAME_LINE = { role: 'label' } as const;
/**
 * A list of names, each opening its official page, with what is known of it in a line under it. It
 * stands in the order given, the first rows and then more when asked for.
 */
export function LinkedRows({
  label,
  rows,
  words,
  testID,
}: {
  /** Names the list for a screen reader. */
  label: string;
  rows: readonly LinkedFact[];
  words: MethodWords;
  testID: string;
}): JSX.Element {
  const { shown, landing, landingRef, onMore } = useFirstRows(rows.length);
  const focusable: WebFocusProps = { tabIndex: -1 };
  return (
    <View testID={testID}>
      <View role="list" aria-label={label}>
        {rows.slice(0, shown).map((row, index) => (
          // The rows stand in the order sent and never reorder, so a row's place is its key.
          <View
            key={index}
            role="listitem"
            style={landing === index ? [ROW, QUIET_FOCUS] : ROW}
            {...(landing === index ? { ref: landingRef, ...focusable } : {})}
            testID={`${testID}-${String(index)}`}
          >
            {row.url === null ? (
              <View style={NAME}>
                <Text role="label">{row.name}</Text>
              </View>
            ) : (
              <Link
                external={true}
                href={row.url}
                row={NAME_LINK}
                line={NAME_LINE}
                testID={`${testID}-${String(index)}-link`}
              >
                {row.name}
              </Link>
            )}
            <Text role="caption" tone="secondary" selectable={true}>
              {row.words}
            </Text>
          </View>
        ))}
      </View>
      <MoreRows
        label={words.t('funding:ui.showMore')}
        accessibilityLabel={words.t('funding:ui.showMoreOf', { list: label })}
        onMore={onMore}
        testID={`${testID}-more`}
      />
    </View>
  );
}

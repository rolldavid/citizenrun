import { useEffect, useRef, useState } from 'react';
import type { JSX, RefObject } from 'react';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { Link } from '@/ui/components/link';
import { Text } from '@/ui/components/text';
import { focusTarget } from '@/ui/focus';
import type { LinkedFact } from '@/ui/present/present-method-money';
import { size, space } from '@/ui/tokens';

import { FIRST_ROWS } from '../view-models/constants';

import type { MethodWords } from './method-words';

/** What only the web reads of a holder that takes focus from code and is no stop for the Tab key. */
export type WebFocusProps = { tabIndex?: -1 };

const ROW: ViewStyle = { paddingBottom: space.x3 };
// A name that opens a page keeps a target's height to itself.
const NAME_LINK: ViewStyle = { minHeight: size.target, justifyContent: 'center' };
const NAME: ViewStyle = { paddingTop: space.x3, paddingBottom: space.x1 };
const NAME_LINE = { role: 'label' } as const;
const MORE: ViewStyle = { flexDirection: 'row', marginTop: space.x2 };
// The holder takes focus from code and is no control, so it draws no ring.
export const QUIET_FOCUS: ViewStyle = { outlineStyle: 'solid', outlineWidth: 0 };

/**
 * The first rows of a long list, and the next ones each time the reader asks. The first row that
 * arrives takes the focus, because the control that brought it can leave.
 */
export function useFirstRows(total: number): {
  shown: number;
  /** The place of the row that takes the focus; null before the reader has asked for more. */
  landing: number | null;
  landingRef: RefObject<ViewInstance | null>;
  onMore: (() => void) | null;
} {
  const [shown, setShown] = useState(FIRST_ROWS);
  const [landing, setLanding] = useState<number | null>(null);
  const landingRef = useRef<ViewInstance>(null);
  useEffect(() => {
    if (landing !== null && landingRef.current !== null) focusTarget(landingRef.current);
  }, [landing]);
  return {
    shown: Math.min(shown, total),
    landing,
    landingRef,
    onMore:
      shown >= total
        ? null
        : () => {
            setLanding(shown);
            setShown(shown + FIRST_ROWS);
          },
  };
}

/** The control under a list that has more rows. */
export function MoreRows({
  list,
  onMore,
  words,
  testID,
}: {
  /** Names the list, so that one page's controls are told apart by their names. */
  list: string;
  onMore: (() => void) | null;
  words: MethodWords;
  testID: string;
}): JSX.Element | null {
  return onMore === null ? null : (
    <View style={MORE}>
      <Button
        variant="secondary"
        size="sm"
        label={words.t('funding:ui.showMore')}
        accessibilityLabel={words.t('funding:ui.showMoreOf', { list })}
        onPress={onMore}
        testID={testID}
      />
    </View>
  );
}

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
      <MoreRows list={label} onMore={onMore} words={words} testID={`${testID}-more`} />
    </View>
  );
}

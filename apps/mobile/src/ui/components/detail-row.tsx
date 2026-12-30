import { useRef } from 'react';
import type { JSX, ReactNode, RefObject } from 'react';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import { size, space } from '@/ui/tokens';

import { Icon } from './icon';
import { Pressable } from './pressable';
import { ROW_OUTSET } from './row-room';
import { Text } from './text';
import { WordSpace } from './word-space';

/** Under the page's name and the heading over the parts. */
const HEADING_LEVEL = 3;
const ROW: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x3,
  minHeight: size.listRowMin,
  paddingVertical: space.x2,
};
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };
const OPENED: ViewStyle = { paddingTop: space.x2, paddingBottom: space.x6 };

/** The name of a part and what it says in one line. */
function PartWords({ title, line }: { title: string; line: string | null }): JSX.Element {
  return (
    <View style={WORDS}>
      <Text role="bodyStrong">{title}</Text>
      {line === null ? null : (
        <>
          <WordSpace />
          <Text role="caption" tone="secondary">
            {line}
          </Text>
        </>
      )}
    </View>
  );
}

/** The row of a part that stands on a screen of its own: a link in the place of the folded part. */
export function DetailLink({
  title,
  href,
  testID,
}: {
  title: string;
  href: string;
  testID: string;
}): JSX.Element {
  return (
    <View role="heading" aria-level={HEADING_LEVEL}>
      <Pressable
        role="link"
        href={href}
        label={title}
        hover="fill"
        feedback="fill"
        outset={ROW_OUTSET}
        testID={testID}
      >
        <View style={ROW}>
          <PartWords title={title} line={null} />
          <Icon name="chevronRight" size="medium" tone="brand" />
        </View>
      </Pressable>
    </View>
  );
}

/**
 * C-DetailRow: one part of a page behind its section link: its name, what it says in one line, and under them,
 * once it is open, the part itself. It stands on the page's own ground with no panel round it, and
 * what is in it is drawn only while it is open. The row is a heading with the button inside, so a screen
 * reader finds the part among the page's headings.
 */
export function DetailRow({
  title,
  line,
  open,
  onToggle,
  testID,
  children,
}: {
  title: string;
  /** The part at a glance; null for a part that says nothing shorter than itself. */
  line: string | null;
  open: boolean;
  onToggle: () => void;
  testID: string;
  children: (opener: RefObject<ViewInstance | null>) => ReactNode;
}): JSX.Element {
  const opener = useRef<ViewInstance>(null);
  return (
    <View>
      <View role="heading" aria-level={HEADING_LEVEL}>
        <Pressable
          ref={opener}
          role="button"
          label={line === null ? title : `${title}. ${line}`}
          state={{ expanded: open }}
          hover="fill"
          feedback="fill"
          outset={ROW_OUTSET}
          onPress={onToggle}
          testID={testID}
        >
          <View style={ROW}>
            <PartWords title={title} line={line} />
            <Icon name={open ? 'minus' : 'chevronDown'} size="medium" tone="brand" />
          </View>
        </Pressable>
      </View>
      {open ? <View style={OPENED}>{children(opener)}</View> : null}
    </View>
  );
}

import { useRef } from 'react';
import type { JSX, ReactNode, RefObject } from 'react';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import { Icon } from '@/ui/components/icon';
import { Pressable } from '@/ui/components/pressable';
import { ROW_OUTSET } from '@/ui/components/row-room';
import { Text } from '@/ui/components/text';
import { WordSpace } from '@/ui/components/word-space';
import { size, space } from '@/ui/tokens';

import { OFFICE_TEST_IDS } from './office-test-ids';
import type { OfficeDetailId } from './present-office';

const ROW: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x3,
  minHeight: size.listRowMin,
  paddingVertical: space.x2,
};
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };
const OPENED: ViewStyle = { paddingTop: space.x2, paddingBottom: space.x6 };

/**
 * One part of the page behind its section link: its name, what it says in one line, and under them,
 * once it is open, the part itself. It stands on the page's own ground with no panel round it, and
 * what is in it is drawn only while it is open.
 */
export function OfficeDetailRow({
  id,
  title,
  line,
  open,
  onToggle,
  children,
}: {
  id: OfficeDetailId;
  title: string;
  /** The part at a glance; null for a part that says nothing shorter than itself. */
  line: string | null;
  open: boolean;
  onToggle: (id: OfficeDetailId) => void;
  children: (opener: RefObject<ViewInstance | null>) => ReactNode;
}): JSX.Element {
  const opener = useRef<ViewInstance>(null);
  return (
    <View>
      <Pressable
        ref={opener}
        role="button"
        label={line === null ? title : `${title}. ${line}`}
        state={{ expanded: open }}
        hover="fill"
        feedback="fill"
        outset={ROW_OUTSET}
        onPress={() => {
          onToggle(id);
        }}
        testID={`${OFFICE_TEST_IDS.detail}-${id}`}
      >
        <View style={ROW}>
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
          <Icon name={open ? 'minus' : 'chevronDown'} size="medium" tone="brand" />
        </View>
      </Pressable>
      {open ? <View style={OPENED}>{children(opener)}</View> : null}
    </View>
  );
}

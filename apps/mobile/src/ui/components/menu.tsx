import { useLayoutEffect, useRef, useState } from 'react';
import type { JSX, RefObject } from 'react';
import { View } from 'react-native';
import type { HostInstance, ViewInstance, ViewStyle } from 'react-native';

import type { IconName } from '@/ui/icons';
import { radius, size, space } from '@/ui/tokens';

import { Icon } from './icon';
import { KeyGroup, menuRowAfterKey } from './key-group';
import type { KeyGroupKey } from './key-group';
import { Popover } from './popover';
import type { PopoverPlacement } from './popover-placement';
import { Pressable } from './pressable';
import { Sheet } from './sheet';
import { Text } from './text';
import { useKeptForm } from './use-kept-form';

export type MenuProps = {
  open: boolean;
  onClose: () => void;
  /** The control the menu stands by on a wider screen: the `more` button that opens it. */
  anchor: RefObject<HostInstance | null>;
  /** At most seven actions, in order; a destructive one comes last. */
  items: readonly {
    id: string;
    label: string;
    icon?: IconName;
    /** The current choice, at the end of the row: it is part of the row's name. */
    value?: string;
    destructive?: boolean;
    disabled?: boolean;
    onSelect: () => void;
  }[];
  /** Of the popover. Default 'below-end'. */
  placement?: PopoverPlacement;
  /** Of the popover. Default the control's width, never under size.popoverMin. */
  width?: number;
  /**
   * Default 'list'. 'panel': the rows stand inside a small margin with round corners of their own,
   * in the label role: the account menu at the foot of the rail.
   */
  form?: 'list' | 'panel';
  /** The accessible name of the menu. */
  label: string;
  testID: string;
};

/** The most actions a menu holds. */
const MAX_ITEMS = 7;

// A row is as high as a target at least and has no fixed height: a label that wraps keeps room
// above and below it, so two rows never read as one block of lines.
const ROW: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x3,
  paddingHorizontal: space.x4,
  paddingVertical: space.x2,
};
const ROW_PANEL: ViewStyle = { ...ROW, paddingHorizontal: space.x3 };
// In a popover the rows stand off its edge, and the words keep their place in it.
const ROW_LIST: ViewStyle = { ...ROW, paddingHorizontal: space.x4 - space.x2 };
// Beside rows with an icon, one without keeps its room, so the words of a menu share one edge.
const NO_ICON: ViewStyle = { width: size.icon.medium };
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };
// Beside a value the action keeps its own width and the value wraps: a word is never broken.
const WORDS_BESIDE: ViewStyle = { flexGrow: 1, flexShrink: 0 };
const VALUE: ViewStyle = { flexShrink: 1, minWidth: 0 };

/**
 * Gives a control the focus where a layer notes what had it and hands it back: on the web, whose
 * element has attributes. A phone's view has none, and a phone's layer hands no focus back.
 */
function handFocusTo(control: RefObject<HostInstance | null>): void {
  const host = control.current;
  if (host !== null && 'setAttribute' in host) {
    host.focus();
  }
}

/**
 * C-Menu: the short list of actions behind `more`. A sheet on a phone and a popover by its control
 * on a wider screen, with the same rows: an icon where the action has one, and its name. A
 * destructive action is drawn in the danger color and comes last. The menu is one stop in the Tab
 * order: Up and Down move through the rows, Home and End go to the ends, and nothing wraps.
 * Choosing a row closes the menu first and then acts, so what the action opens finds no overlay
 * still up: a menu that closes after a row was chosen goes at once, without its way out. A phone
 * cannot put a layer up beside one it is still taking down. The menu is opened from its control:
 * the control has the focus as the menu opens and again when a chosen row has taken the menu down,
 * so the focus comes back to it when the menu closes, and a layer the row's action opens gives the
 * focus back to it too, never to a row that is no longer there.
 */
export function Menu({
  open,
  onClose,
  anchor,
  items,
  placement = 'below-end',
  width,
  form = 'list',
  label,
  testID,
}: MenuProps): JSX.Element | null {
  const rows = useRef<(ViewInstance | null)[]>([]);
  // The row that holds the focus, and alone takes the Tab key.
  const [active, setActive] = useState(0);
  const [wasOpen, setWasOpen] = useState(open);
  // A row was chosen since the menu opened.
  const [chose, setChose] = useState(false);
  // A menu that opens starts at its first row.
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) {
      setActive(0);
      setChose(false);
    }
  }

  // Before the layer of the menu notes what had the focus: it gives the focus back there.
  useLayoutEffect(() => {
    if (open) {
      handFocusTo(anchor);
    }
  }, [open, anchor]);
  // A chosen row took the menu down, and the row had the focus. Before the layer its action opens
  // notes what has the focus, the control has it again.
  const gone = chose && !open;
  useLayoutEffect(() => {
    if (gone) {
      handFocusTo(anchor);
    }
  }, [gone, anchor]);

  if (__DEV__) {
    if (items.length > MAX_ITEMS) {
      throw new Error('A menu holds at most seven actions.');
    }
    if (items.some((item, at) => item.destructive === true && at !== items.length - 1)) {
      throw new Error('A destructive action comes last in a menu.');
    }
  }

  const compact = useKeptForm(open);
  const panel = form === 'panel' && !compact;
  const enabled = items.flatMap((item, index) => (item.disabled ? [] : [index]));
  const hasIcons = items.some((item) => item.icon !== undefined);
  const position = Math.max(0, enabled.indexOf(active));
  const onKeyDown = (event: KeyGroupKey): void => {
    const index = menuRowAfterKey(event.key, position, enabled.length);
    const next = index === null ? undefined : enabled[index];
    if (next === undefined) {
      return;
    }
    event.preventDefault();
    setActive(next);
    rows.current[next]?.focus();
  };
  const dismiss = (): void => {
    // A share attempt can keep the menu open. A later dismissal still gets its exit motion.
    setChose(false);
    onClose();
  };

  const list = (
    <KeyGroup role="menu" accessibilityLabel={label} onKeyDown={onKeyDown}>
      {items.map((item, at) => {
        const tone = item.destructive === true ? 'danger' : 'primary';
        return (
          <Pressable
            key={item.id}
            ref={(row) => {
              rows.current[at] = row;
            }}
            role="menuitem"
            label={item.value === undefined ? item.label : `${item.label}, ${item.value}`}
            disabled={item.disabled ?? false}
            hover="fill"
            feedback="fill"
            radius={radius.tile}
            focusable={at === enabled[position]}
            onFocusChange={(focused) => {
              if (focused) setActive(at);
            }}
            testID={`${testID}-${item.id}`}
            onPress={() => {
              setChose(true);
              onClose();
              item.onSelect();
            }}
          >
            <View
              style={[
                panel ? ROW_PANEL : compact ? ROW : ROW_LIST,
                { minHeight: compact ? size.listRowMin : size.listRowCompact },
              ]}
            >
              {item.icon !== undefined ? (
                <Icon name={item.icon} size="medium" tone={tone} />
              ) : hasIcons ? (
                <View style={NO_ICON} />
              ) : null}
              <View style={item.value === undefined ? WORDS : WORDS_BESIDE}>
                <Text role={panel ? 'label' : 'body'} tone={tone}>
                  {item.label}
                </Text>
              </View>
              {item.value === undefined ? null : (
                <View style={VALUE}>
                  <Text role={panel ? 'caption' : 'body'} tone="secondary">
                    {item.value}
                  </Text>
                </View>
              )}
            </View>
          </Pressable>
        );
      })}
    </KeyGroup>
  );

  if (gone) {
    return null;
  }
  return compact ? (
    <Sheet open={open} onClose={dismiss} testID={testID}>
      {list}
    </Sheet>
  ) : (
    <Popover
      open={open}
      onClose={dismiss}
      anchor={anchor}
      placement={placement}
      {...(width === undefined ? {} : { width })}
      padded="rows"
      label={label}
      testID={testID}
    >
      {list}
    </Popover>
  );
}

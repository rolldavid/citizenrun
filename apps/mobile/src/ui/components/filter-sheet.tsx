import type { JSX, ReactElement, ReactNode, RefObject } from 'react';
import { ScrollView, View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useWindowBottomInset } from '@/ui/shells/bottom-inset';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { rule, size, space } from '@/ui/tokens';

import { Button, QUIET_EDGE } from './button';
import { Popover } from './popover';
import { SectionHeader } from './section-header';
import { ROW_ROOM } from './row-room';
import { Sheet } from './sheet';
import { StickyFooter } from './sticky-footer';
import { useKeptForm } from './use-kept-form';

export type FilterSheetProps = {
  open: boolean;
  onClose: () => void;
  /** The button that opens it: on a wider screen the popover stands under it. */
  anchor: RefObject<HostInstance | null>;
  title: string;
  /**
   * Each section's controls, under its label. The caller holds every value and applies it. A null
   * label is of a section whose control says its own name.
   */
  sections: readonly { id: string; label: string | null; content: ReactElement }[];
  /** The foot's primary button: "Show 38 offices", or "Show offices" uncounted. */
  applyLabel: string;
  onApply: () => void;
  clearLabel: string;
  onClear: () => void;
  testID: string;
};

const DETENTS = ['content'] as const;

// A section starts a step below the one before it.
const SECTION_AFTER: ViewStyle = { marginTop: space.x6 };
const SECTION_AFTER_CLOSE: ViewStyle = { marginTop: space.x4 };
const SHEET_AREA: ViewStyle = { marginHorizontal: ROW_ROOM.area.marginHorizontal };
// The first section stands a step below the sheet's title.
const SHEET_BODY: ViewStyle = { ...ROW_ROOM.content, paddingTop: space.x2 };
// The popover keeps a small margin round what it holds; the sections take the rest of theirs.
// The area that scrolls runs to the popover's edges, so it does not cut the fill of a row or its ring.
const POPOVER_AREA: ViewStyle = { marginHorizontal: -space.x2 };
const POPOVER_BODY: ViewStyle = { paddingVertical: space.x2, paddingHorizontal: space.x4 };
// The foot runs to the popover's edges and stays while the sections scroll over it.
const POPOVER_FOOT: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: space.x3,
  marginHorizontal: -space.x2,
  paddingTop: space.x3,
  paddingBottom: space.x1,
  paddingHorizontal: space.x4,
  borderTopWidth: rule.hairline,
};
const APPLY: ViewStyle = { flexShrink: 1 };
// The least height the sections scroll in, on a window with no room for more.
const LEAST_BODY = size.target * 3;
/** What the window keeps of its height: the control row over the popover, and its own foot. */
const ROUND_BODY = size.input + space.x3 + space.x2 + size.buttonLarge + space.x3 + space.x6;

/** The sections, each under its heading, in the order given. */
function Sections({
  sections,
  close = false,
}: {
  sections: FilterSheetProps['sections'];
  close?: boolean;
}): JSX.Element {
  return (
    <>
      {sections.map((section, index) => (
        <View
          key={section.id}
          style={index === 0 ? null : close ? SECTION_AFTER_CLOSE : SECTION_AFTER}
        >
          {section.label === null ? null : <SectionHeader label={section.label} level={2} />}
          {section.content}
        </View>
      ))}
    </>
  );
}

/**
 * The sheet's foot, drawn to the edges of the frame it stands in: C-StickyFooter keeps the gutter
 * and the bottom inset itself, so the frame's own room round it is taken back.
 */
function SheetFoot({ children }: { children: ReactNode }): JSX.Element {
  const layout = useBreakpoint();
  const insets = useSafeAreaInsets();
  const windowBottom = useWindowBottomInset();
  return (
    <View
      style={{
        marginLeft: -(layout.gutter + insets.left),
        marginRight: -(layout.gutter + insets.right),
        marginBottom: -(space.x6 + windowBottom),
      }}
    >
      {children}
    </View>
  );
}

/**
 * C-FilterSheet: Explore's filters. A sheet from the bottom on a phone and a popover under its
 * button on a wider screen, each with Clear and the apply button in a foot that stays while the
 * sections scroll. It holds no filter: the sections' controls, what they apply and when, and the
 * apply button's words are the caller's.
 */
export function FilterSheet({
  open,
  onClose,
  anchor,
  title,
  sections,
  applyLabel,
  onApply,
  clearLabel,
  onClear,
  testID,
}: FilterSheetProps): JSX.Element {
  const theme = useTheme();
  const { freeHeight, gutter } = useBreakpoint();
  const inSheet = useKeptForm(open);

  if (!inSheet) {
    return (
      <Popover
        open={open}
        onClose={onClose}
        anchor={anchor}
        placement="below-end"
        width={size.filterPanel}
        padded="rows"
        label={title}
        testID={testID}
      >
        <ScrollView
          style={[
            POPOVER_AREA,
            { maxHeight: Math.max(LEAST_BODY, freeHeight - ROUND_BODY - gutter) },
          ]}
          contentContainerStyle={POPOVER_BODY}
          showsVerticalScrollIndicator={false}
        >
          <Sections sections={sections} close={true} />
        </ScrollView>
        <View style={[POPOVER_FOOT, { borderTopColor: theme.color.ruleSoft }]}>
          <View style={QUIET_EDGE}>
            <Button
              variant="quiet"
              size="lg"
              label={clearLabel}
              onPress={onClear}
              testID={`${testID}-clear`}
            />
          </View>
          <View style={APPLY}>
            <Button
              variant="primary"
              size="lg"
              label={applyLabel}
              onPress={onApply}
              testID={`${testID}-apply`}
            />
          </View>
        </View>
      </Popover>
    );
  }
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title}
      detents={DETENTS}
      testID={testID}
      footer={
        <SheetFoot>
          <StickyFooter
            ground="surface"
            primary={{ label: applyLabel, onPress: onApply, testID: `${testID}-apply` }}
            secondary={{
              label: clearLabel,
              onPress: onClear,
              variant: 'quiet',
              testID: `${testID}-clear`,
            }}
          />
        </SheetFoot>
      }
    >
      <ScrollView
        style={SHEET_AREA}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={SHEET_BODY}
      >
        <Sections sections={sections} />
      </ScrollView>
    </Sheet>
  );
}

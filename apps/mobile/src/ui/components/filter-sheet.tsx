import { useRef } from 'react';
import type { JSX, ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { elevationStyle } from '@/ui/elevation';
import { useFocusOnMount } from '@/ui/focus';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import { IconButton } from './icon-button';
import { SectionHeader } from './section-header';
import { Sheet } from './sheet';
import { StickyFooter } from './sticky-footer';
import { Text } from './text';

export type FilterSheetProps = {
  /** Use a dialog when the desktop has no room for a panel beside the results. */
  dialog?: boolean;
  open: boolean;
  onClose: () => void;
  title: string;
  /** Each section's controls, under its label. The caller holds every value and applies it. */
  sections: readonly { id: string; label: string; content: ReactElement }[];
  /** The footer's primary button on a phone: "Show 38 offices", or "Show offices" uncounted. */
  applyLabel: string;
  onApply: () => void;
  clearLabel: string;
  onClear: () => void;
  testID: string;
};

const DETENTS = ['full'] as const;

// A section starts a step below the one before it.
const SECTION_AFTER: ViewStyle = { marginTop: space.x6 };
// The panel is as high as its sections and gives way to the place it stands in: its body scrolls.
const PANEL: ViewStyle = {
  width: size.filterPanel,
  maxHeight: '100%',
  flexShrink: 1,
  borderRadius: radius.card,
  overflow: 'hidden',
};
const HEADER: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x2,
  paddingTop: space.x3,
  paddingBottom: space.x2,
};
const TITLE: ViewStyle = { flex: 1, minWidth: 0 };
const PANEL_BODY: ViewStyle = { flexShrink: 1 };
// The panel's foot stands a step below its last section.
const PANEL_FOOT: ViewStyle = { marginTop: space.x4 };
// In the dialog form the foot reaches the frame's sides and its foot, under its rounded corners.
const DIALOG_FOOT: ViewStyle = {
  marginHorizontal: -space.x6,
  marginBottom: -space.x6,
  borderBottomLeftRadius: radius.card,
  borderBottomRightRadius: radius.card,
  overflow: 'hidden',
};

/** The sections, each under its heading, in the order given. */
function Sections({ sections }: { sections: FilterSheetProps['sections'] }): JSX.Element {
  return (
    <>
      {sections.map((section, index) => (
        <View key={section.id} style={index === 0 ? null : SECTION_AFTER}>
          <SectionHeader label={section.label} level={2} />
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
  if (layout.breakpoint !== 'compact') {
    return <View style={DIALOG_FOOT}>{children}</View>;
  }
  return (
    <View
      style={{
        marginLeft: -(layout.gutter + insets.left),
        marginRight: -(layout.gutter + insets.right),
        marginBottom: -(space.x6 + insets.bottom),
      }}
    >
      {children}
    </View>
  );
}

/**
 * The expanded form: a card panel at the left of the results, which applies each change at once,
 * so its foot holds Clear alone. Its heading takes focus when it opens.
 */
function Panel({
  onClose,
  title,
  sections,
  clearLabel,
  onClear,
  testID,
}: Omit<FilterSheetProps, 'open' | 'applyLabel' | 'onApply'>): JSX.Element {
  const theme = useTheme();
  const { gutter } = useBreakpoint();
  const { t } = useTranslation('common');
  // A level 2 heading takes no focus of its own on the web, so the place it stands in takes it.
  const titleRef = useRef<ViewInstance>(null);
  useFocusOnMount(titleRef);
  return (
    <View
      testID={testID}
      style={[PANEL, { backgroundColor: theme.color.surface }, elevationStyle(theme.name, 'card')]}
    >
      <View style={[HEADER, { paddingLeft: gutter, paddingRight: gutter - space.x2 }]}>
        <View ref={titleRef} tabIndex={-1} style={TITLE}>
          <Text role="heading" heading={2}>
            {title}
          </Text>
        </View>
        <IconButton
          icon="close"
          variant="plain"
          label={t('ui.close')}
          onPress={onClose}
          testID={`${testID}-close`}
        />
      </View>
      <ScrollView
        style={PANEL_BODY}
        contentContainerStyle={{ paddingHorizontal: gutter, paddingTop: space.x2 }}
        showsVerticalScrollIndicator={false}
      >
        <Sections sections={sections} />
      </ScrollView>
      <View style={PANEL_FOOT}>
        <StickyFooter
          secondary={{
            label: clearLabel,
            onPress: onClear,
            variant: 'quiet',
            testID: `${testID}-clear`,
          }}
        />
      </View>
    </View>
  );
}

/**
 * C-FilterSheet: Explore's filters and sorts. A full sheet on a phone and a dialog at medium, each
 * with Clear and the apply button in its foot; a card panel at the left of the results on a
 * desktop, where each change applies at once and the foot holds Clear alone. It holds no filter: the
 * sections' controls, what they apply and when, and the apply button's words are the caller's.
 */
export function FilterSheet({
  dialog = false,
  open,
  onClose,
  title,
  sections,
  applyLabel,
  onApply,
  clearLabel,
  onClear,
  testID,
}: FilterSheetProps): JSX.Element | null {
  const { breakpoint } = useBreakpoint();

  if (breakpoint === 'expanded' && !dialog) {
    return open ? (
      <Panel
        onClose={onClose}
        title={title}
        sections={sections}
        clearLabel={clearLabel}
        onClear={onClear}
        testID={testID}
      />
    ) : null;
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
      <ScrollView showsVerticalScrollIndicator={false}>
        <Sections sections={sections} />
      </ScrollView>
    </Sheet>
  );
}

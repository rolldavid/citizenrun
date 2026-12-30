import { useRef } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';
import { useTranslation } from 'react-i18next';

import { SafetyOverlays, ShareMenu } from '@/features/safety';
import { safetyFixtures } from '@/features/safety/fixtures';
import type { BlockFlow, ReportFlow, ShareMenuViewModel } from '@/lib/view-models/common.types';
// Each module itself, not the design system's index: a module that two lazy routes share moves into
// the chunk every page loads, and the index carries every component (D-164).
import { Button } from '@/ui/components/button';
import { Screen } from '@/ui/components/screen';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

/** The three overlays of the safety feature, as one screen's view-model would hand them over. */
export type SafetyPreviewViewModel = {
  report: ReportFlow;
  block: BlockFlow;
  shareMenu: ShareMenuViewModel;
};

const CLOSED = {
  report: safetyFixtures.reportClosed,
  block: safetyFixtures.blockClosed,
  shareMenu: safetyFixtures.shareClosed,
} satisfies SafetyPreviewViewModel;

/** One overlay open in each, and the other two closed. */
export const safetyPreviewFixtures = {
  reportChoosing: { ...CLOSED, report: safetyFixtures.reportChoosingMessage },
  reportSent: { ...CLOSED, report: safetyFixtures.reportSent },
  reportError: { ...CLOSED, report: safetyFixtures.reportError },
  blockOpen: { ...CLOSED, block: safetyFixtures.blockOpen },
  shareWeb: { ...CLOSED, shareMenu: safetyFixtures.shareOpenWeb },
  sharePhone: { ...CLOSED, shareMenu: safetyFixtures.shareOpenPhone },
} satisfies Record<string, SafetyPreviewViewModel>;

const CONTENT: ViewStyle = { gap: space.x4, paddingVertical: space.x6 };
// The control the share menu stands by on a wider screen: at the end of its row, as `more` is.
const ANCHOR: ViewStyle = { alignSelf: 'flex-end' };

/**
 * The report sheet, the dialog that confirms a block and the share menu, each drawn from a fixture
 * over a plain page. No product screen: it is how the three get their pictures.
 */
export function SafetyPreviewScreenView({ vm }: { vm: SafetyPreviewViewModel }): JSX.Element {
  const { t } = useTranslation('safety');
  const anchor = useRef<HostInstance>(null);
  return (
    <Screen
      appBar={{ variant: 'screen', title: t('preview.title'), onBack: null }}
      testID="dev.safety-preview"
    >
      <View style={CONTENT}>
        <Text role="body" tone="secondary">
          {t('preview.intro')}
        </Text>
        <View ref={anchor} collapsable={false} style={ANCHOR}>
          <Button
            variant="secondary"
            label={t('preview.shareAnchor')}
            testID="dev.safety-share-anchor"
          />
        </View>
      </View>
      <SafetyOverlays report={vm.report} block={vm.block} />
      <ShareMenu vm={vm.shareMenu} anchor={anchor} />
    </Screen>
  );
}

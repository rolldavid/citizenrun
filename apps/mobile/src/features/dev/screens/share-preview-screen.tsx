import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { ShareButton, ShareRow } from '@/features/share';
import { ShareSheet } from '@/features/share/fixtures';
import type { ShareSheetViewModel } from '@/features/share/fixtures';
import { Pressable } from '@/ui/components/pressable';
import { Screen } from '@/ui/components/screen';
import { Text } from '@/ui/components/text';
import { useTheme } from '@/ui/theme';
import { radius, space } from '@/ui/tokens';

const CONTENT: ViewStyle = { gap: space.x4, paddingVertical: space.x6 };
const ROW: ViewStyle = { padding: space.x4, borderRadius: radius.card, gap: space.x1 };

/**
 * The share window over a plain page, drawn from a fixture, and the controls that open the real one,
 * which the root layout holds. No product screen: it is how the window gets its pictures.
 */
export function SharePreviewScreenView({ vm }: { vm: ShareSheetViewModel }): JSX.Element {
  const theme = useTheme();
  const { t } = useTranslation('share');
  const shared = vm.card.status === 'ready' ? vm.card.shared : null;
  const name = shared?.subject?.name ?? null;
  return (
    <Screen
      appBar={{ variant: 'screen', title: t('sheet.label'), onBack: null }}
      testID="dev.share-preview"
    >
      {vm.open || shared === null || name === null ? null : (
        <View style={CONTENT}>
          <ShareButton
            target={{ type: shared.type, key: shared.key, known: shared }}
            testID="dev.share-button"
          />
          <ShareRow
            target={{ type: shared.type, key: shared.key, known: shared }}
            name={name}
            testID="dev.share-row"
          >
            {({ onLongPress, onFocusChange }) => (
              <Pressable
                role="link"
                label={name}
                hover="fill"
                feedback="fill"
                radius={radius.card}
                onLongPress={onLongPress}
                onFocusChange={onFocusChange}
                testID="dev.share-row-link"
              >
                <View style={[ROW, { backgroundColor: theme.color.surface }]}>
                  <Text role="bodyStrong">{name}</Text>
                </View>
              </Pressable>
            )}
          </ShareRow>
        </View>
      )}
      {vm.open ? <ShareSheet vm={vm} /> : null}
    </Screen>
  );
}

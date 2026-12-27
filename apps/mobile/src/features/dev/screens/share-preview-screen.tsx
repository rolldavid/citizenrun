import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { ShareButton, ShareRow } from '@/features/share';
import { sharedOffice, sharedPerson, ShareSheet } from '@/features/share/fixtures';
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
  return (
    <Screen
      appBar={{ variant: 'screen', title: sharedPerson.subject.name, onBack: null }}
      testID="dev.share-preview"
    >
      <View style={CONTENT}>
        <ShareButton
          target={{ type: 'office', key: sharedOffice.key, known: sharedOffice }}
          testID="dev.share-button"
        />
        <ShareRow
          target={{ type: 'person', key: sharedPerson.key, known: sharedPerson }}
          name={sharedPerson.subject.name}
          testID="dev.share-row"
        >
          {({ onLongPress }) => (
            <Pressable
              role="link"
              label={sharedPerson.subject.name}
              hover="fill"
              feedback="fill"
              radius={radius.card}
              onLongPress={onLongPress}
              testID="dev.share-row-link"
            >
              <View style={[ROW, { backgroundColor: theme.color.surface }]}>
                <Text role="bodyStrong">{sharedPerson.subject.name}</Text>
                <Text role="caption" tone="secondary">
                  {sharedPerson.details.person.office?.title}
                </Text>
              </View>
            </Pressable>
          )}
        </ShareRow>
      </View>
      {vm.open ? <ShareSheet vm={vm} /> : null}
    </Screen>
  );
}

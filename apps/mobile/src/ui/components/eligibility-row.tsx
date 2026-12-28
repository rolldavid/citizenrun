import { typeRoles } from '@citizenrun/shared';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import { WordSpace } from './fact-row';
import { Icon } from './icon';
import { Pressable } from './pressable';
import { Rule } from './rule';
import { Tag } from './tag';
import { Text } from './text';

export type EligibilityRowProps = {
  requirement: string;
  /** What the person said of it: they meet it, they need to check it, or nobody knows the rule. */
  status: 'meets' | 'check' | 'unknown';
  statusLabel: string;
  /** Opens the requirement's source: the cited rule and its quote. */
  onPress: () => void;
  /** The last row of its card: no line is drawn under it. Default false. */
  last?: boolean;
  testID: string;
};

// The room the row's fill and its focus ring keep at each side of the mark and the chevron. The
// row reaches that far out of its column, so the mark stays on the column's edge.
const SIDE = space.x2;
const REACH: ViewStyle = { marginHorizontal: -SIDE };
const ROW: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  minHeight: size.listRowMin,
  paddingVertical: space.x2,
  paddingHorizontal: SIDE,
};
// The mark's column is kept where there is no mark, so every requirement starts on one edge.
const MARK: ViewStyle = {
  width: size.icon.medium,
  marginRight: space.x3,
  alignSelf: 'flex-start',
};
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };
const UNDER: ViewStyle = { marginTop: space.x1 };
const CHEVRON: ViewStyle = { marginLeft: space.x3 };

/**
 * C-EligibilityRow: one requirement of the eligibility check, with what the person said of it. A
 * check for one they meet, the warning triangle in the text color for one to check, the unknown
 * tag where nobody knows the rule. The row opens the requirement's source. It never gives a
 * verdict, and "check this" is never drawn in the danger color.
 */
export function EligibilityRow({
  requirement,
  status,
  statusLabel,
  onPress,
  last = false,
  testID,
}: EligibilityRowProps): JSX.Element {
  const theme = useTheme();
  const { fontScale } = useBreakpoint();
  const { t } = useTranslation('common');
  // The mark's centre sits beside the requirement's first line, whatever the text size.
  const firstLine = typeRoles.body.lineHeight * theme.textScale * fontScale;
  const lead = Math.max(0, (firstLine - size.icon.medium) / 2);
  const name =
    status === 'unknown'
      ? t('ui.eligibility.rowUnknown', { requirement, status: statusLabel })
      : t('ui.eligibility.row', { requirement, status: statusLabel });

  return (
    <View>
      <View style={REACH}>
        <Pressable
          role="button"
          onPress={onPress}
          label={name}
          hover="fill"
          feedback="moveAndFill"
          radius={radius.control}
          testID={testID}
        >
          <View style={ROW}>
            <View style={[MARK, { paddingTop: lead }]}>
              {status === 'meets' ? (
                <Icon name="check" size="medium" tone="brand" />
              ) : status === 'check' ? (
                <Icon name="warning" size="medium" tone="primary" />
              ) : null}
            </View>
            <View style={WORDS}>
              <Text role="body">
                {requirement}
                {/* The requirement and what is under it are two parts of the row's text, as its
                    name says them: the space ends the requirement's own line and draws nothing. */}{' '}
              </Text>
              {status === 'unknown' ? (
                <View style={UNDER}>
                  <Tag variant="unknown" />
                  {/* The tag's words and the line under it are two parts of the row's text. */}
                  <WordSpace />
                </View>
              ) : null}
              <View style={UNDER}>
                <Text role="caption" tone="secondary">
                  {statusLabel}
                </Text>
              </View>
            </View>
            <View style={CHEVRON}>
              <Icon name="chevronRight" size="small" tone="secondary" />
            </View>
          </View>
        </Pressable>
      </View>
      {last ? null : <Rule variant="soft" />}
    </View>
  );
}

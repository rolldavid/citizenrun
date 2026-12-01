import { formatNumber } from '@citizenrun/shared';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { DisplayValue } from '@/ui/display-value';
import { space } from '@/ui/tokens';

import { BigNumber } from './big-number';
import { Button } from './button';
import { Progress } from './progress';
import { Tag } from './tag';
import { Text } from './text';

export type PetitionTrackerProps = {
  collected: number;
  /** The signatures needed, formatted. A null text: not known yet; `about`: an estimate. */
  needed: DisplayValue;
  /** The number behind `needed`: the bar's whole and the plural of its line. Null exactly when `needed.text` is null. */
  neededCount: number | null;
  /** The whole sentence a screen reader hears: "61 of 85 signatures collected. Due Fri, Nov 27." */
  label: string;
  /** The date the signatures are due, already translated. */
  dueLine: string | null;
  onEdit: () => void;
  editLabel: string;
  testID: string;
};

const UNDER_FIGURE: ViewStyle = { marginTop: space.x3 };
const TAG: ViewStyle = { marginTop: space.x2 };
const DUE: ViewStyle = { marginTop: space.x3 };
const EDIT: ViewStyle = { marginTop: space.x3, alignItems: 'flex-start' };

/**
 * C-PetitionTracker: signatures collected against signatures needed. One large figure over its
 * line, a plain bar under it, the date they are due and a small button that opens the count's
 * editor. More signatures than needed fill the bar and the figure stays the true count. A need
 * nobody knows is the figure alone with the unknown tag and no bar. Never a percentage, and the
 * count is its new value in one frame: it never counts up.
 */
export function PetitionTracker({
  collected,
  needed,
  neededCount,
  label,
  dueLine,
  onEdit,
  editLabel,
  testID,
}: PetitionTrackerProps): JSX.Element {
  const { t, i18n } = useTranslation('common');
  // The need is known when both its words and its number are.
  const whole = needed.text === null ? null : neededCount;
  const line =
    needed.text === null || whole === null
      ? t('ui.petition.signatures', { count: collected })
      : needed.about
        ? t('ui.petition.ofNeededAbout', { count: whole, needed: needed.text })
        : t('ui.petition.ofNeeded', { count: whole, needed: needed.text });

  return (
    <View testID={testID}>
      {/* `accessible` makes the figure, its line and the bar one element for the phone's screen reader. */}
      <View accessible={true} role="img" aria-label={label}>
        <View
          aria-hidden={true}
          accessibilityElementsHidden={true}
          importantForAccessibility="no-hide-descendants"
        >
          <BigNumber
            size="display"
            value={{ text: formatNumber(collected, i18n.language), about: false }}
            label={line}
            accessibilityLabel={label}
          />
          {whole === null ? (
            <View style={TAG}>
              <Tag variant="unknown" />
            </View>
          ) : (
            <View style={UNDER_FIGURE}>
              <Progress
                kind="amount"
                value={Math.min(collected, whole)}
                max={whole}
                label={label}
              />
            </View>
          )}
        </View>
      </View>
      {dueLine === null ? null : (
        <View style={DUE}>
          <Text role="caption" tone="primary">
            {dueLine}
          </Text>
        </View>
      )}
      <View style={EDIT}>
        <Button
          variant="secondary"
          size="sm"
          label={editLabel}
          onPress={onEdit}
          testID={`${testID}-edit`}
        />
      </View>
    </View>
  );
}

import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { IconButton } from '@/ui/components/icon-button';
import { Text } from '@/ui/components/text';
import type { IconName } from '@/ui/icons';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';

import type { StepName } from './use-box-steps';

type Half = { step: StepName; icon: IconName; label: string; id: string };

const STEPPER: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  borderRadius: radius.control,
  borderWidth: rule.hairline,
  paddingLeft: space.x3,
  paddingRight: space.x1,
};
const NAME: ViewStyle = { flex: 1, minWidth: 0 };
const GRID: ViewStyle = { flexDirection: 'row', flexWrap: 'wrap', gap: space.x2 };
const HEAD: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x2 };
const BUTTONS: ViewStyle = { flexDirection: 'row', gap: space.x2 };

/**
 * C-PositionPanel: every gesture on a text box as a button. In the pane it opens under its own
 * button; in the dock it takes the dock's place, so the slide stays in view.
 */
export function PositionPanel({
  onStep,
  width,
  columns,
  place,
  onClose,
  t,
  testID,
}: {
  onStep: (step: StepName) => void;
  /** The room there is, and how many steppers stand side by side in it. */
  width: number;
  columns: number;
  place: 'pane' | 'dock';
  /** The dock's "Done"; null in the pane, where its button closes it. */
  onClose: (() => void) | null;
  t: TFunction;
  testID: string;
}): JSX.Element {
  const theme = useTheme();
  const dock = place === 'dock';
  const steppers: readonly { name: string; less: Half; more: Half }[] = [
    {
      name: t('post:studio.stepper.across'),
      less: {
        step: 'moveLeft',
        icon: 'back',
        label: t('post:studio.step.moveLeft'),
        id: 'x-minus',
      },
      more: {
        step: 'moveRight',
        icon: 'chevronRight',
        label: t('post:studio.step.moveRight'),
        id: 'x-plus',
      },
    },
    {
      name: t('post:studio.stepper.down'),
      less: {
        step: 'moveUp',
        icon: 'chevronUp',
        label: t('post:studio.step.moveUp'),
        id: 'y-minus',
      },
      more: {
        step: 'moveDown',
        icon: 'chevronDown',
        label: t('post:studio.step.moveDown'),
        id: 'y-plus',
      },
    },
    {
      name: t('post:studio.stepper.size'),
      less: {
        step: 'smaller',
        icon: 'minus',
        label: t('post:studio.step.smaller'),
        id: 'size-minus',
      },
      more: { step: 'larger', icon: 'plus', label: t('post:studio.step.larger'), id: 'size-plus' },
    },
    {
      name: t('post:studio.stepper.turn'),
      less: {
        step: 'turnLeft',
        icon: 'turnLeft',
        label: t('post:studio.step.turnLeft'),
        id: 'turn-minus',
      },
      more: {
        step: 'turnRight',
        icon: 'turnRight',
        label: t('post:studio.step.turnRight'),
        id: 'turn-plus',
      },
    },
    {
      name: t('post:studio.stepper.width'),
      less: {
        step: 'narrower',
        icon: 'minus',
        label: t('post:studio.step.narrower'),
        id: 'width-minus',
      },
      more: { step: 'wider', icon: 'plus', label: t('post:studio.step.wider'), id: 'width-plus' },
    },
  ];
  const cell: ViewStyle = {
    width: Math.floor((width - (columns - 1) * space.x2) / columns),
    minHeight: dock ? size.buttonSmall + space.x1 : size.target,
    backgroundColor: dock ? theme.color.surface : theme.color.bg,
    borderColor: theme.color.ruleSoft,
  };
  const half = ({ step, icon, label, id }: Half): JSX.Element => (
    <IconButton
      icon={icon}
      size="sm"
      label={label}
      onPress={() => {
        onStep(step);
      }}
      testID={`${testID}-${id}`}
    />
  );
  const buttons = (
    <View style={BUTTONS}>
      <Button
        variant="secondary"
        size="sm"
        label={t('post:studio.centre')}
        onPress={() => {
          onStep('centre');
        }}
        testID={`${testID}-centre`}
      />
      <Button
        variant="secondary"
        size="sm"
        label={t('post:studio.straighten')}
        onPress={() => {
          onStep('straighten');
        }}
        testID={`${testID}-straighten`}
      />
    </View>
  );
  return (
    <View
      style={{ gap: space.x2 }}
      role="group"
      aria-label={t('post:studio.position')}
      testID={testID}
    >
      {dock ? (
        <View style={HEAD}>
          <View style={NAME}>
            <Text role="label">{t('post:studio.position')}</Text>
          </View>
          {buttons}
          {onClose === null ? null : (
            <Button
              variant="quiet"
              size="sm"
              label={t('post:studio.done')}
              onPress={onClose}
              testID={`${testID}-done`}
            />
          )}
        </View>
      ) : null}
      <View style={GRID}>
        {steppers.map(({ name, less, more }) => (
          <View key={less.id} style={[STEPPER, cell]} role="group" aria-label={name}>
            <View style={NAME}>
              <Text role="label" numberOfLines={1}>
                {name}
              </Text>
            </View>
            {half(less)}
            {half(more)}
          </View>
        ))}
      </View>
      {dock ? null : buttons}
    </View>
  );
}

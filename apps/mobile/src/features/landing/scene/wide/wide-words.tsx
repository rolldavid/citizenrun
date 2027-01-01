import { typeRoles } from '@citizenrun/shared';
import { landingWide } from '@citizenrun/shared/landing';
import { keepEnd } from '@citizenrun/shared/pages/keep-end';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Icon } from '@/ui/components/icon';
import { Text } from '@/ui/components/text';
import { TextGrow } from '@/ui/components/text-grow';
import { space } from '@/ui/tokens';

import { STEP_ICONS, useStepWords } from '../../components/landing-step';
import { sizeOn } from '../../components/stage';
import type { Stage } from '../../components/stage';
import type { LandingOpen, LandingStepId } from '../../view-models/landing.types';

import type { WidePlace } from './plan';
import { WidePart } from './wide-scene';
import type { WideFrameValue } from './wide-scene';

const COVER: ViewStyle = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  overflow: 'hidden',
  pointerEvents: 'none',
};
const LABEL: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x2 };
const PLACE: Readonly<Record<LandingStepId, WidePlace>> = {
  explore: 1,
  offices: 2,
  campaigns: 3,
  chats: 4,
  activity: 5,
};

function StepWords({
  id,
  open,
  stage,
  frame,
}: {
  id: LandingStepId;
  open: LandingOpen;
  stage: Stage;
  frame: WideFrameValue;
}): JSX.Element {
  const words = useStepWords(id, open);
  const { scale, left, top } = stage;
  const { step } = landingWide;
  const { x, y, room, title, ...rest } = landingWide.steps[id];
  const isCentered = 'isCentered' in rest;
  const lineRoom = 'lineRoom' in rest ? rest.lineRoom : room;
  const align = isCentered ? 'center' : 'start';
  const row = (number: number, children: ReactNode, style: ViewStyle): JSX.Element => (
    <WidePart inPlace frame={frame} id={`words${String(PLACE[id])}${String(number)}`} style={style}>
      {children}
    </WidePart>
  );
  return (
    <View
      style={{
        position: 'absolute',
        left: left + x * scale,
        top: top + y * scale,
        width: room * scale,
        alignItems: isCentered ? 'center' : 'flex-start',
      }}
    >
      {row(
        0,
        <>
          <Icon name={STEP_ICONS[id]} size="medium" tone="brand" />
          <TextGrow by={sizeOn(stage, step.label) / typeRoles.eyebrow.size}>
            <Text role="eyebrow" tone="brand">
              {words.label}
            </Text>
          </TextGrow>
        </>,
        { ...LABEL, marginBottom: step.labelGap * scale },
      )}
      {row(
        1,
        <TextGrow even by={sizeOn(stage, title) / typeRoles.posterWide.size}>
          <Text role="posterWide" align={align}>
            {words.title}
          </Text>
        </TextGrow>,
        {},
      )}
      {row(
        2,
        <TextGrow even by={sizeOn(stage, step.line) / typeRoles.lead.size}>
          <Text role="lead" tone="secondary" align={align}>
            {keepEnd(words.line)}
          </Text>
        </TextGrow>,
        { marginTop: step.lineGap * scale, maxWidth: lineRoom * scale },
      )}
    </View>
  );
}

/** The words of the steps over the wide scene, each line moved by itself. Readers have the page's own. */
export function WideWords({
  steps,
  ...rest
}: {
  steps: readonly LandingStepId[];
  open: LandingOpen;
  stage: Stage;
  frame: WideFrameValue;
}): JSX.Element {
  return (
    <View
      style={COVER}
      aria-hidden={true}
      accessibilityElementsHidden={true}
      importantForAccessibility="no-hide-descendants"
    >
      {steps.map((id) => (
        <StepWords key={id} id={id} {...rest} />
      ))}
    </View>
  );
}

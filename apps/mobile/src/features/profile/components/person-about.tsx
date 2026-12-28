import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { useState } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { FactLine } from '@/lib/view-models/over-time.types';
import { Button } from '@/ui/components/button';
import type { FieldProofProps } from '@/ui/components/field-proof-sheet';
import { QuietRow } from '@/ui/components/quiet-row';
import type { FieldProofBind } from '@/ui/present/present-field-proof';
import { space } from '@/ui/tokens';

import { PERSON_TEST_IDS } from './person-test-ids';
import { presentAbout } from './present-about';
import type { PresentCtx } from './present-person';

/** The lines in the open; the rest is one press away. */
const FIRST_LINES = 3;

const BLOCK: ViewStyle = { paddingTop: space.x2 };
// The words of the quiet button stand in from its edge: it starts them on the lines' own.
const MORE: ViewStyle = { alignItems: 'flex-start', marginLeft: -space.x2 };

/**
 * What is known of the person beside the office (D-1166): their job, where they studied, how they
 * served, what an official evaluation says of them. Quiet lines under the portrait, each one press
 * from its source and its words. A page that knows nothing of it draws nothing.
 */
export function PersonAbout({
  facts,
  bind,
  onOpenProof,
  t,
  ctx,
}: {
  facts: readonly FactLine[];
  bind: FieldProofBind;
  onOpenProof: (proof: FieldProofProps) => void;
  t: TFunction;
  ctx: PresentCtx;
}): JSX.Element | null {
  const [open, setOpen] = useState(false);
  const lines = presentAbout(facts, t, ctx, bind);
  if (lines.length === 0) {
    return null;
  }
  const hidden = lines.length - FIRST_LINES;
  return (
    <View style={BLOCK} testID={PERSON_TEST_IDS.about}>
      {(open ? lines : lines.slice(0, FIRST_LINES)).map(({ kind, label, text, proof, testID }) => (
        <QuietRow
          key={kind}
          label={label}
          text={text}
          name={t('common:ui.factRow.label', { label, value: text })}
          onPress={() => {
            onOpenProof(proof);
          }}
          testID={testID}
        />
      ))}
      {hidden <= 0 ? null : (
        <View style={MORE}>
          <Button
            variant="quiet"
            size="sm"
            label={
              open ? t('profile:about.showFewer') : t('profile:about.showMore', { count: hidden })
            }
            onPress={() => {
              setOpen(!open);
            }}
            testID={PERSON_TEST_IDS.aboutMore}
          />
        </View>
      )}
    </View>
  );
}

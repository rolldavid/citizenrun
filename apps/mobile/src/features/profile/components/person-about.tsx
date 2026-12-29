import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { useState } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { FactLine, RoleLine } from '@/lib/view-models/over-time.types';
import { Button } from '@/ui/components/button';
import { QuietRow } from '@/ui/components/quiet-row';
import { space } from '@/ui/tokens';

import { PERSON_TEST_IDS } from './person-test-ids';
import { presentAbout, presentAboutRoles } from './present-about';

/** The lines in the open; the rest is one press away. */
const FIRST_LINES = 3;

const BLOCK: ViewStyle = { paddingTop: space.x2 };
// The words of the quiet button stand in from its edge: it starts them on the lines' own.
const MORE: ViewStyle = { alignItems: 'flex-start', marginLeft: -space.x2 };

/**
 * What is known of the person beside the office (D-1166): their job, where they studied, how they
 * served, what an official evaluation says of them, and more of their roles than the line under the
 * name has room for. Quiet lines under the portrait. A page that knows nothing of it draws nothing.
 */
export function PersonAbout({
  facts,
  roles,
  locale,
  t,
}: {
  facts: readonly FactLine[];
  /** What the person does inside the body they sit in. */
  roles: readonly RoleLine[];
  locale: string;
  t: TFunction;
}): JSX.Element | null {
  const [open, setOpen] = useState(false);
  const duties = presentAboutRoles(roles, t, locale);
  const lines = [...(duties === null ? [] : [duties]), ...presentAbout(facts, t)];
  if (lines.length === 0) {
    return null;
  }
  const hidden = lines.length - FIRST_LINES;
  return (
    <View style={BLOCK} testID={PERSON_TEST_IDS.about}>
      {(open ? lines : lines.slice(0, FIRST_LINES)).map(({ kind, label, text, testID }) => (
        <QuietRow key={kind} label={label} text={text} testID={testID} />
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

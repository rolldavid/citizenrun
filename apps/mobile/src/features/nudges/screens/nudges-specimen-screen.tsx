import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Screen } from '@/ui/components/screen';

import type { GetAppBarViewModel } from '../view-models/get-app-bar.types';
import type { NudgeViewModel } from '../view-models/nudge.types';
import type { PublicPageChrome } from '../view-models/public-page.types';

import { GetAppBarHostView } from './get-app-bar-host';
import { NudgeSlotView } from './nudge-slot';
import { PublicFooter } from './public-footer';

/** The pieces one capture shows; a null piece is left out, and a null nudge is the empty slot. */
export type NudgesSpecimen = {
  bar: GetAppBarViewModel | null;
  nudge: NudgeViewModel;
  footer: PublicPageChrome | null;
};

const FRAME: ViewStyle = { flex: 1 };

/**
 * The capture frame of the get-the-app pieces, for the development routes only: each piece alone,
 * in the order a page holds them. Those routes draw no live announcement bar, so the bar stands
 * here above the screen's column and across the frame, as the shell holds it above a page: at the
 * column's width a wide window would show the bar's narrow form.
 */
export function NudgesSpecimenScreenView({ vm }: { vm: NudgesSpecimen }): JSX.Element {
  return (
    <View style={FRAME}>
      {vm.bar === null ? null : <GetAppBarHostView vm={vm.bar} />}
      <Screen
        width="feed"
        appBar={null}
        testID="nudges.specimen"
        footer={vm.footer === null ? null : <PublicFooter chrome={vm.footer} />}
      >
        <NudgeSlotView vm={vm.nudge} />
      </Screen>
    </View>
  );
}

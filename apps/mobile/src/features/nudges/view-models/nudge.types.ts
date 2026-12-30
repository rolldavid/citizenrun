import type { NudgeId } from '@citizenrun/shared';

import type { QrPopoverState } from './public-page.types';

/**
 * The nudges that stand in a screen's slot; the public footer and the get-app card are not among
 * them, nor is the one that followed a post, which only installed apps still send events of.
 */
export type InlineNudgeId = Exclude<NudgeId, 'public_page' | 'right_rail' | 'after_post'>;

/** The inline nudge a screen shows now, or null. Its text and button label are already translated. */
export type NudgeViewModel = {
  id: NudgeId;
  text: string; // t(`nudges:${id}.text`)
  buttonLabel: string; // t('nudges:button'), the one shared string
  onPress: () => void;
  onDismiss: () => void;
  qr: QrPopoverState;
} | null;

/** The get-app card of Home's right column (C-GetAppCard). */
export type GetAppCardViewModel = {
  show: boolean; // the bar is not showing
  text: string; // t('nudges:right_rail.text')
  buttonLabel: string; // t('nudges:button')
  onPress: () => void; // openGetApp('right_rail', '/')
  onShown: () => void; // the slot calls it when the card is on screen; records nudge_shown once per visit
  qr: QrPopoverState;
};

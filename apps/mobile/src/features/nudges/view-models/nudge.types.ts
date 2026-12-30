import type { QrPopoverState } from './public-page.types';

/**
 * The nudge that stands in a screen's slot: on the run plan, after somebody said that they run. Only
 * installed apps still send events of the others.
 */
export type InlineNudgeId = 'after_run';

/** The inline nudge a screen shows now, or null. Its text and button label are already translated. */
export type NudgeViewModel = {
  id: InlineNudgeId;
  text: string; // t(`nudges:${id}.text`)
  buttonLabel: string; // t('nudges:button'), the one shared string
  onPress: () => void;
  onDismiss: () => void;
  qr: QrPopoverState;
} | null;

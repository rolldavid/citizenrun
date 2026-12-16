import type { JSX } from 'react';

import { OfficeCard } from './office-card';
import type { OfficeCardProps } from './office-card';

export type DeadlineCardProps = OfficeCardProps;

/**
 * C-DeadlineCard: a filing deadline in the feed. An office card whose canvas is the countdown: the
 * header, the office action row and the office's meta rows are the office card's own, and the
 * closing line under them is the canvas's sentence in native text, so it grows with the text size.
 * The box opens the office page at its filing section, which the caller names. Nothing is drawn on
 * the canvas, and nothing counts down while the card is on screen.
 */
export function DeadlineCard(props: DeadlineCardProps): JSX.Element {
  return <OfficeCard {...props} />;
}

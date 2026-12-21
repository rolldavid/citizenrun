import type { FeedLocationOutcome } from '../data/feed-location-flow';

import { toastForError } from './home.build';
import type { HomeToastBody } from './home.types';

/** The toast a prompt card's device location ends with, or null when it shows none. */
export function toastForLocation(outcome: FeedLocationOutcome): HomeToastBody | null {
  switch (outcome.kind) {
    case 'saved':
      return outcome.precision === 'approx' ? { kind: 'approximate' } : null;
    case 'notCovered':
      return { kind: 'notCovered', territory: outcome.territory };
    case 'failure':
      return { kind: 'location', failure: outcome.failure };
    case 'refused':
      return toastForError(outcome.code);
    case 'unsupported':
    default:
      return null;
  }
}

import { describe, expect, it } from 'vitest';
import { FEED_EVENTS } from './events.ts';
import type { FeedEventName } from './events.ts';
import { FEED_LABELS, feedLabels } from './labels.ts';
import type { FeedLabel } from './labels.ts';

const LABELS: readonly FeedLabel[] = ['engage', 'deep', 'hide'];

/** The labels whose event list holds the event. */
function labelsOf(event: FeedEventName): FeedLabel[] {
  return LABELS.filter((label) =>
    FEED_LABELS[label].some((member: FeedEventName) => member === event),
  );
}

describe('feedLabels', () => {
  it('gives each event its label', () => {
    expect(labelsOf('impression')).toEqual([]);
    expect(labelsOf('dwell')).toEqual([]);
    expect(labelsOf('open')).toEqual(['engage']);
    expect(labelsOf('like')).toEqual(['engage']);
    expect(labelsOf('comment')).toEqual(['engage']);
    expect(labelsOf('repost')).toEqual(['deep']);
    expect(labelsOf('share')).toEqual(['deep']);
    expect(labelsOf('follow')).toEqual(['deep']);
    expect(labelsOf('bookmark')).toEqual(['deep']);
    expect(labelsOf('run')).toEqual(['deep']);
    expect(labelsOf('help')).toEqual(['deep']);
    expect(labelsOf('hide')).toEqual(['hide']);
    for (const event of FEED_EVENTS) {
      expect(labelsOf(event).length, event).toBeLessThanOrEqual(1);
    }
  });

  it('sets a label when one of its events is in the list', () => {
    expect(feedLabels(['open', 'hide'])).toEqual({ engage: 1, deep: 0, hide: 1 });
    expect(feedLabels([])).toEqual({ engage: 0, deep: 0, hide: 0 });
    expect(feedLabels(['help'])).toEqual({ engage: 0, deep: 1, hide: 0 });
    expect(feedLabels(['impression', 'dwell'])).toEqual({ engage: 0, deep: 0, hide: 0 });
    expect(feedLabels(['like', 'like', 'run'])).toEqual({ engage: 1, deep: 1, hide: 0 });
  });
});

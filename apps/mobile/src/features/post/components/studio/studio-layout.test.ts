import { describe, expect, it } from 'vitest';

import { size, space } from '@/ui/tokens';

import { sizeAt, sizePlace, zoomAt, zoomPlace } from './amounts';
import { studioLayout } from './studio-layout';
import type { StudioRoom } from './studio-layout';

const NONE = { top: 0, bottom: 0 };
const STAGES = ['start', 'edit', 'details'] as const;

const ROOMS: readonly StudioRoom[] = [
  { breakpoint: 'compact', width: 360, height: 740, insets: NONE },
  { breakpoint: 'compact', width: 430, height: 932, insets: { top: 59, bottom: 34 } },
  { breakpoint: 'medium', width: 820, height: 1180, insets: NONE },
  { breakpoint: 'medium', width: 1000, height: 700, insets: NONE },
  { breakpoint: 'expanded', width: 1024, height: 768, insets: NONE },
  { breakpoint: 'expanded', width: 1440, height: 900, insets: NONE },
  { breakpoint: 'expanded', width: 2560, height: 1440, insets: NONE },
];

describe('studioLayout', () => {
  it('the slide keeps its shape and stands inside its stage in every window', () => {
    for (const room of ROOMS) {
      for (const stage of STAGES) {
        for (const ratio of ['portrait', 'square'] as const) {
          const { canvas, stage: ground } = studioLayout(room, stage, ratio);
          const where = `${String(room.width)}x${String(room.height)} ${stage} ${ratio}`;
          expect(canvas.width, where).toBeGreaterThan(0);
          expect(canvas.width / canvas.height, where).toBeCloseTo(ratio === 'square' ? 1 : 0.8, 2);
          expect(canvas.width, where).toBeLessThanOrEqual(ground.width);
          if (stage === 'edit') expect(canvas.height, where).toBeLessThanOrEqual(ground.height);
        }
      }
    }
  });

  it('the dialog stands inside the window with a pane beside a slide the feed could show', () => {
    for (const room of ROOMS.filter((one) => one.breakpoint === 'expanded')) {
      const { dialog, stage, canvas } = studioLayout(room, 'edit', 'portrait');
      if (dialog === null) throw new Error('a wide window has a dialog');
      expect(dialog.width).toBeLessThanOrEqual(room.width - 2 * space.x6);
      expect(dialog.height ?? 0).toBeLessThanOrEqual(room.height);
      expect(stage.width).toBe(dialog.width - size.messagesList);
      expect(canvas.width).toBeLessThanOrEqual(size.feedColumn);
      // The stages change inside one frame.
      expect(studioLayout(room, 'details', 'portrait').dialog).toEqual(dialog);
    }
  });

  it('on a phone the slide leaves the tools their room, and is as wide as it can be', () => {
    for (const room of ROOMS.filter((one) => one.breakpoint === 'compact')) {
      const { stage } = studioLayout(room, 'edit', 'portrait');
      const used = room.insets.top + room.insets.bottom + size.appBar + stage.height;
      expect(room.height - used).toBeGreaterThanOrEqual(size.studioDockCompact - 1);
    }
  });
});

describe('a phone held sideways', () => {
  const SIDEWAYS: readonly StudioRoom[] = [
    { breakpoint: 'medium', width: 740, height: 360, insets: NONE },
    { breakpoint: 'medium', width: 932, height: 430, insets: NONE },
    // Turned while the screen was open, which keeps its frame.
    { breakpoint: 'compact', width: 740, height: 360, insets: NONE },
  ];

  it('stands the tools beside the slide, so the slide can be seen and pressed', () => {
    for (const room of SIDEWAYS) {
      for (const stage of ['edit', 'details'] as const) {
        const { mode, canvas, stage: ground } = studioLayout(room, stage, 'portrait');
        const where = `${room.breakpoint} ${String(room.width)} ${stage}`;
        expect(mode, where).toBe('expanded');
        expect(canvas.height, where).toBeGreaterThan(room.height / 2);
        expect(canvas.height, where).toBeLessThanOrEqual(ground.height);
      }
    }
  });

  it('upright, the tools stay under the slide', () => {
    for (const room of ROOMS.filter((one) => one.height > one.width)) {
      expect(studioLayout(room, 'edit', 'portrait').mode).toBe(room.breakpoint);
    }
  });
});

describe('the amounts of a slider', () => {
  it('a place gives back the size and the zoom it stands for', () => {
    for (const place of [0, 25, 50, 75, 100]) {
      expect(sizePlace(sizeAt(place))).toBe(place);
      expect(zoomPlace(zoomAt(place))).toBe(place);
    }
    expect(zoomAt(0)).toBe(1);
    // A size below the least stands at the least.
    expect(sizePlace(0)).toBe(0);
  });
});

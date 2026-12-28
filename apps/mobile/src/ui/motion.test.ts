import { motion, MOTION_SPECS, resolveMotion } from '@citizenrun/shared';
import type { MotionId } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

const MOTION_IDS: readonly MotionId[] = [
  'press',
  'like',
  'follow',
  'run',
  'celebrate',
  'cardToPage',
  'gridToPost',
  'meters',
  'meterFill',
  'deadlineRing',
  'ringFill',
  'loading',
  'pullToRefresh',
  'sheet',
  'cut',
  'carousel',
  'map',
  'districtReveal',
  'messages',
  'toast',
  'entrance',
  'drift',
  'glowFloat',
];

describe('motion presets', () => {
  it('every motion id has a preset', () => {
    expect(MOTION_IDS).toHaveLength(23);
    expect(Object.keys(MOTION_SPECS).sort()).toEqual([...MOTION_IDS].sort());
  });

  it('motion presets use names', () => {
    expect(MOTION_SPECS.press.durationMs).toBe(180);
    expect(MOTION_SPECS.follow.durationMs).toBe(120);
    expect(MOTION_SPECS.sheet.durationMs).toBe(240);
    expect(MOTION_SPECS.cardToPage.durationMs).toBe(280);
    expect(MOTION_SPECS.loading.durationMs).toBe(1200);
    expect(motion.duration.press).toBe(180);
    expect(motion.duration.pulse).toBe(1200);
    expect(motion.spring).toEqual({
      standard: { damping: 18, stiffness: 220, mass: 1 },
      snap: { damping: 26, stiffness: 420, mass: 1 },
      stamp: { damping: 44, stiffness: 1000, mass: 1 },
    });
  });

  it('reduced motion turns every preset into a 120 ms fade', () => {
    for (const id of MOTION_IDS) {
      expect(resolveMotion(id, true), id).toEqual({
        animates: ['opacity'],
        spring: null,
        durationMs: 120,
        staggerMs: null,
        delayMs: null,
        loops: false,
      });
      expect(resolveMotion(id, false), id).toBe(MOTION_SPECS[id]);
    }
  });

  it('animations touch only transform and opacity, and the ring fill only its stroke offset', () => {
    for (const id of MOTION_IDS) {
      if (id === 'ringFill') {
        expect(MOTION_SPECS[id].animates).toEqual(['strokeDashoffset']);
        continue;
      }
      for (const property of MOTION_SPECS[id].animates) {
        expect(['transform', 'opacity'], id).toContain(property);
      }
    }
  });

  it('pull to refresh preset', () => {
    // MO-pull-to-refresh: the square lands on the stamp spring; the pull itself has no length.
    expect(MOTION_SPECS.pullToRefresh).toEqual({
      animates: ['transform', 'opacity'],
      spring: 'stamp',
      durationMs: null,
      staggerMs: null,
      delayMs: null,
      loops: false,
    });
    expect(resolveMotion('pullToRefresh', true)).toEqual({
      animates: ['opacity'],
      spring: null,
      durationMs: 120,
      staggerMs: null,
      delayMs: null,
      loops: false,
    });
    // The square lands from the like's scale, over the band the size tokens give.
    expect(motion.scale.like).toBe(1.15);
  });

  it('map preset', () => {
    // MO-map: pins on snap, 30 ms apart; levels crossfade over 300 ms; nothing in it repeats.
    expect(MOTION_SPECS.map).toEqual({
      animates: ['transform', 'opacity'],
      spring: 'snap',
      durationMs: 300,
      staggerMs: 30,
      delayMs: null,
      loops: false,
    });
    expect(MOTION_SPECS.map.durationMs).toBe(motion.duration.levelCrossfade);
    expect(MOTION_SPECS.map.staggerMs).toBe(motion.duration.pinStagger);
    expect(resolveMotion('map', true)).toEqual({
      animates: ['opacity'],
      spring: null,
      durationMs: 120,
      staggerMs: null,
      delayMs: null,
      loops: false,
    });
  });

  it('the press is a scale: no distance and no angle is left for it', () => {
    expect(motion.scale.press).toBe(0.96);
    expect(motion.scale.pressIcon).toBe(0.9);
    expect(MOTION_SPECS.press.animates).toEqual(['transform']);
    expect(Object.keys(motion.distance)).toEqual([
      'entrance',
      'riseNumber',
      'risePin',
      'riseSent',
      'riseIncoming',
      'burst',
      'celebrate',
      'glowFloat',
    ]);
    expect(Object.keys(motion)).toEqual([
      'spring',
      'easeOut',
      'easing',
      'duration',
      'count',
      'scale',
      'distance',
      'loops',
      'reduced',
    ]);
  });

  it('only the loading pulse, the drift and the glow float loop', () => {
    expect(MOTION_IDS.filter((id) => MOTION_SPECS[id].loops)).toEqual([
      'loading',
      'drift',
      'glowFloat',
    ]);
    expect(motion.loops).toEqual(['pulse', 'mapPulse', 'drift', 'glowFloat']);
  });
});

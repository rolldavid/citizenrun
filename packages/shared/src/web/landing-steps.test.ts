import { describe, expect, it } from 'vitest';
import { landingSteps } from './landing-steps.ts';

const FIRST = ['explore', 'offices', 'campaigns'];

describe('the steps of the landing', () => {
  it('stand in one order while everything is open', () => {
    expect(landingSteps({ dms: true, rooms: true, activity: true })).toEqual([
      ...FIRST,
      'chats',
      'activity',
    ]);
  });

  it('leave out what is closed', () => {
    expect(landingSteps({ dms: false, rooms: false, activity: false })).toEqual(FIRST);
    expect(landingSteps({ dms: true, rooms: false, activity: false })).toEqual([...FIRST, 'chats']);
    expect(landingSteps({ dms: false, rooms: true, activity: false })).toEqual([...FIRST, 'chats']);
    expect(landingSteps({ dms: false, rooms: false, activity: true })).toEqual([
      ...FIRST,
      'activity',
    ]);
  });
});

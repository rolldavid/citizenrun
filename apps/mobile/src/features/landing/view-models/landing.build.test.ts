import { describe, expect, it } from 'vitest';

import { landingSteps } from './landing.build';

describe('the steps of the landing', () => {
  it('stand in one order while everything is open', () => {
    expect(landingSteps({ chats: true, discussions: true, activity: true })).toEqual([
      'explore',
      'offices',
      'campaigns',
      'chats',
      'activity',
    ]);
  });

  it('leave out what is closed', () => {
    expect(landingSteps({ chats: true, discussions: false, activity: false })).toEqual([
      'explore',
      'offices',
      'campaigns',
      'chats',
    ]);
    expect(landingSteps({ chats: false, discussions: false, activity: true })).toEqual([
      'explore',
      'offices',
      'campaigns',
      'activity',
    ]);
  });
});

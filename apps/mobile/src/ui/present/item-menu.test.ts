import { createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import type { ItemMenu } from '@/lib/view-models/common.types';

import { presentItemMenu } from './item-menu';

// The typed t accepts catalog keys only; the presenter passes each key as a plain string.
const t = createI18n().getFixedT('en') as unknown as TFunction;

const NOTHING: ItemMenu = {
  onShare: null,
  onReport: null,
  onBlock: null,
};

const AMES = { handle: 'test_ames' } as const;

describe('presentItemMenu', () => {
  it("the menu's order is share, report, block", () => {
    const calls: string[] = [];
    const say = (name: string) => () => {
      calls.push(name);
    };
    const items = presentItemMenu(
      {
        ...NOTHING,
        // Given out of order: the menu's order is its own.
        onBlock: say('block'),
        onReport: say('report'),
        onShare: say('share'),
      },
      t,
      AMES,
    );
    expect(items.map((item) => [item.id, item.label, item.icon])).toEqual([
      ['share', 'Share', 'share'],
      ['report', 'Report', 'report'],
      ['block', 'Block @test_ames', 'block'],
    ]);
    expect(items.some((item) => item.destructive === true)).toBe(false);
    // Each row runs its own callback.
    for (const item of items) {
      item.onSelect();
    }
    expect(calls).toEqual(['share', 'report', 'block']);
  });

  it('null callbacks give no item', () => {
    expect(presentItemMenu(NOTHING, t, AMES)).toEqual([]);
    const noop = vi.fn();
    // Logged out: Share alone.
    expect(presentItemMenu({ ...NOTHING, onShare: noop }, t, AMES).map((item) => item.id)).toEqual([
      'share',
    ]);
    expect(noop).not.toHaveBeenCalled();
  });

  it('a block names the account', () => {
    const other = { ...NOTHING, onBlock: vi.fn() };
    expect(presentItemMenu(other, t, { handle: 'test_bell' }).map((item) => item.label)).toEqual([
      'Block @test_bell',
    ]);
  });
});

import { createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import type { ItemMenu } from '@/lib/view-models/common.types';

import { presentItemMenu } from './item-menu';

// The typed t accepts catalog keys only; the presenter passes each key as a plain string.
const t = createI18n().getFixedT('en') as unknown as TFunction;

const NOTHING: ItemMenu = {
  onShare: null,
  onWhy: null,
  onHide: null,
  onReport: null,
  onBlock: null,
  onRemoveTag: null,
  onDelete: null,
};

const POST = { handle: 'test_ames', deleteLabel: 'post' } as const;

describe('presentItemMenu', () => {
  it('a page with a discussion offers to report that too, beside the page itself', () => {
    const onReportDiscussion = vi.fn();
    const items = presentItemMenu({ ...NOTHING, onReport: vi.fn(), onReportDiscussion }, t, {
      handle: null,
      deleteLabel: 'plain',
    });
    expect(items.map(({ id, label }) => [id, label])).toEqual([
      ['report', 'Report'],
      ['report-discussion', 'Report the discussion'],
    ]);
    items[1]?.onSelect();
    expect(onReportDiscussion).toHaveBeenCalledTimes(1);
  });

  it("the menu's order is share, report, block, remove tag, delete", () => {
    const calls: string[] = [];
    const say = (name: string) => () => {
      calls.push(name);
    };
    const items = presentItemMenu(
      {
        ...NOTHING,
        // Given out of order: the menu's order is its own.
        onDelete: say('delete'),
        onRemoveTag: say('removeTag'),
        onBlock: say('block'),
        onReport: say('report'),
        onShare: say('share'),
      },
      t,
      POST,
    );
    expect(items.map((item) => [item.id, item.label, item.icon])).toEqual([
      ['share', 'Share', 'share'],
      ['report', 'Report', 'report'],
      ['block', 'Block @test_ames', 'block'],
      ['remove-tag', 'Remove my tag', 'tag'],
      ['delete', 'Delete post', 'trash'],
    ]);
    // Delete alone is destructive, and it is last.
    expect(items.map((item) => item.destructive === true)).toEqual([
      false,
      false,
      false,
      false,
      true,
    ]);
    // Each row runs its own callback.
    for (const item of items) {
      item.onSelect();
    }
    expect(calls).toEqual(['share', 'report', 'block', 'removeTag', 'delete']);
    expect(items.length).toBeLessThanOrEqual(7);
  });

  it('null callbacks give no item', () => {
    expect(presentItemMenu(NOTHING, t, POST)).toEqual([]);
    const noop = vi.fn();
    // Logged out: Share alone.
    expect(presentItemMenu({ ...NOTHING, onShare: noop }, t, POST).map((item) => item.id)).toEqual([
      'share',
    ]);
    // The viewer's own post: no Report and no Block.
    expect(
      presentItemMenu({ ...NOTHING, onShare: noop, onDelete: noop }, t, POST).map(
        (item) => item.id,
      ),
    ).toEqual(['share', 'delete']);
    // What a feed item alone offers is not drawn here.
    expect(presentItemMenu({ ...NOTHING, onWhy: noop, onHide: noop }, t, POST)).toEqual([]);
    expect(noop).not.toHaveBeenCalled();
  });

  it('delete reads "Delete post" for a post', () => {
    const own = { ...NOTHING, onDelete: vi.fn() };
    const labelOf = (deleteLabel: 'post' | 'comment' | 'plain') =>
      presentItemMenu(own, t, { handle: null, deleteLabel }).map((item) => item.label);
    expect(labelOf('post')).toEqual(['Delete post']);
    expect(labelOf('comment')).toEqual(['Delete']);
    expect(labelOf('plain')).toEqual(['Delete']);
  });

  it('a block names the account, and is not offered without a handle', () => {
    const other = { ...NOTHING, onReport: vi.fn(), onBlock: vi.fn() };
    expect(
      presentItemMenu(other, t, { handle: 'test_bell', deleteLabel: 'plain' }).map(
        (item) => item.label,
      ),
    ).toEqual(['Report', 'Block @test_bell']);
    expect(
      presentItemMenu(other, t, { handle: null, deleteLabel: 'plain' }).map((item) => item.id),
    ).toEqual(['report']);
  });
});

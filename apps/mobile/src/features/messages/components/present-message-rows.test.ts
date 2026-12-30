import { createI18n, formatInstant } from '@citizenrun/shared';
import type { MessageView, TFunction } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import type { ThreadMessage } from '../view-models/thread.types';

import { STAMP_GAP_MS, stampText, threadRows } from './present-message-rows';
import type { StampCtx, ThreadRow } from './present-message-rows';

// The typed t accepts catalog keys only; the presenter passes each key as a plain string.
const t = createI18n().getFixedT('en') as unknown as TFunction;

const ZONE = 'America/New_York';
/** Five in the afternoon in New York, on Monday 16 November 2026. */
const NOW = new Date('2026-11-16T22:00:00.000Z');
const ctx: StampCtx = { t, locale: 'en', now: NOW, zone: ZONE };

const CONVERSATION = '01890000-0000-7000-8000-000000002801';
const SENDER = '01890000-0000-7000-8000-000000002802';

function id(serial: number): string {
  return `01890000-0000-7000-8000-${String(2900 + serial).padStart(12, '0')}`;
}

function entry(serial: number, createdAt: string): ThreadMessage {
  const message: MessageView = {
    id: id(serial),
    conversationId: CONVERSATION,
    senderId: SENDER,
    isOwn: serial % 2 === 0,
    status: 'sent',
    collapsed: false,
    removed: false,
    body: `Fixture message ${String(serial)}.`,
    photo: null,
    shared: null,
    createdAt,
  };
  return {
    message,
    localAttachment: null,
    local: null,
    failureCode: null,
    revealed: false,
    enter: null,
    sharedHref: null,
    onRetry: null,
    onDiscard: null,
    onReveal: null,
    onRemove: null,
    onReport: null,
    onCopy: null,
  };
}

function kinds(rows: readonly ThreadRow[]): string[] {
  return rows.map((row) => row.kind);
}

function time(iso: string): string {
  return formatInstant(iso, ZONE, 'en', 'time');
}

describe('threadRows', () => {
  it('first message gets a stamp', () => {
    const rows = threadRows([entry(1, '2026-11-16T19:00:00.000Z')], null, false, ctx);
    expect(kinds(rows)).toEqual(['stamp', 'bubble']);
    expect(rows[0]?.key).toBe(`stamp:${id(1)}`);
    expect(rows[1]?.key).toBe(id(1));
  });

  it('the oldest one held is not drawn while older ones are to come', () => {
    const held = [entry(3, '2026-11-16T19:00:00.000Z'), entry(4, '2026-11-16T19:01:00.000Z')];
    expect(threadRows(held, null, false, ctx, true).map(({ key }) => key)).toEqual([id(4)]);
    expect(kinds(threadRows(held.slice(0, 1), null, false, ctx, true))).toEqual([
      'stamp',
      'bubble',
    ]);
  });

  it('same day under 30 minutes gets none', () => {
    const rows = threadRows(
      [entry(1, '2026-11-16T19:00:00.000Z'), entry(2, '2026-11-16T19:29:59.000Z')],
      null,
      false,
      ctx,
    );
    expect(kinds(rows)).toEqual(['stamp', 'bubble', 'bubble']);
  });

  it('exactly 30 minutes gets one', () => {
    expect(STAMP_GAP_MS).toBe(30 * 60 * 1000);
    const rows = threadRows(
      [entry(1, '2026-11-16T19:00:00.000Z'), entry(2, '2026-11-16T19:30:00.000Z')],
      null,
      false,
      ctx,
    );
    expect(kinds(rows)).toEqual(['stamp', 'bubble', 'stamp', 'bubble']);
    // The gap is counted from the message before, not from the last stamp.
    const steady = threadRows(
      [
        entry(1, '2026-11-16T19:00:00.000Z'),
        entry(2, '2026-11-16T19:20:00.000Z'),
        entry(3, '2026-11-16T19:40:00.000Z'),
      ],
      null,
      false,
      ctx,
    );
    expect(kinds(steady)).toEqual(['stamp', 'bubble', 'bubble', 'bubble']);
  });

  it('a new local day gets one even 5 minutes later', () => {
    // 23:58 on the 15th and 00:03 on the 16th in New York; the same day in UTC.
    const rows = threadRows(
      [entry(1, '2026-11-16T04:58:00.000Z'), entry(2, '2026-11-16T05:03:00.000Z')],
      null,
      false,
      ctx,
    );
    expect(kinds(rows)).toEqual(['stamp', 'bubble', 'stamp', 'bubble']);
    const [first, , second] = rows;
    expect(first?.kind === 'stamp' ? first.text : null).toBe(
      `Yesterday, ${time('2026-11-16T04:58:00.000Z')}`,
    );
    expect(second?.kind === 'stamp' ? second.text : null).toBe(
      `Today, ${time('2026-11-16T05:03:00.000Z')}`,
    );
  });

  it('stamp words', () => {
    const today = '2026-11-16T21:12:00.000Z';
    expect(stampText(today, ctx)).toBe(`Today, ${time(today)}`);
    const yesterday = '2026-11-15T21:12:00.000Z';
    expect(stampText(yesterday, ctx)).toBe(`Yesterday, ${time(yesterday)}`);
    // Earlier this year: the weekday and the date, with no year.
    const earlier = '2026-11-02T21:12:00.000Z';
    expect(stampText(earlier, ctx)).toBe(`Mon, Nov 2, ${time(earlier)}`);
    // Another year: the date with its year.
    const lastYear = '2025-11-16T21:12:00.000Z';
    expect(stampText(lastYear, ctx)).toBe(`Nov 16, 2025, ${time(lastYear)}`);
    // The day before the first of a month is the last of the month before.
    const firstOfMonth: StampCtx = { ...ctx, now: new Date('2026-12-01T17:00:00.000Z') };
    const lastOfMonth = '2026-11-30T21:12:00.000Z';
    expect(stampText(lastOfMonth, firstOfMonth)).toBe(`Yesterday, ${time(lastOfMonth)}`);
    // The clock is the caller's: the same instant reads differently on another day.
    const later: StampCtx = { ...ctx, now: new Date('2026-11-17T22:00:00.000Z') };
    expect(stampText(today, later)).toBe(`Yesterday, ${time(today)}`);
  });

  it('seen after its bubble', () => {
    const messages = [
      entry(1, '2026-11-16T19:00:00.000Z'),
      entry(2, '2026-11-16T19:01:00.000Z'),
      entry(3, '2026-11-16T19:02:00.000Z'),
    ];
    const rows = threadRows(messages, id(2), false, ctx);
    expect(rows.map((row) => row.key)).toEqual([`stamp:${id(1)}`, id(1), id(2), 'seen', id(3)]);
    expect(kinds(threadRows(messages, null, false, ctx))).not.toContain('seen');
    // An id that is not in the thread stands under nothing.
    expect(kinds(threadRows(messages, id(9), false, ctx))).not.toContain('seen');
  });

  it('waiting at the end only when asked and not for an empty thread', () => {
    const messages = [entry(2, '2026-11-16T19:00:00.000Z')];
    expect(kinds(threadRows(messages, null, true, ctx))).toEqual(['stamp', 'bubble', 'waiting']);
    expect(kinds(threadRows(messages, null, false, ctx))).toEqual(['stamp', 'bubble']);
    expect(threadRows([], null, true, ctx)).toEqual([]);
  });
});

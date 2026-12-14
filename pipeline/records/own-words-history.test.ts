import { BPersonQuoteSchema } from '@citizenrun/shared/kinds';
import { personQuoteKey } from '@citizenrun/shared/record';
import { describe, expect, it } from 'vitest';
import { rebuildQuoteHistory } from './own-words-history.ts';
import type { LiveQuote } from './own-words-history.ts';

const PERSON = 'bioguide:Z900001';
const OTHER = 'bioguide:Z900002';

function live(
  quote: string,
  pageDate: string,
  firstSeenOn: string,
  more: Partial<LiveQuote> = {},
): LiveQuote {
  const personKey = more.personKey ?? PERSON;
  const issueId = more.issueId ?? 'transit';
  return {
    personKey,
    issueId,
    quote,
    quoteKey: personQuoteKey({ personKey, issueId, quote }),
    sourceKind: 'official_statement',
    sourceUrl: 'https://www.fm1.example.test/press-releases/one.html',
    pageDate,
    checkedAt: '2026-12-01T15:00:00.000Z',
    firstSeenOn,
    ...more,
  };
}

function checkRows(rows: ReturnType<typeof rebuildQuoteHistory>): void {
  for (const row of rows) {
    expect(BPersonQuoteSchema.parse(row)).toEqual(row);
    expect(row.replaced_by_key).not.toBe(row.source_key);
  }
  const keys = rows.map((row) => row.source_key);
  expect(keys).toEqual([...keys].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))));
}

describe('the quote history (D-585)', () => {
  it('the newest page date is current', () => {
    const older = live(
      'Buses must run every ten minutes on every line.',
      '2025-06-01',
      '2026-01-01',
    );
    const newer = live(
      'Buses must run every five minutes on every line.',
      '2026-03-02',
      '2026-01-01',
    );
    const oldest = live(
      'Buses must run every hour on every line, at least.',
      '2024-01-01',
      '2026-01-01',
    );
    const rows = rebuildQuoteHistory([older, oldest, newer]);
    checkRows(rows);
    const by = new Map(rows.map((row) => [row.source_key, row]));
    expect(by.get(newer.quoteKey)?.replaced_by_key).toBeNull();
    expect(by.get(older.quoteKey)?.replaced_by_key).toBe(newer.quoteKey);
    expect(by.get(oldest.quoteKey)?.replaced_by_key).toBe(older.quoteKey);
  });

  it('same page date: the later first-seen is current', () => {
    const first = live(
      'Buses must run every ten minutes on every line.',
      '2026-03-02',
      '2026-03-05',
    );
    const later = live(
      'Buses must run every five minutes on every line.',
      '2026-03-02',
      '2026-04-01',
    );
    const rows = rebuildQuoteHistory([later, first]);
    checkRows(rows);
    const by = new Map(rows.map((row) => [row.source_key, row]));
    expect(by.get(later.quoteKey)?.replaced_by_key).toBeNull();
    expect(by.get(first.quoteKey)?.replaced_by_key).toBe(later.quoteKey);
  });

  it('a quote gone from its page is not written and the next older becomes current', () => {
    const older = live(
      'Buses must run every ten minutes on every line.',
      '2025-06-01',
      '2026-01-01',
    );
    const newer = live(
      'Buses must run every five minutes on every line.',
      '2026-03-02',
      '2026-01-01',
    );
    expect(
      rebuildQuoteHistory([older, newer]).find((r) => r.source_key === older.quoteKey)
        ?.replaced_by_key,
    ).toBe(newer.quoteKey);
    // The newer quote's page no longer holds it, so the run's live set no longer has it.
    const rows = rebuildQuoteHistory([older]);
    checkRows(rows);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.source_key).toBe(older.quoteKey);
    expect(rows[0]?.replaced_by_key).toBeNull();
  });

  it('two pages with the same quote give one row', () => {
    const quote = 'Buses must run every ten minutes on every line.';
    const onRelease = live(quote, '2026-03-02', '2026-03-05');
    const onHome = live(quote, '2025-01-01', '2026-01-01', {
      sourceKind: 'official_site',
      sourceUrl: 'https://www.fm1.example.test/',
    });
    const rows = rebuildQuoteHistory([onHome, onRelease]);
    checkRows(rows);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.page_date).toBe('2026-03-02');
    expect(rows[0]?.source_url).toBe(onRelease.sourceUrl);
    expect(rows[0]?.replaced_by_key).toBeNull();
  });

  it('each person and issue has its own chain', () => {
    const rows = rebuildQuoteHistory([
      live('Buses must run every ten minutes on every line.', '2026-03-02', '2026-03-05'),
      live('Every child deserves a school nurse, every day.', '2026-01-02', '2026-03-05', {
        issueId: 'schools',
      }),
      live('Buses must run every ten minutes on every line.', '2026-02-02', '2026-03-05', {
        personKey: OTHER,
      }),
    ]);
    checkRows(rows);
    expect(rows).toHaveLength(3);
    expect(rows.every((row) => row.replaced_by_key === null)).toBe(true);
    expect(rows.every((row) => row.roll_call_key === null)).toBe(true);
  });
});

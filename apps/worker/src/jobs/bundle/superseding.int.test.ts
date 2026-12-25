import { getTestDb, insertDataBundle } from '@citizenrun/db/testing';
import { describe, expect, it } from 'vitest';
import { fullCoversFilings, newerLoaded } from './superseding.ts';

// The bundles that take another one's place (J-bundle.load, D-1115).

const at = (hour: number): Date => new Date(Date.UTC(2027, 0, 10, hour));
const bundle = (
  kind: 'full' | 'filings' | 'money',
  version: string,
  status: string,
  loadedAt: Date | null,
) => insertDataBundle(getTestDb(), { kind, version, status, loadedAt });

describe('newerLoaded', () => {
  it('gives the greatest loaded version of the kind above the row', async () => {
    const row = await bundle('full', '20270110T010000Z-full', 'held', at(1));
    expect(await newerLoaded(getTestDb(), row)).toBeNull();
    await bundle('full', '20270109T010000Z-full', 'loaded', at(2)); // older
    await bundle('full', '20270110T090000Z-full', 'rejected', at(9)); // not loaded
    await bundle('money', '20270110T080000Z-money', 'loaded', at(8)); // another kind
    expect(await newerLoaded(getTestDb(), row)).toBeNull();
    await bundle('full', '20270110T020000Z-full', 'loaded', at(3));
    await bundle('full', '20270110T030000Z-full', 'loaded', at(4));
    expect(await newerLoaded(getTestDb(), row)).toBe('20270110T030000Z-full');
  });

  it('with afterRowsOf, leaves out one that loaded before the rows were written', async () => {
    const row = await bundle('full', '20270110T010000Z-full', 'held', at(6)); // loaded again at 6
    await bundle('full', '20270110T020000Z-full', 'loaded', at(5));
    expect(await newerLoaded(getTestDb(), row)).toBe('20270110T020000Z-full');
    expect(await newerLoaded(getTestDb(), row, row.id)).toBeNull();
    await bundle('full', '20270110T030000Z-full', 'loaded', at(7));
    expect(await newerLoaded(getTestDb(), row, row.id)).toBe('20270110T030000Z-full');
  });
});

describe('fullCoversFilings', () => {
  it('gives the newest loaded full bundle not earlier than the filings, and nothing for another kind', async () => {
    const filings = await bundle('filings', '20270110T040000Z-filings-zz', 'held', at(4));
    await bundle('full', '20270110T030000Z-full', 'loaded', at(5)); // earlier version
    expect(await fullCoversFilings(getTestDb(), filings)).toBeNull();
    const full = await bundle('full', '20270110T040000Z-full', 'loaded', at(3));
    expect(await fullCoversFilings(getTestDb(), filings)).toBe(full.version);
    expect(await fullCoversFilings(getTestDb(), full)).toBeNull();
    // It loaded before the filings did.
    expect(await fullCoversFilings(getTestDb(), filings, filings.id)).toBeNull();
    await bundle('full', '20270110T060000Z-full', 'loaded', at(6));
    expect(await fullCoversFilings(getTestDb(), filings, filings.id)).toBe('20270110T060000Z-full');
  });

  it('with afterRowsOf, counts every covering bundle when the row has written nothing', async () => {
    const filings = await bundle('filings', '20270110T040000Z-filings-zz', 'loading', null);
    const full = await bundle('full', '20270110T040000Z-full', 'loaded', at(3));
    expect(await fullCoversFilings(getTestDb(), filings, filings.id)).toBe(full.version);
  });
});

import { getGetPersonRecordQueryKey } from '@citizenrun/shared/api';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, it } from 'vitest';

import { holdRecordVotes } from './vote-holds';

const HELD_VOTE = { targetType: 'member_vote', targetKey: 'fixture-vote-key' } as const;
const HELD_LABEL = { targetType: 'measure_label', targetKey: 'fixture-measure-key' } as const;

let client: QueryClient;

afterEach(() => {
  client.clear();
});

/** Caches one person's summary with no view showing it, and counts its reads. */
async function cachedSummary(personId: string): Promise<{ reads: () => number }> {
  let reads = 0;
  await client.query({
    queryKey: getGetPersonRecordQueryKey(personId),
    queryFn: () => {
      reads += 1;
      return Promise.resolve({ reads });
    },
  });
  return { reads: () => reads };
}

/** Lets the refetches the hold started settle. */
async function settle(): Promise<void> {
  for (let round = 0; round < 5; round += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

describe('holdRecordVotes', () => {
  it('reads again a confirmed hold person summary that no view shows', async () => {
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const summary = await cachedSummary('person-a');

    holdRecordVotes(client, 'person-a', [HELD_VOTE], 'report');
    await settle();

    expect(summary.reads()).toBe(2);
    expect(client.getQueryState(getGetPersonRecordQueryKey('person-a'))?.isInvalidated).toBe(false);
  });

  it('reads again the reporting person summary after a confirmed measure hold', async () => {
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const summary = await cachedSummary('person-a');

    holdRecordVotes(client, 'person-a', [HELD_LABEL], 'report');
    await settle();

    expect(summary.reads()).toBe(2);
  });

  it('leaves another person summary that no view shows for its next read', async () => {
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const other = await cachedSummary('person-b');

    holdRecordVotes(client, 'person-a', [HELD_VOTE], 'report');
    await settle();

    expect(other.reads()).toBe(1);
  });

  it('marks a summary seen through a read stale without reading it again', async () => {
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const summary = await cachedSummary('person-a');

    holdRecordVotes(client, 'person-a', [HELD_VOTE], 'read');
    await settle();

    expect(summary.reads()).toBe(1);
    expect(client.getQueryState(getGetPersonRecordQueryKey('person-a'))?.isInvalidated).toBe(true);
  });
});

// A made-up module with the daily entry and no client, for the loader's test.
import type { LocalVotesModule } from '../../local-daily.ts';

export const localDailyVotes: LocalVotesModule = {
  clients: () => Promise.resolve([]),
  readEvent: () => Promise.resolve({ items: 0, votedItems: 0 }),
  ingestEvent: () => Promise.resolve({ rollCalls: 0 }),
};

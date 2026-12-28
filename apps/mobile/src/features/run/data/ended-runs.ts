import { listMyDeclarations } from '@citizenrun/shared/api';

/** The person's runs that are over, the latest first and the most one read gives. */
const ENDED_RUNS = { status: 'ended', limit: 50 } as const;

export async function endedRunIds(): Promise<string[]> {
  const { items } = await listMyDeclarations(ENDED_RUNS);
  return items.map(({ id }) => id);
}

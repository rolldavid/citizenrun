// The FEC's list of lobbyist and registrant committees, one file for every cycle
// (PIPE-money-bulk): whether a committee is a lobbyist's or registrant's PAC. The committee's name
// is never read.
import { newReadCounts, requireColumns } from '../../money/bulk-format.ts';
import type { ReadCounts } from '../../money/bulk-format.ts';
import { LobbyistRowSchema } from '../../money/types.ts';
import type { LobbyistRow } from '../../money/types.ts';

export const SOURCE_IDS = ['fec-lobbyist'] as const;

export const FEC_LOBBYIST_DATASET = 'fec-lobbyist';

export const LOBBYIST_COLUMNS = ['Committee_Id', 'Is_Lobbyist'] as const;

const TRUE_VALUES: ReadonlySet<string> = new Set(['Y']);
/** The file leaves the flag empty on a registrant's committee that is not a lobbyist's. */
const FALSE_VALUES: ReadonlySet<string> = new Set(['', 'N']);

/** The flag as the file writes it (`Y`, or empty); null for any other value. */
export function lobbyistFlag(raw: string | undefined): boolean | null {
  const value = (raw ?? '').trim().toUpperCase();
  return TRUE_VALUES.has(value) ? true : FALSE_VALUES.has(value) ? false : null;
}

/** The committees of the lobbyist file with their flag; a row with another flag value is dropped and counted. */
export async function* parseLobbyist(
  rows: AsyncIterable<Record<string, string>>,
  counts: ReadCounts = newReadCounts(),
): AsyncIterable<LobbyistRow> {
  let first = true;
  for await (const row of rows) {
    if (first) {
      requireColumns(row, LOBBYIST_COLUMNS);
      first = false;
    }
    counts.lines += 1;
    const parsed = LobbyistRowSchema.safeParse({
      committeeId: (row['Committee_Id'] ?? '').trim(),
      isLobbyist: lobbyistFlag(row['Is_Lobbyist']),
    });
    if (!parsed.success) {
      counts.badRows += 1;
      continue;
    }
    yield parsed.data;
  }
}

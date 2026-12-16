// D-945: the editions each state's lobbying run last read, in
// `pipeline-state/funding/lobbying-editions.json`. An adapter's `changed` compares the editions it
// reads now (a Socrata set's `rowsUpdatedAt`, a file's `ETag` and `Last-Modified`, or the
// text_sha256 of the agency's download page) with these; a state with no entry is changed.
import { IsoInstantSchema, StateCodeSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { MONEY_PREFIXES } from '../../lib/bucket.ts';
import type { RunContext } from '../../lib/runner.ts';

export const LOBBYING_EDITIONS_KEY = `${MONEY_PREFIXES.state}lobbying-editions.json`;

const EditionSchema = z.string().min(1).max(300);

export const LobbyingEditionsSchema = z.strictObject({
  version: z.literal(1),
  states: z.record(
    StateCodeSchema,
    z.strictObject({
      checked_at: IsoInstantSchema,
      /** Per data/sources.yaml id, the edition the run read. */
      editions: z.record(z.string().min(1).max(100), EditionSchema),
    }),
  ),
});
export type LobbyingEditions = z.infer<typeof LobbyingEditionsSchema>;

/** The stored editions; an absent file is an empty one. */
export async function readLobbyingEditions(ctx: RunContext): Promise<LobbyingEditions> {
  return (
    (await ctx.bucket.getJson(LOBBYING_EDITIONS_KEY, LobbyingEditionsSchema)) ?? {
      version: 1,
      states: {},
    }
  );
}

/** The state's stored editions by dataset id, or null when the state has none. */
export async function storedEditions(
  ctx: RunContext,
  state: string,
): Promise<Readonly<Record<string, string>> | null> {
  return (await readLobbyingEditions(ctx)).states[state]?.editions ?? null;
}

/** True when the state has no stored entry, or any dataset's current edition differs from it. */
export function editionsDiffer(
  stored: Readonly<Record<string, string>> | null,
  current: Readonly<Record<string, string>>,
): boolean {
  if (stored === null) {
    return true;
  }
  return Object.entries(current).some(([dataset, edition]) => stored[dataset] !== edition);
}

/** Writes the state's editions after a successful run, keeping every other state's. */
export async function writeStateEditions(
  ctx: RunContext,
  state: string,
  editions: Readonly<Record<string, string>>,
): Promise<void> {
  const file = await readLobbyingEditions(ctx);
  const next: LobbyingEditions = {
    version: 1,
    states: {
      ...file.states,
      [state]: { checked_at: ctx.now.toISOString(), editions: { ...editions } },
    },
  };
  await ctx.bucket.putJson(LOBBYING_EDITIONS_KEY, next, LobbyingEditionsSchema);
}

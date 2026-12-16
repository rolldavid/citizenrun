// The test context of the native parsers: chambers, a session and bills under fixture ids, and
// each name a test lists linked to a fixture person serving on that chamber. Nothing here is read
// from a dump.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RawMembership } from '../../../openstates-build.ts';
import { NameIndex, billKey } from '../common.ts';
import type { DumpNameLink, OwnSiteResult, OwnSiteSession } from '../common.ts';
import type { NativeContext } from './common.ts';

export const FIXTURES = join(import.meta.dirname, '__fixtures__');

/** A fixture file's text. */
export function fixture(...parts: string[]): string {
  return readFileSync(join(FIXTURES, ...parts), 'utf8');
}

export const LOWER = 'ocd-organization/00000000-0000-4000-8000-000000000001';
export const UPPER = 'ocd-organization/00000000-0000-4000-8000-000000000002';
export const SESSION = '00000000-0000-4000-8000-000000000010';

export const fixtureBill = (n: number): string =>
  `ocd-bill/00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const fixturePerson = (n: number): string =>
  `ocd-person/00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export type FixtureContextInput = {
  /** Body key to organization id. */
  readonly chambers: Readonly<Record<string, string>>;
  readonly session: OwnSiteSession;
  /** Bill identifiers (`HB 1`) of the session, each given a fixture bill id in order. */
  readonly bills?: readonly string[];
  /** Each organization's names, linked to fixture people serving from the session's start. */
  readonly names: readonly { readonly orgId: string; readonly name: string }[];
  /** Names left unlinked. */
  readonly skip?: readonly string[];
  readonly from?: string;
};

export function fixtureContext(input: FixtureContextInput): NativeContext {
  const dumpLinks: DumpNameLink[] = [];
  const memberships = new Map<string, RawMembership[]>();
  const seen = new Map<string, string>();
  let n = 100;
  for (const { orgId, name } of input.names) {
    if ((input.skip ?? []).includes(name)) continue;
    const key = `${orgId}|${name}`;
    if (seen.has(key)) continue;
    n += 1;
    const personId = fixturePerson(n);
    seen.set(key, personId);
    dumpLinks.push({ orgId, name, personId });
    memberships.set(personId, [{ orgId, start: input.session.start, end: null }]);
  }
  return {
    chambers: input.chambers,
    sessions: [input.session],
    bills: new Map(
      (input.bills ?? []).map((id, i) => [billKey(input.session.id, id), fixtureBill(i + 1)]),
    ),
    names: new NameIndex({ dumpLinks, aliases: [], memberships }),
    ...(input.from === undefined ? {} : { from: input.from }),
  };
}

/** A roll call's vote counts as `[option, value]` pairs, in the order written. */
export function countsOf(result: OwnSiteResult, voteEventId: string | undefined): string[][] {
  return result.rows.opencivicdata_votecount
    .filter((c) => c['vote_event_id'] === voteEventId)
    .map((c) => [c['option'] ?? '', c['value'] ?? '']);
}

/** A roll call's linked member votes per option. */
export function optionsOf(
  result: OwnSiteResult,
  voteEventId: string | undefined,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const vote of result.rows.opencivicdata_personvote) {
    if (vote['vote_event_id'] !== voteEventId) continue;
    const option = vote['option'] ?? '';
    out[option] = (out[option] ?? 0) + 1;
  }
  return out;
}

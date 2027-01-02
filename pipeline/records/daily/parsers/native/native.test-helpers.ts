import { NameIndex } from '../common.ts';
import type { OwnSiteSession } from '../common.ts';
import type { NativeContext } from './common.ts';

type SyntheticMember = {
  readonly id: string;
  readonly name: string;
  readonly familyName: string;
  readonly district?: string;
  readonly party?: string;
};

export type SyntheticRoster = {
  readonly chambers: Record<string, string>;
  readonly names: NameIndex;
};

/** Builds a synthetic NameIndex and chamber map for unit tests (synthetic names only). */
export function syntheticRoster(
  _statePrefix: string,
  byChamber: Readonly<Record<string, readonly SyntheticMember[]>>,
): SyntheticRoster {
  const chambers: Record<string, string> = {};
  const memberships = new Map<
    string,
    { readonly orgId: string; readonly start: string | null; readonly end: string | null }[]
  >();
  const roster: {
    readonly personId: string;
    readonly orgId: string;
    readonly name: string;
    readonly familyName: string;
    readonly district?: string;
    readonly party?: string;
  }[] = [];

  let chamberIdx = 1;
  let personIdx = 1;
  for (const [bodyKey, members] of Object.entries(byChamber)) {
    const orgId = `ocd-organization/00000000-0000-4000-8000-${String(chamberIdx).padStart(12, '0')}`;
    chamberIdx += 1;
    chambers[bodyKey] = orgId;
    for (const m of members) {
      const personId = `ocd-person/00000000-0000-4000-8000-${String(personIdx).padStart(12, '0')}`;
      personIdx += 1;
      memberships.set(personId, [{ orgId, start: '2025-01-01', end: null }]);
      roster.push({
        personId,
        orgId,
        name: m.name,
        familyName: m.familyName,
        ...(m.district !== undefined ? { district: m.district } : {}),
        ...(m.party !== undefined ? { party: m.party } : {}),
      });
    }
  }

  return {
    chambers,
    names: new NameIndex({ dumpLinks: [], aliases: [], memberships, roster }),
  };
}

/** Builds a NativeContext from a synthetic roster, sessions, and optional bill map. */
export function nativeContext(input: {
  readonly roster: SyntheticRoster;
  readonly sessions: readonly OwnSiteSession[];
  readonly bills?: ReadonlyMap<string, string>;
  readonly from?: string;
}): NativeContext {
  return {
    chambers: input.roster.chambers,
    sessions: input.sessions,
    bills: input.bills ?? new Map(),
    names: input.roster.names,
    ...(input.from !== undefined ? { from: input.from } : {}),
  };
}

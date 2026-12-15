// The official lists' status and party designations. A list has no status column: the Division
// publishes it as the official list of the candidates certified for the election's ballot, so
// presence is `on_ballot`; never `won` or `lost`, which come only from certified
// results. The saved lists print no withdrawal.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CandidacyStatusFromFiling } from '@citizenrun/shared';
import { PartiesFileSchema, REGISTER_FILES } from '../../../lib/data-files.ts';
import { dataDir } from '../../../lib/paths.ts';
import { parseYamlWith } from '../../../lib/yaml.ts';
import { filingParty } from '../../status-map.ts';

/** A row's status: presence on the official list of candidates. */
export const NJ_SOS_PRESENCE: CandidacyStatusFromFiling = 'on_ballot';

/**
 * The lists' own wordings, keyed by the designation lower-cased, to the label `filingParty` reads.
 * Empty: `Democratic`, `Republican`, `Green Party` and `INDEPENDENT` are names or aliases the
 * register already holds.
 */
export const NJ_SOS_PARTY_ALIASES: ReadonlyMap<string, string> = new Map();

let aliasKeys: ReadonlySet<string> | null = null;

/** The party keys of data/parties.yaml's `aliases`, read once on first use. */
function partyKeys(): ReadonlySet<string> {
  aliasKeys ??= new Set(
    Object.keys(
      parseYamlWith(
        readFileSync(join(dataDir(), REGISTER_FILES.parties.file), 'utf8'),
        REGISTER_FILES.parties.file,
        PartiesFileSchema,
      ).aliases,
    ),
  );
  return aliasKeys;
}

/** The party of a designation: its alias when it has one, then `filingParty`. */
export function njSosParty(designation: string): string | null {
  return filingParty(NJ_SOS_PARTY_ALIASES.get(designation.trim().toLowerCase()) ?? designation);
}

/**
 * The party of a row. In a primary list the designation is the party whose primary the candidate
 * runs in. In a general list a designation that is a party key of data/parties.yaml keeps it, and
 * every other designation is `independent`: a candidate outside the parties holding primaries is
 * nominated by petition, and the designation is a ballot slogan, not a party.
 */
export function njRowParty(
  designation: string,
  kind: 'primary' | 'general' | 'special',
): string | null {
  const party = njSosParty(designation);
  if (kind === 'primary') {
    return party;
  }
  return party !== null && partyKeys().has(party) ? party : 'independent';
}

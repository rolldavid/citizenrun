// Status and party helpers of every adapter (PIPE-filings). A status comes only from a mapped label or a
// list's presence status; won and lost are not values of CandidacyStatusFromFilingSchema,
// so no map can produce them.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CandidacyStatusFromFiling } from '@citizenrun/shared';
import { PartiesFileSchema, REGISTER_FILES } from '../lib/data-files.ts';
import type { PartiesFile } from '../lib/data-files.ts';
import { normaliseParty } from '../lib/party.ts';
import { dataDir } from '../lib/paths.ts';
import { parseYamlWith } from '../lib/yaml.ts';

/** A source's status labels, keyed by the label trimmed and lower-cased. */
export type StatusMap = ReadonlyMap<string, CandidacyStatusFromFiling>;

/** A status label the adapter's map does not hold: a new label is noticed, never defaulted. */
export class UnmappedStatusError extends Error {
  override readonly name = 'UnmappedStatusError';
}

/** The LR-1 value for a source label; throws UnmappedStatusError for a label the map lacks. */
export function mapStatus(map: StatusMap, label: string): CandidacyStatusFromFiling {
  const status = map.get(label.trim().toLowerCase());
  if (status === undefined) {
    // The label is source text, not personal data, but the message stays fixed like every error here.
    throw new UnmappedStatusError('a status label is not in the adapter map');
  }
  return status;
}

/** The status order: the first status of this list that a row holds wins. */
const STATUS_ORDER: readonly CandidacyStatusFromFiling[] = [
  'disqualified',
  'withdrawn',
  'advanced',
  'on_ballot',
  'qualified',
  'filed',
  'committee_registered',
];

/** The first of disqualified, withdrawn, advanced, on_ballot, qualified, filed, committee_registered present (the status order); throws RangeError on an empty list. */
export function combineStatuses(
  statuses: readonly CandidacyStatusFromFiling[],
): CandidacyStatusFromFiling {
  for (const status of STATUS_ORDER) {
    if (statuses.includes(status)) {
      return status;
    }
  }
  throw new RangeError('combineStatuses needs at least one status');
}

/** Presence on a list with no status column (PIPE-filings): NC filed, VA qualified, LA qualified, TX filed, FEC committee_registered. */
export const PRESENCE_STATUS: Readonly<
  Record<'NC' | 'VA' | 'LA' | 'TX' | 'FEC', CandidacyStatusFromFiling>
> = Object.freeze({
  NC: 'filed',
  VA: 'qualified',
  LA: 'qualified',
  TX: 'filed',
  FEC: 'committee_registered',
});

let parties: PartiesFile | null = null;

/** data/parties.yaml, read once on first use: a repository file, so parsing stays deterministic. */
function partiesFile(): PartiesFile {
  parties ??= parseYamlWith(
    readFileSync(join(dataDir(), REGISTER_FILES.parties.file), 'utf8'),
    REGISTER_FILES.parties.file,
    PartiesFileSchema,
  );
  return parties;
}

/** normaliseParty of PIPE-data-parties; null for an empty or absent label. */
export function filingParty(label: string | null, state?: string): string | null {
  if (label === null || label.trim() === '') {
    return null;
  }
  return normaliseParty(label, partiesFile(), state);
}

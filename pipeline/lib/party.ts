// Party labels to party keys, and party keys to display names (PIPE-data-parties). A label is never
// mapped to a party it does not name.
import type { PartiesFile } from './data-files.ts';

/** The longest party key (PartySchema). */
const PARTY_KEY_MAX = 40;

/** What normaliseParty reads of data/parties.yaml: the aliases and the labels that mean no party. */
export type PartyAliases = {
  readonly aliases: Readonly<Record<string, readonly string[]>>;
  readonly nonpartisan: readonly string[];
};

/**
 * The party key of a label: an alias list's key, null for an empty or nonpartisan label, else the
 * label's words in snake_case, starting with a letter and at most 40 characters.
 */
export function normaliseParty(label: string, parties: PartyAliases): string | null {
  let value = label.trim().replace(/\s+/g, ' ').toLowerCase();
  if (value.startsWith('prefers ')) {
    value = value.slice('prefers '.length);
  }
  if (value.endsWith(' party')) {
    value = value.slice(0, -' party'.length);
  }
  if (value === '' || parties.nonpartisan.includes(value)) {
    return null;
  }
  for (const [key, aliases] of Object.entries(parties.aliases)) {
    if (aliases.includes(value)) {
      return key;
    }
  }
  const snake = value
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^[^a-z]+/, '')
    .slice(0, PARTY_KEY_MAX)
    .replace(/_+$/, '');
  return snake === '' ? null : snake;
}

/**
 * The rank of a printed label's source, most official first (PIPE-data-parties `partyName`): a
 * candidate list's filings, then certified results, then datasets.
 */
export const PARTY_LABEL_RANK = Object.freeze({ filings: 0, results: 1, datasets: 2 });

/** A party label as a source printed it, with the key normaliseParty gave it (`party_labels`). */
export type PrintedPartyLabel = {
  readonly key: string;
  readonly label: string;
  readonly source_url: string | null;
  readonly rank: number;
};

/** A party key's display name and where it was read. */
export type PartyDisplayName = { readonly name: string; readonly source_url: string | null };

/** Lower rank first, then label, then source URL (a null URL last), in code-point order. */
function comparePrinted(a: PrintedPartyLabel, b: PrintedPartyLabel): number {
  if (a.rank !== b.rank) {
    return a.rank - b.rank;
  }
  const la = a.label.trim();
  const lb = b.label.trim();
  if (la !== lb) {
    return la < lb ? -1 : 1;
  }
  if (a.source_url === b.source_url) {
    return 0;
  }
  if (a.source_url === null) {
    return 1;
  }
  if (b.source_url === null) {
    return -1;
  }
  return a.source_url < b.source_url ? -1 : 1;
}

/**
 * The display name of a party key: the register's official name, else the label the most official
 * source printed for that key (lowest rank; on a tie the first in code-point order, so the choice
 * does not depend on input order), else null.
 */
export function partyName(
  key: string,
  parties: Pick<PartiesFile, 'names'>,
  labels: readonly PrintedPartyLabel[],
): PartyDisplayName | null {
  const named = Object.hasOwn(parties.names, key) ? parties.names[key] : undefined;
  if (named !== undefined) {
    return { name: named.name, source_url: named.source_url };
  }
  let best: PrintedPartyLabel | null = null;
  for (const printed of labels) {
    if (printed.key !== key || printed.label.trim() === '') {
      continue;
    }
    if (best === null || comparePrinted(printed, best) < 0) {
      best = printed;
    }
  }
  return best === null ? null : { name: best.label.trim(), source_url: best.source_url };
}

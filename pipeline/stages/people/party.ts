// The party resolver of the people stage (PIPE-party, D-944): one evidence item per source that
// states a person's party, resolved with PIPE-confidence (`keepSources`). Two items of one
// publisher family are one source (R1); a disagreement is kept in the proof and as a conflicts row.
// Pure: no clock, no I/O. Evidence, conflicts and labels carry party keys and ids, never a name.
import {
  PartySchema,
  SafeUrlSchema,
  nameKey,
  nameKeyReadings,
  parseName,
  text,
} from '@citizenrun/shared';
import type { BFiling, BPerson, BResult, FieldMetaRow } from '@citizenrun/shared';
import { z } from 'zod';
import { resolve } from '../../lib/confidence.ts';
import type { Evidence } from '../../lib/confidence.ts';
import type { ConflictRow } from '../../lib/conflicts.ts';
import { PARTY_LABEL_RANK, normaliseParty } from '../../lib/party.ts';
import type { PartyAliases, PrintedPartyLabel } from '../../lib/party.ts';
import { LEGISLATORS_URL } from '../../sources/congress.ts';
import { weballFile } from '../../sources/fec.ts';
import type { WeballRow } from '../../sources/fec.ts';
import type { ExecutivePerson } from '../../sources/openstates-executive.ts';
import type { MunicipalityPerson } from '../../sources/openstates-municipalities.ts';

/** The publishers whose statements of a party count as sources (A6). */
export type PartyFamily = 'unitedstates' | 'openstates' | 'fec' | 'results' | 'state';

export type PartyEvidence = {
  readonly family: PartyFamily;
  readonly partyKey: string;
  /** The label as the source printed it; null when the source gives a code or only a key. */
  readonly label: string | null;
  readonly sourceUrl: string;
  /** The row's id, column and value: never a person's name. */
  readonly quote: string;
  readonly checkedAt: string;
  /** ISO date the source speaks for (e.g. election date or filing date), when known. */
  readonly effectiveDate?: string;
  /** PARTY_LABEL_RANK of the source: filings, results, datasets. */
  readonly rank: number;
};

/** A certified result dated more than this many days before the holder's `since` is not evidence (A6). */
export const RESULT_SINCE_WINDOW_DAYS = 120;

const MS_PER_DAY = 86_400_000;

const OPENSTATES_TREE = 'https://github.com/openstates/people/tree/main/data';

function openstatesCsvUrl(state: string): string {
  return `https://data.openstates.org/people/current/${state.toLowerCase()}.csv`;
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function isHttps(url: string | null): url is string {
  return url !== null && SafeUrlSchema.safeParse(url).success;
}

function evidence(
  family: PartyFamily,
  partyKey: string | null,
  opts: {
    label: string | null;
    sourceUrl: string | null;
    quote: string;
    checkedAt: string;
    effectiveDate?: string;
    rank: number;
  },
): PartyEvidence | null {
  // A missing party is not a party (A6); a value without an https source is no evidence.
  if (partyKey === null || !PartySchema.safeParse(partyKey).success || !isHttps(opts.sourceUrl)) {
    return null;
  }
  return {
    family,
    partyKey,
    label: opts.label,
    sourceUrl: opts.sourceUrl,
    quote: opts.quote,
    checkedAt: opts.checkedAt,
    ...(opts.effectiveDate !== undefined ? { effectiveDate: opts.effectiveDate } : {}),
    rank: opts.rank,
  };
}

/**
 * Stage 2's party of a member of Congress (`unitedstates`) or a legislator from the Open States
 * CSV's `current_party` (`openstates`), as stage 2 normalised it; null for anyone else. `label` is
 * the congress-legislators `party` cell when the caller read it and it gives the same key.
 */
export function knownPartyEvidence(
  person: Pick<BPerson, 'source_key' | 'party' | 'origin'>,
  opts: { state: string; checkedAt: string; label: string | null; parties: PartyAliases },
): PartyEvidence | null {
  const key = person.party;
  if (key === null) {
    return null;
  }
  const datasets = person.origin.datasets;
  if (person.source_key.startsWith('bioguide:') && datasets.includes('congress-legislators')) {
    const id = person.source_key.slice('bioguide:'.length);
    const label =
      opts.label !== null && normaliseParty(opts.label, opts.parties) === key ? opts.label : null;
    return evidence('unitedstates', key, {
      label,
      sourceUrl: LEGISLATORS_URL,
      quote: `${id}, party ${label ?? key}`,
      checkedAt: opts.checkedAt,
      rank: PARTY_LABEL_RANK.datasets,
    });
  }
  if (person.source_key.startsWith('openstates:') && datasets.includes('openstates')) {
    const id = person.source_key.slice('openstates:'.length);
    return evidence('openstates', key, {
      label: null,
      sourceUrl: openstatesCsvUrl(opts.state),
      quote: `${id}, current_party ${key}`,
      checkedAt: opts.checkedAt,
      rank: PARTY_LABEL_RANK.datasets,
    });
  }
  return null;
}

/** The current `party` entry (no `end_date`) of an Open States legislator's person file. */
export function legislatorPartyEvidence(
  id: string,
  label: string,
  opts: { state: string; checkedAt: string; parties: PartyAliases },
): PartyEvidence | null {
  return evidence('openstates', normaliseParty(label, opts.parties), {
    label,
    sourceUrl: `${OPENSTATES_TREE}/${opts.state.toLowerCase()}/legislature`,
    quote: `${id}, party ${label}`,
    checkedAt: opts.checkedAt,
    rank: PARTY_LABEL_RANK.datasets,
  });
}

/** The current `party` entry of an Open States executive file. */
export function executivePartyEvidence(
  person: Pick<ExecutivePerson, 'id' | 'party'>,
  opts: { state: string; checkedAt: string; parties: PartyAliases },
): PartyEvidence | null {
  return officerPartyEvidence('executive', person, opts);
}

/** Only the current party explicitly declared in the matched municipality file. */
export function municipalPartyEvidence(
  person: Pick<MunicipalityPerson, 'id' | 'party'>,
  opts: { state: string; checkedAt: string; parties: PartyAliases },
): PartyEvidence | null {
  return officerPartyEvidence('municipalities', person, opts);
}

function officerPartyEvidence(
  folder: 'executive' | 'municipalities',
  person: { readonly id: string; readonly party: string | null },
  opts: { state: string; checkedAt: string; parties: PartyAliases },
): PartyEvidence | null {
  if (person.party === null) {
    return null;
  }
  return evidence('openstates', normaliseParty(person.party, opts.parties), {
    label: person.party,
    sourceUrl: `${OPENSTATES_TREE}/${opts.state.toLowerCase()}/${folder}`,
    quote: `${person.id}, party ${person.party}`,
    checkedAt: opts.checkedAt,
    rank: PARTY_LABEL_RANK.datasets,
  });
}

/**
 * The FEC `weball` rows of a member's candidate ids, in the newest cycle in which any of them has
 * a row (A6): `CAND_PTY_AFFILIATION` through the register's code aliases. A code is not a label.
 * `checkedAt` gives the time the cycle's file was last fetched.
 */
export function weballPartyEvidence(
  rows: readonly Pick<WeballRow, 'candId' | 'party' | 'cycle'>[],
  opts: { checkedAt: (cycle: number) => string; parties: PartyAliases },
): PartyEvidence[] {
  if (rows.length === 0) {
    return [];
  }
  const newest = Math.max(...rows.map((row) => row.cycle));
  const out: PartyEvidence[] = [];
  for (const row of rows) {
    if (row.cycle !== newest || row.party === null) {
      continue;
    }
    const item = evidence('fec', normaliseParty(row.party, opts.parties), {
      label: null,
      sourceUrl: weballFile(row.cycle).url,
      quote: `${row.candId}, CAND_PTY_AFFILIATION ${row.party}`,
      checkedAt: opts.checkedAt(row.cycle),
      rank: PARTY_LABEL_RANK.datasets,
    });
    if (item !== null) {
      out.push(item);
    }
  }
  return out;
}

/** MEDSL's files (Dataverse DOIs and its GitHub repository) are `results`; a state's export is `state`. */
export function resultFamily(sourceUrl: string): 'results' | 'state' {
  let url: URL;
  try {
    url = new URL(sourceUrl);
  } catch {
    return 'state';
  }
  const host = url.hostname.toLowerCase();
  if (host === 'doi.org' || host === 'dataverse.harvard.edu') {
    return 'results';
  }
  if (host === 'github.com' && url.pathname.toLowerCase().startsWith('/medsl/')) {
    return 'results';
  }
  return 'state';
}

/** One office the person holds and the day their holding began (null when not known). */
export type Holding = { readonly officeKey: string; readonly since: string | null };

/** One filings row with the printed labels of its source's snapshot and the snapshot's fetch time. */
export type FilingInput = {
  readonly row: BFiling;
  readonly labels: readonly string[];
  readonly checkedAt: string;
};

export type PartyEvidenceInput = {
  readonly person: Pick<BPerson, 'source_key' | 'first_name' | 'last_name' | 'party' | 'origin'>;
  readonly holdings: readonly Holding[];
  /** Stage 2's value (knownPartyEvidence), or null. */
  readonly knownPerson: PartyEvidence | null;
  /** The Open States legislator file's current party (legislatorPartyEvidence), or null. */
  readonly legislator: PartyEvidence | null;
  /** Executive and municipal files' current parties, from stage 9's holders. */
  readonly executive: readonly PartyEvidence[];
  /** The member's `weball` evidence (weballPartyEvidence). */
  readonly weball: readonly PartyEvidence[];
  /** The state's stage 7 results. */
  readonly results: readonly BResult[];
  /** The state's candidate-list rows. */
  readonly filings: readonly FilingInput[];
  readonly parties: PartyAliases;
};

export type PartyEvidenceCounts = {
  /** A holder whose office's newest certified general has winners, none with the holder's nameKey. */
  result_name_unmatched: number;
  /** A filing on the holder's office with the holder's family name but another nameKey. */
  filing_name_unmatched: number;
  /** A holder whose newest certified general is dated more than 120 days before `since`. */
  result_too_old: number;
  /** A holder with a certified general but no `since`, so its date cannot be checked. */
  result_since_unknown: number;
};

/** The name keys a candidate's name can be read as: a two-part surname with or without its hyphen. */
function candidateKeys(name: string): readonly string[] {
  return nameKeyReadings(parseName(name, 'auto'));
}

function daysBefore(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) - days * MS_PER_DAY)
    .toISOString()
    .slice(0, 10);
}

const ELECTING_RESULT_KINDS: ReadonlySet<BResult['kind']> = new Set([
  'general',
  'general_runoff',
  'special',
]);

function resultEvidence(
  personKey: string | null,
  holdings: readonly Holding[],
  results: readonly BResult[],
  counts: PartyEvidenceCounts,
): PartyEvidence[] {
  const out: PartyEvidence[] = [];
  for (const holding of holdings) {
    const rows = results.filter(
      (row) =>
        row.office_key === holding.officeKey &&
        ELECTING_RESULT_KINDS.has(row.kind) &&
        row.certified &&
        row.candidates !== null,
    );
    if (rows.length === 0) {
      continue;
    }
    if (holding.since === null) {
      counts.result_since_unknown += 1;
      continue;
    }
    const cutoff = daysBefore(holding.since, RESULT_SINCE_WINDOW_DAYS);
    const eligible = rows.filter((row) => row.election_date >= cutoff);
    if (eligible.length === 0) {
      counts.result_too_old += 1;
      continue;
    }
    const dates = [...new Set(eligible.map((row) => row.election_date))].sort((a, b) =>
      a > b ? -1 : a < b ? 1 : 0,
    );
    let winners = 0;
    let matched = 0;
    // Walk elections newest first (including runoffs and specials) and stop at the newest
    // election where this holder won, so staggered-board members match their own cohort.
    for (const date of dates) {
      for (const row of eligible.filter((r) => r.election_date === date)) {
        for (const candidate of row.candidates ?? []) {
          if (!candidate.winner) {
            continue;
          }
          winners += 1;
          // Only an exact nameKey counts: a near match is counted and dropped, never guessed.
          if (personKey === null || !candidateKeys(candidate.name).includes(personKey)) {
            continue;
          }
          matched += 1;
          if (row.source_url === null || row.checked_at === null) {
            continue;
          }
          const item = evidence(resultFamily(row.source_url), candidate.party, {
            label: null,
            sourceUrl: row.source_url,
            quote: `${row.source_key}, party ${candidate.party ?? ''}`,
            checkedAt: row.checked_at,
            effectiveDate: row.election_date,
            rank: PARTY_LABEL_RANK.results,
          });
          if (item !== null) {
            out.push(item);
          }
        }
      }
      if (matched > 0) break;
    }
    if (winners > 0 && matched === 0) {
      counts.result_name_unmatched += 1;
    }
  }
  return out;
}

/** The snapshot's printed label that normalises to `key`, first in code-point order; null when none does. */
export function printedLabel(
  key: string,
  labels: readonly string[],
  parties: PartyAliases,
): string | null {
  const matching = labels
    .map((label) => label.trim())
    .filter((label) => label !== '' && normaliseParty(label, parties) === key)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return matching[0] ?? null;
}

function filingEvidence(
  person: PartyEvidenceInput['person'],
  holdings: readonly Holding[],
  filings: readonly FilingInput[],
  parties: PartyAliases,
  counts: PartyEvidenceCounts,
): PartyEvidence[] {
  const offices = new Set(holdings.map((holding) => holding.officeKey));
  const personKey = nameKey(person.first_name, person.last_name);
  const familyKey = nameKey(null, person.last_name);
  const out: PartyEvidence[] = [];
  for (const { row, labels, checkedAt } of filings) {
    // The state's own candidate list only: the FEC's rows are not the election authority's list.
    if (
      row.source === 'fec' ||
      row.office_hint === null ||
      !offices.has(row.office_hint) ||
      row.raw.status === 'withdrawn'
    ) {
      continue;
    }
    const key = nameKey(row.raw.first_name, row.raw.last_name);
    if (personKey === null || key !== personKey) {
      if (familyKey !== null && nameKey(null, row.raw.last_name) === familyKey) {
        counts.filing_name_unmatched += 1;
      }
      continue;
    }
    const party = row.raw.party;
    if (party === null) {
      continue;
    }
    const label = printedLabel(party, labels, parties);
    const item = evidence('state', party, {
      label,
      sourceUrl: row.raw.source_url,
      quote: `${row.source}, party ${label ?? party}`,
      checkedAt,
      ...(row.raw.filed_on !== null ? { effectiveDate: row.raw.filed_on } : {}),
      rank: PARTY_LABEL_RANK.filings,
    });
    if (item !== null) {
      out.push(item);
    }
  }
  return out;
}

/** Every source's statement of the person's party (A6), with the unmatched counts. */
export function partyEvidence(input: PartyEvidenceInput): {
  evidence: PartyEvidence[];
  counts: PartyEvidenceCounts;
} {
  const counts: PartyEvidenceCounts = {
    result_name_unmatched: 0,
    filing_name_unmatched: 0,
    result_too_old: 0,
    result_since_unknown: 0,
  };
  const personKey = nameKey(input.person.first_name, input.person.last_name);
  const out: PartyEvidence[] = [
    ...(input.knownPerson === null ? [] : [input.knownPerson]),
    ...(input.legislator === null ? [] : [input.legislator]),
    ...input.executive,
    ...input.weball,
    ...resultEvidence(personKey, input.holdings, input.results, counts),
    ...filingEvidence(input.person, input.holdings, input.filings, input.parties, counts),
  ];
  return { evidence: out, counts };
}

/** Newest effective date (when both state one) then newest check, then rank, then URL. */
function preferred(a: PartyEvidence, b: PartyEvidence): number {
  if (
    a.effectiveDate !== undefined &&
    b.effectiveDate !== undefined &&
    a.effectiveDate !== b.effectiveDate
  ) {
    return a.effectiveDate > b.effectiveDate ? -1 : 1;
  }
  return (
    Date.parse(b.checkedAt) - Date.parse(a.checkedAt) ||
    a.rank - b.rank ||
    byteOrder(a.sourceUrl, b.sourceUrl) ||
    byteOrder(a.quote, b.quote)
  );
}

/**
 * Two items of one family and one value are one source (R1): only the preferred one is kept, so
 * PIPE-confidence counts each publisher once whatever URLs its files have.
 */
export function onePerFamily(evidence: readonly PartyEvidence[]): PartyEvidence[] {
  const best = new Map<string, PartyEvidence>();
  for (const item of evidence) {
    const key = `${item.family}\u0000${item.partyKey}`;
    const kept = best.get(key);
    if (kept === undefined || preferred(item, kept) < 0) {
      best.set(key, item);
    }
  }
  return [...best.values()].sort(
    (a, b) => byteOrder(a.family, b.family) || byteOrder(a.partyKey, b.partyKey),
  );
}

/**
 * The person's party (PIPE-confidence with `keepSources`): the winning key, its proof, and a
 * conflicts row when another family states another party. No evidence gives no value, and the
 * caller keeps the person's party as it was.
 */
export function resolveParty(
  personKey: string,
  evidence: readonly PartyEvidence[],
  now: Date,
): { party: string | null; meta: FieldMetaRow | null; conflict: ConflictRow | null } {
  const deduped = onePerFamily(evidence);
  if (deduped.length === 0) {
    return { party: null, meta: null, conflict: null };
  }
  // When every item carries an explicit effective date (e.g. election date or filing date) and
  // one party speaks for a strictly newer date than all competing parties, prefer the newer
  // effective date even if an older result was re-fetched more recently.
  const allDated = deduped.every((item) => item.effectiveDate !== undefined);
  const byParty = new Map<string, PartyEvidence[]>();
  for (const item of deduped) {
    const list = byParty.get(item.partyKey) ?? [];
    list.push(item);
    byParty.set(item.partyKey, list);
  }
  if (allDated && byParty.size > 1) {
    let bestParty: string | null = null;
    let bestDate = '';
    let tied = false;
    for (const [partyKey, group] of byParty) {
      const maxDate = group.reduce(
        (max, item) => ((item.effectiveDate ?? '') > max ? (item.effectiveDate ?? '') : max),
        '',
      );
      if (maxDate > bestDate) {
        bestDate = maxDate;
        bestParty = partyKey;
        tied = false;
      } else if (maxDate === bestDate) {
        tied = true;
      }
    }
    if (!tied && bestParty !== null) {
      const winners = (byParty.get(bestParty) ?? []).sort(preferred);
      const primary = winners[0];
      const others = deduped
        .filter((item) => item.partyKey !== bestParty)
        .map((item) => ({
          value: item.partyKey,
          source_url: item.sourceUrl,
          quote: item.quote,
          checked_at: item.checkedAt,
        }));
      if (primary !== undefined) {
        const second = winners.find((item) => item.sourceUrl !== primary.sourceUrl);
        const meta: FieldMetaRow = {
          source_url: primary.sourceUrl,
          quote: primary.quote,
          confidence: second !== undefined ? 'high' : 'medium',
          checked_at: primary.checkedAt,
          ...(second !== undefined ? { second_source_url: second.sourceUrl } : {}),
          ...(others.length > 0 ? { conflict: others } : {}),
        };
        const conflict: ConflictRow | null =
          others.length === 0
            ? null
            : {
                table: 'people',
                row_key: personKey,
                field: 'party',
                chosen: {
                  value: bestParty,
                  source_url: meta.source_url,
                  checked_at: meta.checked_at,
                },
                others,
              };
        return { party: bestParty, meta, conflict };
      }
    }
  }
  const items: Evidence[] = deduped.map((item) => ({
    kind: 'dataset',
    value: item.partyKey,
    source_url: item.sourceUrl,
    quote: item.quote,
    rule_citation: null,
    checked_at: item.checkedAt,
  }));
  const resolved = resolve('party', items, now, { keepSources: true });
  const party = typeof resolved.value === 'string' ? resolved.value : null;
  const meta = resolved.meta;
  if (party === null || meta === null) {
    return { party: null, meta: null, conflict: null };
  }
  const others = meta.conflict ?? [];
  const conflict: ConflictRow | null =
    others.length === 0
      ? null
      : {
          table: 'people',
          row_key: personKey,
          field: 'party',
          chosen: { value: party, source_url: meta.source_url, checked_at: meta.checked_at },
          others: others.map((other) => ({
            value: other.value,
            source_url: other.source_url,
            quote: other.quote,
            checked_at: other.checked_at,
          })),
        };
  return { party, meta, conflict };
}

/** One `party_labels` row (A5): a label as a source printed it, with its key and the source's rank. */
export const PartyLabelRowSchema = z.strictObject({
  key: PartySchema,
  label: text(200),
  source_url: SafeUrlSchema.nullable(),
  rank: z.int().min(0).max(2),
});
export type PartyLabelRow = z.infer<typeof PartyLabelRowSchema>;

/**
 * The state's printed labels: every evidence item's label and every label of each candidate list's
 * snapshot (rank filings) that normalises to a key, deduplicated and sorted.
 */
export function partyLabelRows(
  evidence: readonly PartyEvidence[],
  snapshots: readonly { readonly url: string; readonly labels: readonly string[] }[],
  parties: PartyAliases,
): PartyLabelRow[] {
  const rows = new Map<string, PrintedPartyLabel>();
  const add = (row: PrintedPartyLabel) => {
    const label = row.label.trim();
    if (label === '' || label.length > 200) {
      return;
    }
    const clean = { ...row, label };
    rows.set(JSON.stringify([clean.key, clean.label, clean.source_url, clean.rank]), clean);
  };
  for (const item of evidence) {
    if (item.label !== null) {
      add({ key: item.partyKey, label: item.label, source_url: item.sourceUrl, rank: item.rank });
    }
  }
  for (const snapshot of snapshots) {
    const url = isHttps(snapshot.url) ? snapshot.url : null;
    for (const label of snapshot.labels) {
      const key = normaliseParty(label, parties);
      if (key !== null && PartySchema.safeParse(key).success) {
        add({ key, label, source_url: url, rank: PARTY_LABEL_RANK.filings });
      }
    }
  }
  return [...rows.values()]
    .sort(
      (a, b) =>
        byteOrder(a.key, b.key) ||
        a.rank - b.rank ||
        byteOrder(a.label, b.label) ||
        byteOrder(a.source_url ?? '', b.source_url ?? ''),
    )
    .map((row) => PartyLabelRowSchema.parse(row));
}

/** The people's party counts (A5 step 3's first four). */
export function partyCounts(people: readonly Pick<BPerson, 'party' | 'field_meta'>[]): {
  party_known: number;
  party_two_sources: number;
  party_conflict: number;
  party_unknown: number;
} {
  const counts = { party_known: 0, party_two_sources: 0, party_conflict: 0, party_unknown: 0 };
  for (const person of people) {
    if (person.party === null) {
      counts.party_unknown += 1;
      continue;
    }
    counts.party_known += 1;
    const meta = person.field_meta?.party;
    if (meta?.second_source_url !== undefined) counts.party_two_sources += 1;
    if (meta?.conflict !== undefined && meta.conflict.length > 0) counts.party_conflict += 1;
  }
  return counts;
}

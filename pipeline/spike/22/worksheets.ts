// The owner's worksheets (PIPE-spike-labels step 6): `labels.csv`, 100 labels with a direction
// drawn from different measures, and `lines.csv`, 30 rendered person-and-family lines with their
// evidence. Every label is treated as audited and the body as passed, for the spike only; nothing
// of it is written anywhere but the run's report folder.
import { countClaim, familyLines, notCountedReason, sideRule } from '@citizenrun/shared/record';
import type { CountedVote, FamilyLinesInput } from '@citizenrun/shared/record';
import type { StoredLabel } from '../../records/label-collect.ts';
import { toCountabilityRollCall } from '../../records/select.ts';
import type { RollCallFacts } from '../../records/select.ts';
import { SPIKE_BODY_NAMES, renderEnglish } from './english.ts';
import { SPIKE_SEEDS, byKey, seededShuffle } from './random.ts';
import type { VersionRow } from './resolver.ts';

/** One RFC 4180 field: quoted when it holds a comma, a quote or a line break. */
function field(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** RFC 4180 text: a header line, then the rows; `\n` line ends. */
export function csvText(header: readonly string[], rows: readonly (readonly string[])[]): string {
  return [header, ...rows].map((row) => `${row.map(field).join(',')}\n`).join('');
}

// --- labels.csv ----------------------------------------------------------------------------

export const LABEL_COLUMNS = [
  'draw',
  'n',
  'group',
  'measure_key',
  'version_key',
  'identifier',
  'text_basis',
  'text_sha256',
  'text_url',
  'issue',
  'family',
  'country',
  'yes_means',
  'clean_or_mixed',
  'quote',
  'verdict',
  'rule',
] as const;

export const LABELS_PER_GROUP = 50;

type LabelItem = { version: VersionRow; textSha256: string; label: StoredLabel };

function directed(
  combined: ReadonlyMap<string, readonly StoredLabel[]>,
  versions: readonly VersionRow[],
  group: VersionRow['group'],
): LabelItem[] {
  const items: LabelItem[] = [];
  for (const version of versions.filter((v) => v.group === group)) {
    for (const part of version.parts) {
      for (const label of combined.get(part.text_sha256) ?? []) {
        if (label.yesMeans !== null) items.push({ version, textSha256: part.text_sha256, label });
      }
    }
  }
  return items.sort(
    (a, b) =>
      byKey(a.version.version_key, b.version.version_key) ||
      byKey(a.label.family, b.label.family) ||
      byKey(a.textSha256, b.textSha256),
  );
}

/**
 * The label worksheet of draw `draw`: 50 Congress and 50 Washington labels with a direction,
 * each from a different measure; a pool with fewer measures gives all of them and the other
 * pool the rest. The rows carry measure fields only: no person, party, vote or tally.
 */
export function labelsCsv(
  draw: number,
  combined: ReadonlyMap<string, readonly StoredLabel[]>,
  versions: readonly VersionRow[],
): { csv: string; split: { congress: number; washington: number } } {
  const seed = SPIKE_SEEDS.labelWorksheet(draw);
  const pools = {
    congress: seededShuffle(directed(combined, versions, 'congress'), seed),
    washington: seededShuffle(directed(combined, versions, 'washington'), seed),
  };
  const taken = new Set<string>();
  const picked: LabelItem[] = [];
  const take = (pool: readonly LabelItem[], want: number) => {
    let n = 0;
    for (const item of pool) {
      if (n >= want) break;
      if (taken.has(item.version.measure_key)) continue;
      taken.add(item.version.measure_key);
      picked.push(item);
      n += 1;
    }
    return n;
  };
  const congress = take(pools.congress, LABELS_PER_GROUP);
  const washington = take(pools.washington, LABELS_PER_GROUP);
  // A short pool is filled from the other.
  const extraCongress = take(pools.congress, LABELS_PER_GROUP - washington);
  const extraWashington = take(pools.washington, LABELS_PER_GROUP - congress);
  const rows = picked.map((item, i) => [
    String(draw),
    String(i + 1),
    item.version.group,
    item.version.measure_key,
    item.version.version_key,
    item.version.identifier,
    item.version.basis,
    item.textSha256,
    item.version.text_url,
    item.label.issue,
    item.label.family,
    item.label.country ?? '',
    item.label.yesMeans ?? '',
    item.label.mixed ? 'mixed' : 'clean',
    item.label.quote,
    '',
    '',
  ]);
  return {
    csv: csvText(LABEL_COLUMNS, rows),
    split: { congress: congress + extraCongress, washington: washington + extraWashington },
  };
}

// --- lines.csv -----------------------------------------------------------------------------

export const LINE_COLUMNS = [
  'draw',
  'n',
  'person_key',
  'body',
  'family',
  'sentences',
  'side_rule',
  'evidence',
  'verdict',
  'rule',
] as const;

export const LINES_DRAWN = 30;

export type MemberVote = {
  readonly personKey: string;
  readonly option: 'yes' | 'no' | 'present' | 'not_voting';
};

export type Evidence = {
  readonly rollCallKey: string;
  readonly vote: 'yes' | 'no';
  readonly versionKey: string;
};

export type LineClaim = {
  readonly personKey: string;
  readonly body: string;
  readonly family: string;
  readonly input: FamilyLinesInput;
  readonly evidence: readonly Evidence[];
};

/** A version's direction per family over its parts; a family whose parts disagree has none. */
function familyDirections(
  version: VersionRow,
  combined: ReadonlyMap<string, readonly StoredLabel[]>,
): Map<string, StoredLabel> {
  const out = new Map<string, StoredLabel>();
  const conflict = new Set<string>();
  for (const part of version.parts) {
    for (const label of combined.get(part.text_sha256) ?? []) {
      if (label.yesMeans === null) continue;
      const known = out.get(label.family);
      if (known !== undefined && known.yesMeans !== label.yesMeans) conflict.add(label.family);
      if (known === undefined || label.mixed) out.set(label.family, label);
    }
  }
  for (const family of conflict) out.delete(family);
  return out;
}

function familiesOf(
  version: VersionRow,
  combined: ReadonlyMap<string, readonly StoredLabel[]>,
): Set<string> {
  return new Set(
    version.parts.flatMap((p) => (combined.get(p.text_sha256) ?? []).map((l) => l.family)),
  );
}

/**
 * Claims over the Congress votes of the listed Congress versions: per person, body and family,
 * the counted votes (`notCountedReason` null with the label audited and the body passed), the
 * absences on counted-eligible roll calls, and the related rows; then L-record-lines.
 */
export function buildClaims(input: {
  facts: readonly RollCallFacts[];
  versions: readonly VersionRow[];
  combined: ReadonlyMap<string, readonly StoredLabel[]>;
  memberVotes: ReadonlyMap<string, readonly MemberVote[]>;
  phrases: ReadonlyMap<string, { effect: string; reverse: string; outcome: string }>;
}): LineClaim[] {
  type Acc = {
    body: string;
    family: string;
    person: string;
    votes: Map<string, { v: CountedVote; e: Evidence }>;
    notVoting: number;
    related: number;
  };
  const acc = new Map<string, Acc>();
  const at = (person: string, body: string, family: string): Acc => {
    const key = `${person}|${body}|${family}`;
    let found = acc.get(key);
    if (found === undefined) {
      found = { body, family, person, votes: new Map(), notVoting: 0, related: 0 };
      acc.set(key, found);
    }
    return found;
  };
  const congress = input.versions.filter((v) => v.group === 'congress');
  const labelledFamilies = new Map<string, Set<string>>();
  for (const v of congress) {
    const set = labelledFamilies.get(v.measure_key) ?? new Set<string>();
    for (const family of familiesOf(v, input.combined)) set.add(family);
    labelledFamilies.set(v.measure_key, set);
  }
  // Related rows: every member row on a roll call of a measure labelled to the family.
  for (const f of input.facts) {
    if (f.measureKey === null || !(f.body in SPIKE_BODY_NAMES)) continue;
    for (const family of labelledFamilies.get(f.measureKey) ?? []) {
      for (const mv of input.memberVotes.get(f.key) ?? [])
        at(mv.personKey, f.body, family).related += 1;
    }
  }
  for (const version of congress) {
    const directions = familyDirections(version, input.combined);
    if (directions.size === 0) continue;
    const binding = ![...version.parts].some((p) =>
      (input.combined.get(p.text_sha256) ?? []).some((l) => l.labelReason === 'non_binding'),
    );
    const tied = input.facts.filter(
      (f) => f.measureKey === version.measure_key && f.versionCode === version.version_code,
    );
    for (const f of tied) {
      for (const [family, label] of directions) {
        const yesMeans = label.yesMeans;
        if (yesMeans === null) continue;
        const reason = notCountedReason(
          {
            rollCall: toCountabilityRollCall(f, binding),
            label: {
              status: 'audited',
              yesMeans,
              clean: label.mixed ? 'mixed' : 'clean',
              textBasis: version.basis,
            },
            body: { auditStatus: 'passed' },
          },
          true,
        );
        if (reason !== null) continue;
        for (const mv of input.memberVotes.get(f.key) ?? []) {
          const claim = at(mv.personKey, f.body, family);
          if (mv.option !== 'yes' && mv.option !== 'no') {
            claim.notVoting += 1;
            continue;
          }
          const known = claim.votes.get(version.measure_key);
          // One vote per measure: the latest deciding vote stands.
          if (known !== undefined && known.v.date >= f.date) continue;
          claim.votes.set(version.measure_key, {
            v: {
              rollCallKey: f.key,
              measureKey: version.measure_key,
              date: f.date,
              vote: mv.option,
              yesMeans,
              fastTrack: f.kind === 'fast_track',
              bodyPassed: f.bodyPassed,
            },
            e: { rollCallKey: f.key, vote: mv.option, versionKey: version.version_key },
          });
        }
      }
    }
  }
  const claims: LineClaim[] = [];
  for (const a of acc.values()) {
    const phrases = input.phrases.get(a.family);
    const bodyName = SPIKE_BODY_NAMES[a.body];
    if (phrases === undefined || bodyName === undefined) continue;
    const entries = [...a.votes.values()].sort((x, y) => byKey(x.v.rollCallKey, y.v.rollCallKey));
    claims.push({
      personKey: a.person,
      body: a.body,
      family: a.family,
      input: {
        kind: 'votes',
        counts: countClaim(
          entries.map((x) => x.v),
          'votes',
        ),
        notVoting: a.notVoting,
        relatedRows: a.related,
        phrases,
        bodyName,
        priorOffice: null,
      },
      evidence: entries.map((x) => x.e),
    });
  }
  return claims;
}

/** The rendered sentences of a claim: every line of L-record-lines in English, joined by a space. */
export function claimSentences(claim: LineClaim): { sentences: string; sideRule: string } {
  const rule = sideRule(claim.input);
  return {
    sentences: familyLines(claim.input).map(renderEnglish).join(' '),
    sideRule: rule === null ? '' : renderEnglish(rule),
  };
}

/** The line worksheet of draw `draw`: 30 claims with a counted vote, drawn by person, body and family. */
export function linesCsv(
  draw: number,
  claims: readonly LineClaim[],
): { csv: string; pool: number } {
  const pool = claims
    .filter((c) => c.input.counts.mCounted >= 1)
    .sort(
      (a, b) =>
        byKey(a.personKey, b.personKey) || byKey(a.body, b.body) || byKey(a.family, b.family),
    );
  const drawn = seededShuffle(pool, SPIKE_SEEDS.lineWorksheet(draw)).slice(0, LINES_DRAWN);
  const rows = drawn.map((claim, i) => {
    const { sentences, sideRule: rule } = claimSentences(claim);
    return [
      String(draw),
      String(i + 1),
      claim.personKey,
      claim.body,
      claim.family,
      sentences,
      rule,
      claim.evidence.map((e) => `${e.rollCallKey} ${e.vote} ${e.versionKey}`).join(';'),
      '',
      '',
    ];
  });
  return { csv: csvText(LINE_COLUMNS, rows), pool: pool.length };
}

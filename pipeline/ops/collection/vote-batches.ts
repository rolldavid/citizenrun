// One review packet can serve many individual vote lines. It cannot substitute for an
// official source or change any vote, tag, audit decision or public scoring rule.
import { createHash } from 'node:crypto';
import { IsoDateSchema } from '@citizenrun/shared';
import { BodyKeySchema } from '@citizenrun/shared/kinds';
import type { BRollCall } from '@citizenrun/shared/kinds';
import { z } from 'zod';
import { addRouting, emptyRouting } from './vote-routing.ts';
import type { VoteRouting } from './vote-routing.ts';

const reasons = ['unknownMotion', 'needVersion', 'changedText', 'needTopic', 'needAudit'] as const;
type Reason = (typeof reasons)[number];

export type WorkCall = Pick<
  BRollCall,
  'source_key' | 'body_key' | 'measure_key' | 'version_key' | 'vote_date'
> &
  Partial<Pick<BRollCall, 'session' | 'motion_text'>>;

const hex = z.string().regex(/^[0-9a-f]{64}$/u);
const Batch = z
  .strictObject({
    body: BodyKeySchema,
    reason: z.enum(reasons),
    key: hex,
    sample: hex,
    first: IsoDateSchema,
    last: IsoDateSchema,
    calls: z.int().positive(),
    choices: z.int().positive(),
  })
  .refine((r) => r.first <= r.last && r.calls <= r.choices);
type Packet = z.infer<typeof Batch>;
export const VoteBatchesSchema = z
  .strictObject({
    schema: z.literal(1),
    day: IsoDateSchema,
    full: z.string().regex(/^\d{8}T\d{6}Z-full$/u),
    records: z.string().regex(/^\d{8}T\d{6}Z-records$/u),
    packets: z.array(Batch),
  })
  .refine(
    (r) =>
      r.packets.every((p) => p.last <= r.day) &&
      new Set(r.packets.map((p) => p.key)).size === r.packets.length,
  );
export type VoteBatches = z.infer<typeof VoteBatchesSchema>;

export function voteBatchPath(report: Pick<VoteBatches, 'day' | 'full' | 'records'>) {
  return (
    'reports/collection/v1/vote-work/' +
    report.day +
    '/' +
    report.full +
    '_' +
    report.records +
    '.json'
  );
}

const digest = (s: string) => createHash('sha256').update(s).digest('hex');

/**
 * Resolve against the pinned manifest only. Group identical motion text inside a
 * chamber and session. Look up the whole bill history once for missing or changed
 * versions, but resolve each call at its own date. Match labels on the exact text.
 * Never group different bodies, sessions or kinds of review. A sample key identifies
 * one roll call for inspection, never a representative vote by any officeholder.
 */
export function voteBatchKey(r: WorkCall, reason: Reason) {
  const base = [reason, r.body_key, r.session];
  if (!r.session?.trim()) return digest(JSON.stringify([...base, 'roll', r.source_key]));
  switch (reason) {
    case 'unknownMotion': {
      const text = r.motion_text?.normalize('NFC').trim();
      return digest(
        JSON.stringify(text ? [...base, 'motion', text] : [...base, 'roll', r.source_key]),
      );
    }
    case 'needVersion':
    case 'changedText':
      return digest(JSON.stringify([...base, 'history', r.measure_key]));
    case 'needTopic':
    case 'needAudit':
      if (!r.version_key) throw Error('An issue packet requires the exact text version');
      return digest(JSON.stringify([...base, 'text', r.measure_key, r.version_key]));
  }
}

function actionable(route: keyof VoteRouting): route is Reason {
  return reasons.some((r) => r === route);
}

/** Create one counter per eligible call. Count only after the assignment, date and option checks. */
export function voteBatches() {
  const packets = new Map<string, Packet>();
  function register(r: WorkCall, route: keyof VoteRouting) {
    if (!actionable(route)) return undefined;
    const key = voteBatchKey(r, route);
    const sample = digest(r.source_key);
    const day = r.vote_date;
    const body = r.body_key;
    let packet: Packet | undefined;
    return () => {
      if (!packet) {
        packet = packets.get(key) ?? {
          body,
          reason: route,
          key,
          sample,
          first: day,
          last: day,
          calls: 0,
          choices: 0,
        };
        if (day < packet.first) packet.first = day;
        if (day > packet.last) packet.last = day;
        if (sample < packet.sample) packet.sample = sample;
        packet.calls++;
        packets.set(key, packet);
      }
      packet.choices++;
    };
  }
  function rows() {
    return Array.from(packets.values(), (p) => ({ ...p })).sort(
      (a, b) => b.choices - a.choices || b.calls - a.calls || a.key.localeCompare(b.key),
    );
  }
  return { register, rows };
}

/** A partial roll call scan must not become a new work queue. */
export function checkBatches(
  report: VoteBatches,
  assignments: Iterable<{ votes?: readonly { routing: VoteRouting }[] | undefined }>,
) {
  const totals = emptyRouting();
  for (const row of assignments)
    for (const group of row.votes ?? []) addRouting(totals, group.routing);
  for (const p of report.packets) totals[p.reason] -= p.choices;
  for (const reason of reasons)
    if (totals[reason] !== 0) throw Error('Roll call totals disagree for ' + reason);
}

export function batchSummary(report: VoteBatches) {
  const lines = [
    '',
    '### Shared roll call reviews',
    '',
    'Each packet identifies one lookup. Recheck every affected vote independently.',
    '',
    '| Evidence | Packets | Distinct calls | Yes or no entries |',
    '|---|---:|---:|---:|',
  ];
  const labels: Record<Reason, string> = {
    unknownMotion: 'Motion wording',
    needVersion: 'Bill history',
    changedText: 'Earlier text',
    needTopic: 'Version topic',
    needAudit: 'Topic review',
  };
  for (const reason of reasons) {
    const rows = report.packets.filter((r) => r.reason === reason);
    const counts = [
      rows.length,
      rows.reduce((s, p) => s + p.calls, 0),
      rows.reduce((s, p) => s + p.choices, 0),
    ];
    lines.push(
      '| ' +
        labels[reason] +
        ' | ' +
        counts.map((n) => n.toLocaleString('en-US')).join(' | ') +
        ' |',
    );
  }
  return lines.join('\n');
}

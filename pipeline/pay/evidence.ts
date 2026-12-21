// A published rate must match the office selected by expansion and a direct
// source input. No amounts, titles, URLs or quotes are written to this file.
import { createHash } from 'node:crypto';
import { IsoInstantSchema, SlugSchema } from '@citizenrun/shared';
import { z } from 'zod';
import type { DataBucket } from '../lib/bucket.ts';
import { readStageMeta, type StageMeta } from '../lib/runner.ts';
import { citedNodes } from '../templates/cited.ts';
import type { TemplateOutput } from '../templates/output.ts';
import { cachedPayInForce } from './appropriations.ts';
import { registerPayInForce } from './county-period.ts';
import { PAY_FILES, type PayRegisterRow, type StatutePayRow } from './schema.ts';

export const PAY_EVIDENCE_FILE = 'office_pay_checks';
const digest = z.string().regex(/^[0-9a-f]{64}$/u);
export const PayReceipt = z.strictObject({
  office: SlugSchema,
  from: z.enum(['template', 'statute', 'register']),
  checked: IsoInstantSchema,
  input: digest,
  digest,
});
type Receipt = z.infer<typeof PayReceipt>;
type Source = Receipt['from'];
type Stamp = { sha: string; finished: string };
type Inputs = Partial<Record<Source, Stamp>>;

function stamp(meta: StageMeta | null, key: string): Stamp | undefined {
  if (!meta?.checks.length || meta.checks.some((check) => !check.passed)) return;
  if (new Set(meta.checks.map((c) => c.name)).size !== meta.checks.length) return;
  const parts = meta.files.filter((file) => file.name === key);
  const f = parts[0];
  if (parts.length !== 1 || !f?.rows) return;
  return { sha: f.sha256, finished: meta.finished_at };
}

// Read before resolving the fields. If a writer replaces an input in the
// meantime, the publication scan cannot match this digest to the new source.
export async function payStamps(bucket: DataBucket, state: string, knownOnly = false) {
  const [templates, pay] = await Promise.all([
    readStageMeta(bucket, 's03-templates', state),
    knownOnly ? null : readStageMeta(bucket, 's03-pay', state),
  ]);
  const result: Inputs = {};
  const files = {
    template: stamp(templates, 'template'),
    register: stamp(pay, PAY_FILES.register),
    statute: stamp(pay, PAY_FILES.statute),
  };
  for (const k of ['template', 'register', 'statute'] as const) {
    const s = files[k];
    if (s) result[k] = s;
  }
  return result;
}

type Proof = {
  source_url?: string | null | undefined;
  checked_at?: string | null | undefined;
  quote?: string | null | undefined;
  rule_citation?: string | null | undefined;
  confidence?: string | undefined;
  conflict?: unknown;
  derived?: unknown;
  second_source_url?: unknown;
};
type PayOffice = {
  slug: string;
  jurisdiction_key: string;
  district_key?: string | null | undefined;
  office_type_id: string;
  title?: string | undefined;
  seats: number;
  placeholder: boolean;
  pay_kind: string | null;
  pay_amount_cents: number | null;
  pay_period: string | null;
  pay_annual_cents: number | null;
  field_meta?: Readonly<Record<string, Proof | null | undefined>> | null | undefined;
};
type Rate = { kind: string; amount_cents: number; period: string };

function hash(parts: unknown[]) {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

function rateKey(rate: Rate, url: string, quote: string, checked: string) {
  return hash([rate.kind, rate.amount_cents, rate.period, url, quote, checked]);
}

function proofKey(p: Proof | undefined | null) {
  if (
    !p?.source_url?.startsWith('https://') ||
    !p.quote?.trim() ||
    !p.checked_at ||
    (p.confidence !== 'medium' && p.confidence !== 'high') ||
    p.derived !== undefined ||
    p.conflict !== undefined ||
    p.second_source_url !== undefined
  )
    return;
  return hash([p.source_url, p.quote, p.checked_at, p.rule_citation, p.confidence]);
}

/** The rate as stated, independently projected from the full edition. A
 * maximum, range, historical payment or missing amount never proves zero. */
export function payClaim(o: PayOffice, day: string) {
  const {
    pay_kind: kind,
    pay_amount_cents: amount,
    pay_period: period,
    pay_annual_cents: annual,
  } = o;
  if (
    o.placeholder ||
    !o.district_key ||
    !o.title ||
    !kind ||
    amount === null ||
    !period ||
    !['salary', 'stipend', 'per_meeting', 'none'].includes(kind) ||
    !['year', 'month', 'meeting', 'day'].includes(period) ||
    !Number.isSafeInteger(amount) ||
    (kind === 'none' ? amount !== 0 : amount <= 0) ||
    annual !== (period === 'year' ? amount : period === 'month' ? amount * 12 : null)
  )
    return;
  const m = o.field_meta,
    p = m?.['pay_kind'];
  if (
    !m ||
    !p?.source_url ||
    !p.quote ||
    !p.checked_at ||
    !IsoInstantSchema.safeParse(p.checked_at).success
  )
    return;
  const key = proofKey(p);
  if (
    !key ||
    key !== proofKey(m['pay_amount_cents']) ||
    key !== proofKey(m['pay_period']) ||
    (annual !== null && key !== proofKey(m['pay_annual_cents']))
  )
    return;
  if (
    !cachedPayInForce(
      { source_url: p.source_url, quote: p.quote, rule_citation: p.rule_citation ?? undefined },
      day,
      annual,
      o.office_type_id,
    )
  )
    return;
  const checked = p.checked_at;
  const rate = rateKey({ kind, amount_cents: amount, period }, p.source_url, p.quote, checked);
  return {
    checked,
    office: o.slug,
    type: o.office_type_id,
    unit: o.jurisdiction_key,
    seats: o.seats,
    district: o.district_key,
    unpaid: kind === 'none',
    rate,
    digest: hash([
      o.slug,
      o.title,
      o.jurisdiction_key,
      o.district_key,
      o.office_type_id,
      o.seats,
      rate,
      annual,
      key,
    ]),
  };
}
export type PayClaim = NonNullable<ReturnType<typeof payClaim>>;

const rateNode = z.object({
  kind: z.string(),
  amount_cents: z.int(),
  period: z.string(),
});
function valueAt(root: unknown, path: string) {
  let node = root;
  for (const key of path.split('.')) {
    if (typeof node !== 'object' || node === null || !Object.hasOwn(node, key)) return;
    node = (node as Record<string, unknown>)[key];
  }
  return node;
}

type PayRows = { register: readonly PayRegisterRow[]; statute: readonly StatutePayRow[] };
export function payReceipts(
  state: string,
  now: Date,
  offices: readonly PayOffice[],
  inputs: Inputs,
  template: TemplateOutput | null,
  pay?: PayRows,
): Receipt[] {
  const day = now.toISOString().slice(0, 10);
  const authority = new Map<string, Source | null>();
  function index(from: Source, signature: string, type: string, unit = '') {
    const k = hash([signature, type, unit]);
    authority.set(k, authority.has(k) ? null : from);
  }
  if (template?.state === state && inputs.template) {
    for (const { path, node } of citedNodes(template.template)) {
      if (!/\.(?:next_)?pay$/u.test(path)) continue;
      const mark = template.grounded[path];
      if (!mark?.grounded || mark.reason !== 'grounded' || !mark.checked_at || !mark.text_sha256)
        continue;
      const rate = rateNode.safeParse(valueAt(template.template, path));
      const parent = valueAt(template.template, path.slice(0, path.lastIndexOf('.')));
      const scope = z.object({ office_type: z.string() }).safeParse(parent);
      if (!rate.success || !scope.success) continue;
      const k = rateKey(rate.data, node.source_url, node.quote, mark.checked_at);
      index('template', k, scope.data.office_type);
    }
  }
  for (const row of pay?.statute ?? []) {
    const mark = row.grounded.pay;
    if (row.state !== state || !row.pay || !mark?.grounded || mark.reason !== 'grounded') continue;
    const k = rateKey(row.pay, row.pay.source_url, row.pay.quote, mark.checked_at);
    for (const type of row.office_types) index('statute', k, type);
  }
  for (const row of pay?.register ?? []) {
    // Past payroll years can remain in the historical series without satisfying
    // today's request. Annual surveys also have independent validity windows.
    if (!row.pay || row.year !== now.getUTCFullYear() || !registerPayInForce(row, day)) continue;
    const k = rateKey(row.pay, row.source_url, row.quote, row.checked_at);
    index('register', k, row.office_type_id, row.jurisdiction_key);
  }
  const result: Receipt[] = [];
  for (const office of offices) {
    const claim = payClaim(office, day);
    if (!claim) continue;
    const { checked, rate } = claim;
    const generic = authority.get(hash([rate, office.office_type_id, '']));
    const local = authority.get(hash([rate, office.office_type_id, office.jurisdiction_key]));
    if (generic === null || local === null || (generic && local)) continue;
    const from = local ?? generic;
    const source = from && inputs[from];
    if (!source || Date.parse(checked) > Math.min(Date.parse(source.finished), now.getTime()))
      continue;
    result.push({ office: office.slug, from, checked, input: source.sha, digest: claim.digest });
  }
  return result;
}

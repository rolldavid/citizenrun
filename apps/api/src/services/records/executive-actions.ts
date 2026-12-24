import type { Db, Tx } from '@citizenrun/db';
import {
  activeHoldsFor,
  activeOverridesFor,
  executiveOffice,
  officeExecutiveActions,
  personExecutiveActions,
  personExecutiveSummary,
} from '@citizenrun/db/records';
import type { ExecutiveActionListRow, ExecutiveActionsQuery } from '@citizenrun/db/records';
import {
  AGREEMENT_287G_MODELS,
  displayPersonName,
  EXECUTIVE_ACTION_KINDS,
  EXECUTIVE_HOLDER_BASES,
} from '@citizenrun/shared';
import type {
  Agreement287gModel,
  ExecutiveActionKind,
  ExecutiveActionRow,
  ExecutiveHolderBasis,
  Page,
  PersonExecutive,
  RenderedLine,
} from '@citizenrun/shared';
import { line, recordShownForScope } from '@citizenrun/shared/record';
import type { RecordContext } from '@citizenrun/shared/record';
import { z } from 'zod';
import { decodeCursor, encodeCursor } from '../../lib/cursor.ts';
import { resolvePerson } from '../people/resolve-person.ts';

// A person's or an office's executive actions (E-REC-12, E-REC-13): facts with their source, newest
// first then by key, behind `records_on` and each action's scope rule, each with its sentence. The
// Record section's executive block (E-REC-01) counts bills signed and vetoed per year by code
// (D-414 rule 2, D-948); nothing scores an act, and nothing is cached (INV-87). A held act is sent
// with the under-review line; a withdrawn one is left out. Holds and overrides are read on every
// request.

const TARGET_TYPE = 'executive_action';

/** The latest acts the Record section's executive block carries. */
const LATEST_ACTS = 3;

/** What an act's sentence reads from its row. */
export type ExecutiveLineInput = {
  kind: ExecutiveActionKind;
  identifier: string | null;
  title: string;
  number: string | null;
  agreementModel: Agreement287gModel | null;
  actionText: string;
  date: string;
};

/**
 * The act as a sentence: a template per kind from its stored values; an act whose kind names no
 * template, or whose identifier, number or model is not stored, reads the source's own words.
 */
export function executiveLine(a: ExecutiveLineInput): RenderedLine {
  const fallback = line('record.exec_action', { action: a.actionText, date: a.date });
  const bill = a.identifier === null ? null : { identifier: a.identifier, title: a.title };
  switch (a.kind) {
    case 'bill_signed':
      return bill === null ? fallback : line('record.exec_signed', bill);
    case 'bill_vetoed':
    case 'matter_vetoed':
      return bill === null ? fallback : line('record.exec_vetoed', bill);
    case 'bill_line_item_veto':
      return bill === null ? fallback : line('record.exec_line_item', bill);
    case 'bill_pocket_veto':
      return bill === null ? fallback : line('record.exec_pocket', bill);
    case 'bill_became_law_unsigned':
      return bill === null ? fallback : line('record.exec_unsigned', bill);
    case 'executive_order':
      return a.number === null
        ? fallback
        : line('record.exec_order', { number: a.number, title: a.title });
    case 'agreement_287g':
      // The agency as the ICE list names it is the act's title; shown only when the list names it.
      return a.agreementModel === null
        ? fallback
        : line(`record.exec_287g_${a.agreementModel}`, { agency: a.title, signed: a.date });
    case 'veto_overridden':
    case 'tie_breaking_vote':
      return fallback;
  }
}

/** The cursor of E-REC-12 and E-REC-13: the last row's date and key. */
const ExecutiveCursorSchema = z.strictObject({
  d: z.iso.date(),
  k: z.string().min(1).max(300),
});

type PageInput = { kind: ExecutiveActionKind | null; cursor: string | null; limit: number };

function isKind(value: string): value is ExecutiveActionKind {
  return (EXECUTIVE_ACTION_KINDS as readonly string[]).includes(value);
}

function isBasis(value: string): value is ExecutiveHolderBasis {
  return (EXECUTIVE_HOLDER_BASES as readonly string[]).includes(value);
}

function isModel(value: string): value is Agreement287gModel {
  return (AGREEMENT_287G_MODELS as readonly string[]).includes(value);
}

/** The row as served; a stored value outside the vocabularies (which the table's checks forbid) is null. */
function rowOf(row: ExecutiveActionListRow, held: boolean): ExecutiveActionRow | null {
  if (!isKind(row.kind)) {
    return null;
  }
  const basis = row.holderBasis !== null && isBasis(row.holderBasis) ? row.holderBasis : null;
  const person =
    row.personId !== null && row.personName !== null && basis !== null
      ? { id: row.personId, name: displayPersonName(row.personName) }
      : null;
  const agreementModel =
    row.agreementModel !== null && isModel(row.agreementModel) ? row.agreementModel : null;
  return {
    key: row.sourceKey,
    kind: row.kind,
    scope: row.scope,
    office: { id: row.officeId, title: row.officeTitle },
    person,
    holderBasis: person === null ? null : basis,
    holderConflict: row.holderConflict,
    date: row.actionDate,
    actionText: row.actionText,
    identifier: row.identifier,
    title: row.title,
    number: row.number,
    agreementModel,
    measure: row.measure,
    links: row.links,
    checkedAt: row.checkedAt.toISOString(),
    line: held
      ? line('record.under_review', {})
      : executiveLine({
          kind: row.kind,
          identifier: row.identifier,
          title: row.title,
          number: row.number,
          agreementModel,
          actionText: row.actionText,
          date: row.actionDate,
        }),
    underReview: held,
    reportTarget: executiveReportTarget(row.sourceKey),
  };
}

/** The acts among `sourceKeys` under an active hold, and those an active override withdraws. */
export async function executiveHoldsOf(
  tx: Db | Tx,
  sourceKeys: readonly string[],
): Promise<{ held: ReadonlySet<string>; withdrawn: ReadonlySet<string> }> {
  const targets = sourceKeys.map((targetKey) => ({ targetType: TARGET_TYPE, targetKey }));
  const held = new Set((await activeHoldsFor(tx, targets)).map((hold) => hold.targetKey));
  const withdrawn = new Set(
    (await activeOverridesFor(tx, targets))
      .filter((o) => o.value.action === 'withdraw')
      .map((o) => o.targetKey),
  );
  return { held, withdrawn };
}

/** The report target of an act by its key. */
export function executiveReportTarget(sourceKey: string): ExecutiveActionRow['reportTarget'] {
  return { targetType: TARGET_TYPE, targetKey: sourceKey };
}

/** The rows as served, held ones under review and withdrawn ones left out, in their order. */
async function rowsOf(
  tx: Db | Tx,
  rows: readonly ExecutiveActionListRow[],
): Promise<ExecutiveActionRow[]> {
  const { held, withdrawn } = await executiveHoldsOf(
    tx,
    rows.map((row) => row.sourceKey),
  );
  return rows.flatMap((row) => {
    if (withdrawn.has(row.sourceKey)) {
      return [];
    }
    const item = rowOf(row, held.has(row.sourceKey));
    return item === null ? [] : [item];
  });
}

/** The scopes whose record shows (`records_on` and the scope's `lists` on), sorted. */
function shownScopes(ctx: RecordContext): string[] {
  return [...ctx.scopeRules.keys()].filter((scope) => recordShownForScope(ctx, scope)).sort();
}

/** One page read with `read`: one row more than the page decides whether a next cursor is sent. */
async function pageOf(
  tx: Db | Tx,
  read: (q: ExecutiveActionsQuery) => Promise<ExecutiveActionListRow[]>,
  scopes: readonly string[],
  input: PageInput,
  after: z.infer<typeof ExecutiveCursorSchema> | null,
): Promise<Page<ExecutiveActionRow>> {
  const rows = await read({
    kinds: input.kind === null ? null : [input.kind],
    scopes,
    cursor: after === null ? null : { date: after.d, key: after.k },
    limit: input.limit + 1,
  });
  const shown = rows.slice(0, input.limit);
  const last = shown.at(-1);
  return {
    items: await rowsOf(tx, shown),
    nextCursor:
      rows.length > input.limit && last !== undefined
        ? encodeCursor(ExecutiveCursorSchema, { d: last.actionDate, k: last.sourceKey })
        : null,
  };
}

function cursorOf(raw: string | null): z.infer<typeof ExecutiveCursorSchema> | null {
  return raw === null ? null : decodeCursor(ExecutiveCursorSchema, raw);
}

/**
 * E-REC-12: one page of the person's executive actions in every office they acted in, of the
 * scopes whose record shows, or `not_found` when `records_on` is off or the person does not
 * resolve (L-person-resolve: unknown and roster-only). Writes nothing.
 */
export async function listPersonExecutiveActions(
  tx: Db | Tx,
  ctx: RecordContext,
  input: PageInput & { personId: string },
): Promise<Page<ExecutiveActionRow> | 'not_found'> {
  const after = cursorOf(input.cursor);
  if (!ctx.switches.recordsOn) {
    return 'not_found';
  }
  const person = await resolvePerson(tx, input.personId);
  if (person === null) {
    return 'not_found';
  }
  return pageOf(
    tx,
    (q) => personExecutiveActions(tx, person.id, q),
    shownScopes(ctx),
    input,
    after,
  );
}

/**
 * The Record section's executive block (E-REC-01): `record.exec_summary` per year with a bill signed
 * or vetoed, newest first, the latest acts and the count of every act, of the scopes whose record
 * shows; a withdrawn act is neither counted nor among the latest. Null for a person with no act
 * shown (an office that takes no executive action has none).
 */
export async function personExecutiveBlock(
  tx: Db | Tx,
  ctx: RecordContext,
  person: { id: string; slug: string },
): Promise<PersonExecutive | null> {
  const scopes = shownScopes(ctx);
  const summary = await personExecutiveSummary(tx, person.id, scopes);
  if (summary.total === 0) {
    return null;
  }
  const latest = await rowsOf(
    tx,
    await personExecutiveActions(tx, person.id, {
      kinds: null,
      scopes,
      cursor: null,
      limit: LATEST_ACTS,
    }),
  );
  // An act withdrawn between the two reads leaves nothing to link to: no block.
  if (latest.length === 0) {
    return null;
  }
  return {
    summary: summary.years.map((y) =>
      line('record.exec_summary', { signed: y.signed, vetoed: y.vetoed, year: y.year }),
    ),
    latest,
    total: summary.total,
    href: `/c/${person.slug}/record/actions`,
  };
}

/**
 * E-REC-13: one page of the office's executive actions, or `not_found` for an unknown or retired
 * office, while `records_on` is off, or when the office's scope has `lists` off. Writes nothing.
 */
export async function listOfficeExecutiveActions(
  tx: Db | Tx,
  ctx: RecordContext,
  input: PageInput & { officeId: string },
): Promise<Page<ExecutiveActionRow> | 'not_found'> {
  const after = cursorOf(input.cursor);
  if (!ctx.switches.recordsOn) {
    return 'not_found';
  }
  const office = await executiveOffice(tx, input.officeId);
  if (office === null || office.retired || !recordShownForScope(ctx, office.scope)) {
    return 'not_found';
  }
  return pageOf(
    tx,
    (q) => officeExecutiveActions(tx, office.id, q),
    shownScopes(ctx),
    input,
    after,
  );
}

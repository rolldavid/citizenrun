// PIPE-records-executive for the governors: the executive bill actions of each state, from
// the Open States dump's `opencivicdata_billaction` rows, as executive drafts tied to the state's
// `governor` office and rows with the holder on each act's date (R1). The same function serves the
// monthly dump and a daily read that carries bill actions (R4), so one act has one key whichever
// read wrote it. Every act, date and word is the source's; no direction is inferred (R2), and each
// row stands on its one source (R3).
import { IsoDateSchema, STATE_CODES } from '@citizenrun/shared';
import { openStatesMeasureKey } from '@citizenrun/shared/record';
import type { DumpTables } from '../sources/openstates-dump/source.ts';
import {
  BILL_ACTION_TABLE,
  EXECUTIVE_ACTION_CLASSIFICATIONS,
  isExecutiveBillAction,
  parseTextArray,
} from '../sources/openstates-dump/tables.ts';
import type { DumpRow, ExecutiveActionClassification } from '../sources/openstates-dump/tables.ts';
import { buildExecutiveOutput, findOffices } from './executive-holders.ts';
import type { HolderIndex } from './executive-holders.ts';
import type { ExecutiveDraft, ExecutiveKind, ExecutiveOutput } from './executive-types.ts';
import { cleanText, measureSourceUrl } from './openstates-build.ts';

/** The first day of the governors' window (D-943; from 2017 by D-1024). */
export const STATE_EXECUTIVE_SINCE = '2017-01-01';

/** The office type of the acting office. */
export const GOVERNOR_OFFICE_TYPE = 'governor';

/**
 * Each executive classification of a bill action and the kind it may become. `veto-override-passage`
 * is written only after an `executive-veto` of the same bill; `became-law` only as below.
 */
export const STATE_EXECUTIVE_CLASSES: Readonly<
  Record<ExecutiveActionClassification, ExecutiveKind>
> = {
  'executive-signature': 'bill_signed',
  'executive-veto': 'bill_vetoed',
  'executive-veto-line-item': 'bill_line_item_veto',
  'veto-override-passage': 'veto_overridden',
  'became-law': 'bill_became_law_unsigned',
};

/**
 * A `became-law` action is a law that took effect without the governor's signature only when its
 * own words say so: a secretary of state chaptering a signed law is also classed `became-law`.
 */
export const BECAME_LAW_UNSIGNED = /without (the )?(governor'?s? )?signature/i;

/** One bill action as the source states it. */
export type StateBillAction = {
  readonly billId: string;
  readonly description: string;
  /** The action's date as the source writes it. */
  readonly date: string;
  readonly classification: readonly string[];
  /** The action's place in the bill's actions; null when the source gives none. */
  readonly order: number | null;
};

/** The bill an action concerns, as the dump gives it. */
export type StateBill = {
  readonly identifier: string;
  readonly title: string;
  /** The bill's page (PIPE-records-openstates step 10); null when it has no https source. */
  readonly sourceUrl: string | null;
};

/** A bill action row of the dump as a StateBillAction; null when it has no bill or no readable classes. */
export function billActionFromDumpRow(row: DumpRow): StateBillAction | null {
  const billId = row['bill_id'] ?? null;
  const classification = row['classification'] ?? null;
  if (billId === null || billId === '' || classification === null) return null;
  let classes: readonly string[];
  try {
    classes = parseTextArray(classification);
  } catch {
    return null;
  }
  const order = row['order'] ?? null;
  return {
    billId,
    description: row['description'] ?? '',
    date: row['date'] ?? '',
    classification: classes,
    order: order !== null && /^-?[0-9]+$/.test(order) ? Number(order) : null,
  };
}

/** The `YYYY-MM-DD` an action's date starts with, when it is a calendar date; else null. */
export function actionDate(value: string): string | null {
  const match = /^([0-9]{4}-[0-9]{2}-[0-9]{2})(?:$|[T ])/.exec(value.trim());
  if (match === null) return null;
  const day = match[1] ?? '';
  if (!IsoDateSchema.safeParse(day).success) return null;
  // A day the calendar does not have (`2025-02-30`) is not a date.
  const time = Date.parse(`${day}T00:00:00Z`);
  return Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== day ? null : day;
}

/** The state code of an `ocd-jurisdiction/country:us/state:<st>/government` id; null for any other form. */
export function stateOfJurisdiction(id: string): string | null {
  const match = /^ocd-jurisdiction\/country:us\/state:([a-z]{2})\/government$/.exec(id);
  if (match === null) return null;
  const code = (match[1] ?? '').toUpperCase();
  return (STATE_CODES as readonly string[]).includes(code) ? code : null;
}

/** The one `governor` office of `state` in the index; null when it has none or several. */
export function governorOfficeKey(index: HolderIndex, state: string): string | null {
  const keys = findOffices(index, { officeTypeId: GOVERNOR_OFFICE_TYPE, state });
  return keys.length === 1 ? (keys[0] ?? null) : null;
}

function executiveClasses(action: StateBillAction): ExecutiveActionClassification[] {
  return EXECUTIVE_ACTION_CLASSIFICATIONS.filter((name) => action.classification.includes(name));
}

type Dated = { readonly action: StateBillAction; readonly day: string | null };

/** True when `a` comes before `b` in the bill's actions: an earlier date, or the same date and a lower order. */
function before(a: Dated, b: Dated): boolean {
  if (a.day === null || b.day === null) return false;
  if (a.day !== b.day) return a.day < b.day;
  return a.action.order !== null && b.action.order !== null && a.action.order < b.action.order;
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/**
 * The executive drafts of one state's bill actions and the rows they become. Actions dated before
 * `since` decide the rules below and are counted `before_window`, never written. Per bill:
 * `executive-signature` → `bill_signed`; `executive-veto` → `bill_vetoed`;
 * `executive-veto-line-item` → `bill_line_item_veto`; `veto-override-passage` → `veto_overridden`
 * dated on its own action, only after an earlier `executive-veto` (else `override_without_veto`);
 * `became-law` → `bill_became_law_unsigned` only when the bill has no signature and no veto and the
 * words say "without signature" (else `became_law_other`). An action whose bill is not in `bills`
 * (`bill_missing`), has no page (`bill_no_source`), no valid id (`bill_id_invalid`) or no readable
 * date (`action_date_invalid`) is counted and not written. The holder is never named by the source.
 */
export function executiveActionsFromBillActions(
  state: string,
  bills: ReadonlyMap<string, StateBill>,
  actions: Iterable<StateBillAction>,
  holders: HolderIndex,
  governorOffice: string,
  now: string,
  since: string = STATE_EXECUTIVE_SINCE,
): { drafts: ExecutiveDraft[]; output: ExecutiveOutput } {
  const dropped = new Map<string, number>();
  const bump = (name: string): void => {
    dropped.set(name, (dropped.get(name) ?? 0) + 1);
  };
  const byBill = new Map<string, Dated[]>();
  for (const action of actions) {
    if (executiveClasses(action).length === 0) continue;
    const list = byBill.get(action.billId) ?? [];
    list.push({ action, day: actionDate(action.date) });
    byBill.set(action.billId, list);
  }
  const drafts: ExecutiveDraft[] = [];
  for (const billId of [...byBill.keys()].sort(byteOrder)) {
    const list = byBill.get(billId) ?? [];
    const has = (name: ExecutiveActionClassification): boolean =>
      list.some((item) => item.action.classification.includes(name));
    const signed = has('executive-signature');
    const vetoed = has('executive-veto');
    for (const item of list) {
      const { action, day } = item;
      if (day === null) {
        bump('action_date_invalid');
        continue;
      }
      if (day < since) {
        bump('before_window');
        continue;
      }
      const bill = bills.get(billId);
      if (bill === undefined) {
        bump('bill_missing');
        continue;
      }
      if (bill.sourceUrl === null) {
        bump('bill_no_source');
        continue;
      }
      let measureKey: string;
      try {
        measureKey = openStatesMeasureKey(billId);
      } catch {
        bump('bill_id_invalid');
        continue;
      }
      for (const name of executiveClasses(action)) {
        let ref = measureKey;
        if (name === 'veto-override-passage') {
          const vetoFirst = list.some(
            (other) =>
              other.action.classification.includes('executive-veto') && before(other, item),
          );
          if (!vetoFirst) {
            bump('override_without_veto');
            continue;
          }
          ref = `${measureKey}@${day}`;
        } else if (name === 'became-law') {
          if (signed || vetoed || !BECAME_LAW_UNSIGNED.test(action.description)) {
            bump('became_law_other');
            continue;
          }
        }
        drafts.push({
          scope: state,
          kind: STATE_EXECUTIVE_CLASSES[name],
          ref,
          officeKey: governorOffice,
          namedActor: null,
          measureKey,
          identifier: bill.identifier,
          title: bill.title,
          date: day,
          actionText: action.description,
          number: null,
          agreementModel: null,
          sourceUrl: bill.sourceUrl,
          documentUrl: null,
        });
      }
    }
  }
  const output = buildExecutiveOutput(holders, {
    scope: state,
    drafts,
    checkedAt: now,
    dropped: Object.fromEntries(dropped),
  });
  return { drafts, output };
}

/** One state's inputs to executiveActionsFromBillActions. */
export type StateExecutiveInputs = {
  readonly bills: ReadonlyMap<string, StateBill>;
  readonly actions: readonly StateBillAction[];
};

/** The tables read, and the counts of the read: rows only, never a row's words. */
export type StateExecutiveRead = {
  readonly states: ReadonlyMap<string, StateExecutiveInputs>;
  readonly counts: {
    /** Bill action rows that hold an executive classification. */
    readonly actions_executive: number;
    /** Of those, rows dated in the window. */
    readonly actions_in_window: number;
    /** Bills with an action in the window whose session is not of a state jurisdiction read. */
    readonly bills_other_jurisdiction: number;
  };
};

/** A signature or veto of a bill dated before the window: only what the rules weigh, no words. */
type Prior = {
  readonly day: string;
  readonly order: number | null;
  readonly classes: readonly ExecutiveActionClassification[];
};

/** The classes an earlier action weighs in: a signature or a veto of the bill. */
const PRIOR_CLASSES: readonly ExecutiveActionClassification[] = [
  'executive-signature',
  'executive-veto',
];

/**
 * Streams the dump's tables for the governors' actions of every state whose jurisdiction has the
 * form `ocd-jurisdiction/country:us/state:<st>/government` (or only `states`): jurisdictions,
 * sessions, then the bill actions filtered to executive classifications while they stream, then the
 * bill rows and bill sources of the bills with an action in the window. An action before the window
 * is kept only as the signature or veto the rules weigh (with no words), and only for a bill with
 * an action in the window. `officialHosts` gives a state's hosts for the bill page rule.
 */
export async function readStateExecutiveInputs(
  tables: DumpTables,
  opts: {
    readonly states?: ReadonlySet<string>;
    readonly since?: string;
    readonly officialHosts?: (state: string) => readonly string[];
  } = {},
): Promise<StateExecutiveRead> {
  const since = opts.since ?? STATE_EXECUTIVE_SINCE;
  const jurisdictionState = new Map<string, string>();
  await tables.read(
    'opencivicdata_jurisdiction',
    (row) => {
      const state = stateOfJurisdiction(row['id'] ?? '');
      return state !== null && (opts.states === undefined || opts.states.has(state));
    },
    (row) => {
      const id = row['id'] ?? '';
      const state = stateOfJurisdiction(id);
      if (state !== null) jurisdictionState.set(id, state);
    },
  );
  const sessionInfo = new Map<string, { state: string; identifier: string | undefined }>();
  await tables.read(
    'opencivicdata_legislativesession',
    (row) => jurisdictionState.has(row['jurisdiction_id'] ?? ''),
    (row) => {
      const state = jurisdictionState.get(row['jurisdiction_id'] ?? '');
      if (state !== undefined) {
        const identifier = row['identifier'] ?? '';
        sessionInfo.set(row['id'] ?? '', {
          state,
          identifier: identifier === '' ? undefined : identifier,
        });
      }
    },
  );

  const inWindow: StateBillAction[] = [];
  const prior = new Map<string, Prior[]>();
  let executive = 0;
  await tables.read(BILL_ACTION_TABLE.table, isExecutiveBillAction, (row) => {
    const action = billActionFromDumpRow(row);
    if (action === null) return;
    executive += 1;
    const day = actionDate(action.date);
    if (day === null || day >= since) {
      inWindow.push(action);
      return;
    }
    const classes = PRIOR_CLASSES.filter((name) => action.classification.includes(name));
    if (classes.length === 0) return;
    const list = prior.get(action.billId) ?? [];
    list.push({ day, order: action.order, classes });
    prior.set(action.billId, list);
  });

  const billIds = new Set(inWindow.map((action) => action.billId));
  const billRows = new Map<
    string,
    { identifier: string; title: string; state: string; session: string | undefined }
  >();
  let otherJurisdiction = 0;
  await tables.read(
    'opencivicdata_bill',
    (row) => billIds.has(row['id'] ?? ''),
    (row) => {
      const id = row['id'] ?? '';
      const info = sessionInfo.get(row['legislative_session_id'] ?? '');
      if (info === undefined) {
        otherJurisdiction += 1;
        return;
      }
      if (billRows.has(id)) return;
      billRows.set(id, {
        identifier: row['identifier'] ?? '',
        title: row['title'] ?? '',
        state: info.state,
        session: info.identifier,
      });
    },
  );
  const sources = new Map<string, string[]>();
  await tables.read(
    'opencivicdata_billsource',
    (row) => billRows.has(row['bill_id'] ?? ''),
    (row) => {
      const url = row['url'];
      if (url === null || url === undefined || url === '') return;
      const id = row['bill_id'] ?? '';
      const list = sources.get(id) ?? [];
      list.push(url);
      sources.set(id, list);
    },
  );

  const byState = new Map<string, { bills: Map<string, StateBill>; actions: StateBillAction[] }>();
  const stateEntry = (
    state: string,
  ): { bills: Map<string, StateBill>; actions: StateBillAction[] } => {
    let entry = byState.get(state);
    if (entry === undefined) {
      entry = { bills: new Map(), actions: [] };
      byState.set(state, entry);
    }
    return entry;
  };
  const sourceCounts: Record<string, number> = {};
  for (const [id, bill] of [...billRows].sort((a, b) => byteOrder(a[0], b[0]))) {
    const hosts = opts.officialHosts?.(bill.state) ?? [];
    stateEntry(bill.state).bills.set(id, {
      identifier: bill.identifier,
      title: bill.title,
      sourceUrl: measureSourceUrl(
        sources.get(id) ?? [],
        hosts,
        { state: bill.state, session: bill.session, identifier: cleanText(bill.identifier) },
        sourceCounts,
      ),
    });
    const earlier = prior.get(id);
    if (earlier === undefined) continue;
    const entry = stateEntry(bill.state);
    for (const act of earlier) {
      entry.actions.push({
        billId: id,
        description: '',
        date: act.day,
        classification: act.classes,
        order: act.order,
      });
    }
  }
  for (const action of inWindow) {
    const bill = billRows.get(action.billId);
    if (bill !== undefined) stateEntry(bill.state).actions.push(action);
  }
  const states = new Map(
    [...byState].sort((a, b) => byteOrder(a[0], b[0])).map(([state, entry]) => [state, entry]),
  );
  return {
    states,
    counts: {
      actions_executive: executive,
      actions_in_window: inWindow.length,
      bills_other_jurisdiction: otherJurisdiction,
    },
  };
}

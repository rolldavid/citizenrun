// PIPE-records-openstates: each dump table read once, its rows split by state and
// filtered to the requested states' chambers and window. A vote's `voter_name` is read only to
// tell a parser artefact and is never kept.
import type { Logger } from '@citizenrun/shared';
import type { RecordsBodyEntry } from '../lib/data-files.ts';
import type { DumpTables, TableRead } from '../sources/openstates-dump/source.ts';
import type { DumpRow, DumpTableName } from '../sources/openstates-dump/tables.ts';
import { DUMP_TABLES } from '../sources/openstates-dump/tables.ts';
import { bump, fullDate, isArtefactRow } from './openstates-build.ts';
import type { Counts, RawBill, RawEvent, RawMembership } from './openstates-build.ts';

/** The first day of the window when a body's `window_from` is not known. */
export const DEFAULT_WINDOW_FROM = '2023-01-01';

/** `ocd-jurisdiction/country:us/state:<st>/government` (or `district:dc` for DC). */
export function stateJurisdictionId(state: string): string {
  const st = state.toLowerCase();
  return st === 'dc'
    ? 'ocd-jurisdiction/country:us/district:dc/government'
    : `ocd-jurisdiction/country:us/state:${st}/government`;
}

export type StateExtract = {
  readonly state: string;
  /** Session id to its identifier. */
  readonly sessions: Map<string, string>;
  /** Chamber organization id to its body key. */
  readonly chambers: Map<string, string>;
  /** The kept vote events, in table order. */
  readonly events: RawEvent[];
  /** The bills the kept vote events name. */
  readonly bills: Map<string, RawBill>;
  readonly counts: Counts;
};

export type DumpExtract = {
  readonly states: ReadonlyMap<string, StateExtract>;
  /** Party organization id to its name (any jurisdiction). */
  readonly partyOrgs: ReadonlyMap<string, string>;
  /** Person id to their party and chamber memberships. */
  readonly memberships: ReadonlyMap<string, readonly RawMembership[]>;
  /** The person ids of the linked voters that the person table holds. */
  readonly personIds: ReadonlySet<string>;
  readonly tables: Readonly<Record<string, TableRead>>;
};

export type ExtractInput = {
  readonly state: string;
  /** The state's `source: openstates` bodies of `bodies.yaml`. */
  readonly bodies: readonly RecordsBodyEntry[];
};

function chamberKey(state: string, classification: string | null): string | null {
  switch (classification ?? '') {
    case 'lower':
      return `${state.toLowerCase()}-house`;
    case 'upper':
      return `${state.toLowerCase()}-senate`;
    case 'legislature':
      return `${state.toLowerCase()}-legislature`;
    default:
      return null;
  }
}

const isTrue = (value: string | null): boolean => value === 't' || value === 'true';

/**
 * Reads every table of DUMP_TABLES that has rows to read, in order, once for all `inputs`, and
 * returns each state's kept rows. A state whose jurisdiction is absent keeps nothing.
 */
export async function extractStates(
  tables: DumpTables,
  inputs: readonly ExtractInput[],
  log: Logger,
): Promise<DumpExtract> {
  const byJurisdiction = new Map<string, ExtractInput>();
  const states = new Map<string, StateExtract>();
  const windowFrom = new Map<string, string>();
  for (const input of inputs) {
    byJurisdiction.set(stateJurisdictionId(input.state), input);
    const counts: Counts = {};
    for (const body of input.bodies) {
      windowFrom.set(body.key, body.window_from ?? DEFAULT_WINDOW_FROM);
      if (body.window_from === null) bump(counts, 'window_from_unknown');
    }
    states.set(input.state, {
      state: input.state,
      sessions: new Map(),
      chambers: new Map(),
      events: [],
      bills: new Map(),
      counts,
    });
  }
  const stateOf = (jurisdictionId: string | null): StateExtract | null => {
    const input = byJurisdiction.get(jurisdictionId ?? '');
    return input === undefined ? null : (states.get(input.state) ?? null);
  };

  const sessionState = new Map<string, StateExtract>();
  const chamberState = new Map<string, StateExtract>();
  const otherOrgState = new Map<string, StateExtract>();
  const partyOrgs = new Map<string, string>();
  const memberships = new Map<string, RawMembership[]>();
  const events = new Map<string, { state: StateExtract; event: RawEvent }>();
  const voterIds = new Set<string>();
  const personIds = new Set<string>();
  const bills = new Map<string, RawBill>();
  const billState = new Map<string, StateExtract>();
  const seenJurisdictions = new Set<string>();
  const reads: Record<string, TableRead> = {};

  const handlers: Partial<
    Record<DumpTableName, { keep: (row: DumpRow) => boolean; onRow: (row: DumpRow) => void }>
  > = {
    opencivicdata_jurisdiction: {
      keep: (row) => byJurisdiction.has(row['id'] ?? ''),
      onRow: (row) => {
        seenJurisdictions.add(row['id'] ?? '');
      },
    },
    opencivicdata_legislativesession: {
      keep: (row) => stateOf(row['jurisdiction_id'] ?? null) !== null,
      onRow: (row) => {
        const state = stateOf(row['jurisdiction_id'] ?? null);
        const id = row['id'] ?? '';
        if (state === null || id === '') return;
        state.sessions.set(id, row['identifier'] ?? '');
        sessionState.set(id, state);
      },
    },
    opencivicdata_organization: {
      keep: (row) =>
        row['classification'] === 'party' || stateOf(row['jurisdiction_id'] ?? null) !== null,
      onRow: (row) => {
        const id = row['id'] ?? '';
        if (row['classification'] === 'party') {
          partyOrgs.set(id, row['name'] ?? '');
          return;
        }
        const state = stateOf(row['jurisdiction_id'] ?? null);
        if (state === null) return;
        const key = chamberKey(state.state, row['classification'] ?? null);
        const input = byJurisdiction.get(row['jurisdiction_id'] ?? '');
        if (key !== null && input?.bodies.some((body) => body.key === key) === true) {
          state.chambers.set(id, key);
          chamberState.set(id, state);
        } else {
          otherOrgState.set(id, state);
        }
      },
    },
    opencivicdata_membership: {
      keep: (row) =>
        partyOrgs.has(row['organization_id'] ?? '') ||
        chamberState.has(row['organization_id'] ?? ''),
      onRow: (row) => {
        const person = row['person_id'];
        if (person === null || person === undefined || person === '') return;
        const list = memberships.get(person) ?? [];
        list.push({
          orgId: row['organization_id'] ?? '',
          start: row['start_date'] ?? null,
          end: row['end_date'] ?? null,
        });
        memberships.set(person, list);
      },
    },
    opencivicdata_voteevent: {
      keep: (row) =>
        chamberState.has(row['organization_id'] ?? '') ||
        otherOrgState.has(row['organization_id'] ?? ''),
      onRow: (row) => {
        const orgId = row['organization_id'] ?? '';
        const other = otherOrgState.get(orgId);
        if (other !== undefined) {
          bump(other.counts, 'vote_events_other_org');
          return;
        }
        const state = chamberState.get(orgId);
        const bodyKey = state?.chambers.get(orgId);
        if (state === undefined || bodyKey === undefined) return;
        const sessionId = row['legislative_session_id'] ?? '';
        if (sessionState.get(sessionId) !== state) {
          bump(state.counts, 'vote_events_no_session');
          return;
        }
        const voteDate = fullDate((row['start_date'] ?? '').slice(0, 10));
        if (voteDate === null) {
          bump(state.counts, 'vote_events_no_date');
          return;
        }
        if (voteDate < (windowFrom.get(bodyKey) ?? DEFAULT_WINDOW_FROM)) {
          bump(state.counts, 'vote_events_before_window');
          return;
        }
        const event: RawEvent = {
          id: row['id'] ?? '',
          orgId,
          bodyKey,
          sessionId,
          motionText: row['motion_text'] ?? null,
          motionClassification: row['motion_classification'] ?? null,
          voteDate,
          result: row['result'] ?? null,
          billId: row['bill_id'] ?? null,
          counts: new Map(),
          votes: [],
          sources: [],
        };
        if (events.has(event.id)) return;
        events.set(event.id, { state, event });
        state.events.push(event);
        if (event.billId !== null) billState.set(event.billId, state);
      },
    },
    opencivicdata_votecount: {
      keep: (row) => events.has(row['vote_event_id'] ?? ''),
      onRow: (row) => {
        const found = events.get(row['vote_event_id'] ?? '');
        const value = Number(row['value'] ?? '');
        if (found === undefined || !Number.isSafeInteger(value) || value < 0) return;
        const option = row['option'] ?? '';
        found.event.counts.set(option, (found.event.counts.get(option) ?? 0) + value);
      },
    },
    opencivicdata_personvote: {
      keep: (row) => events.has(row['vote_event_id'] ?? ''),
      onRow: (row) => {
        const found = events.get(row['vote_event_id'] ?? '');
        if (found === undefined) return;
        const voterId = row['voter_id'] === '' ? null : (row['voter_id'] ?? null);
        if (voterId !== null) voterIds.add(voterId);
        found.event.votes.push({
          option: row['option'] ?? '',
          voterId,
          artefact: isArtefactRow(voterId, row['voter_name'] ?? null),
        });
      },
    },
    opencivicdata_person: {
      keep: (row) => voterIds.has(row['id'] ?? ''),
      onRow: (row) => {
        personIds.add(row['id'] ?? '');
      },
    },
    opencivicdata_votesource: {
      keep: (row) => events.has(row['vote_event_id'] ?? ''),
      onRow: (row) => {
        const url = row['url'];
        if (url !== null && url !== undefined && url !== '') {
          events.get(row['vote_event_id'] ?? '')?.event.sources.push(url);
        }
      },
    },
    opencivicdata_bill: {
      keep: (row) => billState.has(row['id'] ?? ''),
      onRow: (row) => {
        const id = row['id'] ?? '';
        const state = billState.get(id);
        if (state === undefined || bills.has(id)) return;
        const bill: RawBill = {
          id,
          identifier: row['identifier'] ?? null,
          title: row['title'] ?? null,
          classification: row['classification'] ?? null,
          subject: row['subject'] ?? null,
          sessionId: row['legislative_session_id'] ?? null,
          fromOrgId: row['from_organization_id'] ?? null,
          abstracts: [],
          versions: [],
          sponsors: [],
          sources: [],
        };
        bills.set(id, bill);
        state.bills.set(id, bill);
      },
    },
    opencivicdata_billabstract: {
      keep: (row) => bills.has(row['bill_id'] ?? ''),
      onRow: (row) => {
        bills
          .get(row['bill_id'] ?? '')
          ?.abstracts.push({ id: row['id'] ?? '', text: row['abstract'] ?? '' });
      },
    },
    opencivicdata_billversion: {
      keep: (row) => bills.has(row['bill_id'] ?? ''),
      onRow: (row) => {
        bills
          .get(row['bill_id'] ?? '')
          ?.versions.push({ date: row['date'] ?? null, note: row['note'] ?? null });
      },
    },
    opencivicdata_billsponsorship: {
      keep: (row) => bills.has(row['bill_id'] ?? ''),
      onRow: (row) => {
        const personId = row['person_id'] ?? null;
        bills.get(row['bill_id'] ?? '')?.sponsors.push({
          primary: isTrue(row['primary'] ?? null),
          personId: personId === '' ? null : personId,
        });
      },
    },
    opencivicdata_billsource: {
      keep: (row) => bills.has(row['bill_id'] ?? ''),
      onRow: (row) => {
        const url = row['url'];
        if (url !== null && url !== undefined && url !== '') {
          bills.get(row['bill_id'] ?? '')?.sources.push(url);
        }
      },
    },
  };

  for (const spec of DUMP_TABLES) {
    const handler = handlers[spec.table];
    if (!spec.readsRows || handler === undefined) continue;
    const read = await tables.read(spec.table, handler.keep, handler.onRow);
    reads[spec.table] = read;
    log.info('records.openstates_table', {
      table: spec.table,
      rows: read.rows,
      bytes: read.bytes,
    });
  }

  for (const [jurisdictionId, input] of byJurisdiction) {
    const state = states.get(input.state);
    if (state !== undefined && !seenJurisdictions.has(jurisdictionId)) {
      bump(state.counts, 'jurisdiction_missing');
    }
  }
  return { states, partyOrgs, memberships, personIds, tables: reads };
}

/**
 * `opencivicdata_searchablebill` streamed once: the `raw_text` of each bill of `billIds` whose
 * row is not an error, the first such row of a bill; every other row is dropped as it passes.
 * Each text is handed to `digest` as it is read and only the digest is kept, so no bill's whole
 * text is held past its row.
 */
export async function readSelectedTexts<T>(
  tables: DumpTables,
  billIds: ReadonlySet<string>,
  digest: (billId: string, text: string) => T,
  log: Logger,
): Promise<{ texts: ReadonlyMap<string, T>; read: TableRead | null }> {
  const texts = new Map<string, T>();
  if (billIds.size === 0) {
    return { texts, read: null };
  }
  const read = await tables.read(
    'opencivicdata_searchablebill',
    (row) => billIds.has(row['bill_id'] ?? '') && !isTrue(row['is_error'] ?? null),
    (row) => {
      const id = row['bill_id'] ?? '';
      const text = row['raw_text'] ?? '';
      if (!texts.has(id) && text !== '') texts.set(id, digest(id, text));
    },
  );
  log.info('records.openstates_table', {
    table: 'opencivicdata_searchablebill',
    rows: read.rows,
    bytes: read.bytes,
  });
  return { texts, read };
}

// Sheriffs' 287(g) agreements (PIPE-records-executive): each agreement on ICE's participating
// agencies list whose agency is a sheriff's office becomes an `agreement_287g` row on that county's
// (parish's, borough's or independent city's) `sheriff` office, with the holder on the signing
// date by R1. An agency that matches no office, or several, is queued and never guessed; every
// other agency is counted by its type and stored nowhere. Each row rests on the list alone (R3).
import { SafeUrlSchema } from '@citizenrun/shared';
import { iceStateCode, supportModel } from '../sources/ice-287g.ts';
import type { IceAgency, IceSupportModel } from '../sources/ice-287g.ts';
import { buildExecutiveOutput, findOffices } from './executive-holders.ts';
import type { HolderIndex } from './executive-holders.ts';
import type { AgencyUnmatchedEntry, ExecutiveDraft, ExecutiveOutput } from './executive-types.ts';

/** A sheriff's office by its name, once curly apostrophes are written straight. */
export const SHERIFF_AGENCY = /\bsheriff'?s? (office|department)\b/iu;
const APOSTROPHES = /[‘’ʼ]/gu;

function plain(name: string): string {
  return name.replace(APOSTROPHES, "'").replace(/\s+/gu, ' ').trim();
}

/** True when the agency's name is a sheriff's office or department. */
export function isSheriffAgency(name: string): boolean {
  return SHERIFF_AGENCY.test(plain(name));
}

// The words before the kind word that stands just before "Sheriff" (greedy, so that "Charles City
// County" keeps "Charles City"), or the words after "City of".
const PLACE_BEFORE = /^(?:the\s+)?(.+)\s+(county|parish|borough|city)\s+sheriff/iu;
const CITY_OF = /\bcity of\s+(.+?)\s+sheriff/iu;

/**
 * The place a sheriff's office names, with its kind word (`Collier County`, `Lafourche Parish`,
 * `Richmond City`, `City of St. Louis`), as findOffices compares it; null when the name holds none
 * (`Jacksonville Sheriff's Office`).
 */
export function sheriffPlace(name: string): string | null {
  const text = plain(name);
  const before = PLACE_BEFORE.exec(text);
  if (before !== null) {
    const place = (before[1] ?? '').trim();
    return place === '' ? null : `${place} ${before[2] ?? ''}`;
  }
  const after = CITY_OF.exec(text);
  const place = (after?.[1] ?? '').trim();
  return place === '' ? null : `City of ${place}`;
}

export type SheriffMatch =
  | { readonly kind: 'one'; readonly officeKey: string }
  | { readonly kind: 'unmatched'; readonly reason: 'no_place' | 'no_office' | 'several_offices' };

/** The one `sheriff` office of the state whose jurisdiction the agency's name names. */
export function matchSheriffOffice(
  index: HolderIndex,
  state: string,
  agency: string,
): SheriffMatch {
  const place = sheriffPlace(agency);
  if (place === null) return { kind: 'unmatched', reason: 'no_place' };
  const offices = findOffices(index, { officeTypeId: 'sheriff', state, jurisdictionName: place });
  if (offices.length === 0) return { kind: 'unmatched', reason: 'no_office' };
  if (offices.length > 1) return { kind: 'unmatched', reason: 'several_offices' };
  return { kind: 'one', officeKey: offices[0] ?? '' };
}

/** The report counter of an agency type that holds no sheriff: `agency_type:<type>`. */
export function agencyTypeCounter(agencyType: string): string {
  const slug = agencyType
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '_')
    .replace(/^_+|_+$/gu, '')
    .slice(0, 60);
  return `agency_type:${slug === '' ? 'unknown' : slug}`;
}

/**
 * The scopes the list names (state codes, in byte order) and the count of rows whose state is not
 * one of the 50 states or DC (a territory), which belong to no scope.
 */
export function iceScopes(agencies: readonly IceAgency[]): {
  readonly scopes: readonly string[];
  readonly unlisted: number;
} {
  const scopes = new Set<string>();
  let unlisted = 0;
  for (const agency of agencies) {
    const code = iceStateCode(agency.state);
    if (code === null) unlisted += 1;
    else scopes.add(code);
  }
  return { scopes: [...scopes].sort(), unlisted };
}

const MODEL_ORDER: readonly IceSupportModel[] = [
  'jail_enforcement',
  'task_force',
  'warrant_service_officer',
];

type Candidate = { readonly model: IceSupportModel; readonly draft: ExecutiveDraft };

/**
 * One state's sheriff agreements as executive rows, the unmatched agencies queue and the report.
 * Rows of another state are not read. Counted and not written: an agency that is no sheriff's
 * office (`agency_type:<type>`), an unknown support type (`support_type_unknown`), an agreement
 * with no signing date (`no_date`), and a second agreement one office signed on one day, which the
 * row's key `<office key>@<signed date>` cannot hold (`same_day_agreement`; the first model in
 * jail enforcement, task force, warrant service order is kept). An agreement link that is not a
 * safe https address is left out of the row and counted `agreement_link_invalid`.
 */
export function buildSheriffAgreements(input: {
  readonly scope: string;
  readonly agencies: readonly IceAgency[];
  readonly holders: HolderIndex;
  /** The program page as read: every row's source link. */
  readonly sourceUrl: string;
  readonly now: Date;
}): ExecutiveOutput {
  const dropped = new Map<string, number>();
  const bump = (name: string): void => {
    dropped.set(name, (dropped.get(name) ?? 0) + 1);
  };
  const unmatched = new Map<string, AgencyUnmatchedEntry>();
  const candidates: Candidate[] = [];
  for (const agency of input.agencies) {
    if (iceStateCode(agency.state) !== input.scope) continue;
    if (!isSheriffAgency(agency.agency)) {
      bump(agencyTypeCounter(agency.agencyType));
      continue;
    }
    const match = matchSheriffOffice(input.holders, input.scope, agency.agency);
    if (match.kind === 'unmatched') {
      const entry = { state: input.scope, agency: agency.agency, reason: match.reason };
      unmatched.set(`${entry.agency}\u0000${entry.reason}`, entry);
      continue;
    }
    const model = supportModel(agency.supportType);
    if (model === null) {
      bump('support_type_unknown');
      continue;
    }
    if (agency.signed === null) {
      bump('no_date');
      continue;
    }
    let documentUrl: string | null = null;
    if (agency.agreementUrl !== null) {
      const link = SafeUrlSchema.safeParse(agency.agreementUrl);
      if (link.success && agency.agreementUrl.startsWith('https://')) documentUrl = link.data;
      else bump('agreement_link_invalid');
    }
    candidates.push({
      model,
      draft: {
        scope: input.scope,
        kind: 'agreement_287g',
        ref: `${match.officeKey}@${agency.signed}`,
        officeKey: match.officeKey,
        namedActor: null,
        measureKey: null,
        identifier: null,
        title: agency.agency,
        date: agency.signed,
        actionText: agency.supportType,
        number: null,
        agreementModel: model,
        sourceUrl: input.sourceUrl,
        documentUrl,
      },
    });
  }
  candidates.sort(
    (a, b) =>
      (a.draft.ref < b.draft.ref ? -1 : a.draft.ref > b.draft.ref ? 1 : 0) ||
      MODEL_ORDER.indexOf(a.model) - MODEL_ORDER.indexOf(b.model),
  );
  const drafts: ExecutiveDraft[] = [];
  const refs = new Set<string>();
  for (const { draft } of candidates) {
    if (refs.has(draft.ref)) {
      bump('same_day_agreement');
      continue;
    }
    refs.add(draft.ref);
    drafts.push(draft);
  }
  return buildExecutiveOutput(input.holders, {
    scope: input.scope,
    drafts,
    checkedAt: input.now.toISOString(),
    dropped: Object.fromEntries(dropped),
    agenciesUnmatched: [...unmatched.values()],
  });
}

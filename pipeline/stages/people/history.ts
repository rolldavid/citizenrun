// D-1024. Historic service comes from dated roles, independently of any
// candidate list or returns. Only S07's proved overlaps can identify districts.
import type { BOfficeholder } from '@citizenrun/shared';
import { readStageMeta, type RunContext, type StageResult } from '../../lib/runner.ts';
import { PIPELINE_STATES } from '../../lib/states.ts';
import {
  CONGRESS_HISTORY_DATASET,
  CONGRESS_TERMS_DATASET,
  CongressTermsUnreadableError,
  LEGISLATORS_HISTORICAL_URL,
  loadCongressTerms,
  loadPastCongress,
} from '../../sources/congress-terms.ts';
import {
  datasetEntry,
  DatasetUnavailableError,
  DatasetFileMissingError,
} from '../../sources/dataset.ts';
import {
  loadPastGovernors,
  loadPastLegislators,
  OPENSTATES_PEOPLE_DATASET,
} from '../../sources/openstates-executive.ts';
import { districtHistory, districtMatches } from '../shared/district-history.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { HolderHistory } from './holders.ts';

// One attempt per run. A first-time refusal must not block current rosters or
// independent state history. A later failed refresh must not erase prior data.
async function federal(ctx: RunContext) {
  const current = await loadCongressTerms(ctx);
  const former = await loadPastCongress(ctx);
  if (!current.members.size || !former.members.size)
    throw new CongressTermsUnreadableError('Empty Congress archive');
  return { current, former };
}
const paired = new WeakMap<RunContext, ReturnType<typeof federal>>();
async function readFederal(ctx: RunContext, state: string) {
  let pair = paired.get(ctx);
  if (!pair) {
    pair = federal(ctx);
    paired.set(ctx, pair);
  }
  try {
    return await pair;
  } catch (error) {
    if (!(
      error instanceof DatasetUnavailableError ||
      error instanceof DatasetFileMissingError ||
      error instanceof CongressTermsUnreadableError
    ))
      throw error;
    const previous = await readStageMeta(ctx.bucket, 's09-people', state);
    if (previous?.datasets[CONGRESS_HISTORY_DATASET]) throw error;
    ctx.log.warn('people.history_unavailable', { state, reason: error.name });
    return null;
  }
}

export async function serviceHistory(
  ctx: RunContext,
  state: string,
  refs: readonly OfficeRefRow[],
  active: readonly BOfficeholder[],
  datasets: Record<string, StageResult['datasets'][string]>,
): Promise<HolderHistory | undefined> {
  const stateFips = PIPELINE_STATES.find((s) => s.code === state)?.fips;
  const offices = refs.filter(
    (r) => r.origin === 's02-known' && r.jurisdiction_key === 'state:' + state,
  );
  const congress = offices.some(
    (r) => r.office_type_id === 'us-house' || r.office_type_id === 'us-senate',
  );
  const legislature = offices.some(
    (r) => r.office_type_id === 'state-house' || r.office_type_id === 'state-senate',
  );
  const governor = refs.some(
    (r) =>
      r.origin === 's04-expand' &&
      r.jurisdiction_key === 'state:' + state &&
      r.office_type_id === 'governor',
  );
  if (!stateFips || (!congress && !legislature && !governor)) return;
  const checked = ctx.now.toISOString();
  const past = legislature ? await loadPastLegislators(ctx) : null;
  const pastGovs = governor ? await loadPastGovernors(ctx) : null;
  const openStatesMeta = past ?? pastGovs;
  if (openStatesMeta)
    datasets[OPENSTATES_PEOPLE_DATASET] = {
      ...datasetEntry(ctx, OPENSTATES_PEOPLE_DATASET, openStatesMeta.edition),
      edition: openStatesMeta.commit,
    };
  // The records reader looks up both files in the same edition. Read serially
  // so the edition manifest cannot lose one of them on the first run.
  const fed = congress ? await readFederal(ctx, state) : null;
  const current = fed?.current;
  const former = fed?.former;
  if (current && former) {
    const edition = datasetEntry(ctx, CONGRESS_TERMS_DATASET, ctx.today);
    datasets[CONGRESS_TERMS_DATASET] = edition;
    datasets[CONGRESS_HISTORY_DATASET] = { ...edition, source_url: LEGISLATORS_HISTORICAL_URL };
  }
  const hasDistrictHistory = congress || legislature;
  return {
    stateFips,
    active,
    ...(hasDistrictHistory
      ? districtMatches(await districtHistory(ctx, state), stateFips)
      : { overlap: new Map<string, string>(), overlapYears: [] }),
    currentMembers: [...(current?.members.values() ?? [])].filter(
      (m) => !former?.members.has(m.bioguide),
    ),
    pastMembers: [...(former?.members.values() ?? [])].filter(
      (m) => !current?.members.has(m.bioguide),
    ),
    congressCheckedAt: checked,
    legislators: (past?.people ?? []).filter((p) => p.state === state),
    ...(pastGovs ? { pastGovernors: pastGovs.people.filter((p) => p.state === state) } : {}),
    openStatesCheckedAt: checked,
    ...(openStatesMeta ? { openStatesCommit: openStatesMeta.commit } : {}),
  };
}

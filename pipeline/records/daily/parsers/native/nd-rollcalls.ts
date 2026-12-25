// North Dakota Legislative Assembly single-file bulk roll-call parser (`nd-rollcalls`): reads
// `https://ndlegis.gov/api/assembly/{assembly}-{year}/data/roll_call.json`, which publishes every
// House and Senate roll call for the entire biennium in one JSON file with stated totals and
// per-member votes.
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { OwnSiteFormatError, assembleRows } from '../common.ts';
import type { OwnSiteResult, ParsedRollCall } from '../common.ts';
import { isoDay, sessionFor, squash } from './common.ts';
import type { NativeContext, NativeDocument } from './common.ts';

export const ND_ROLLCALLS_PARSER_ID = 'nd-rollcalls';
export const ND_ROLLCALLS_HOST = 'ndlegis.gov';

/** Builds the official bulk roll-call JSON URL for a North Dakota Legislative Assembly. */
export function ndAssemblyRollCallsUrl(assemblyNumber: number, startYear: number): string {
  return `https://${ND_ROLLCALLS_HOST}/api/assembly/${String(assemblyNumber)}-${String(startYear)}/data/roll_call.json`;
}

type NdMemberVote = {
  readonly member_id?: string | number | null;
  readonly name?: string | null;
  readonly vote?: string | null;
};

type NdRollCallEntry = {
  readonly id?: string | number | null;
  readonly roll_call_id?: string | number | null;
  readonly chamber?: string | null;
  readonly date?: string | null;
  readonly bill?: string | null;
  readonly motion?: string | null;
  readonly result?: string | null;
  readonly total_yeas?: number | null;
  readonly total_nays?: number | null;
  readonly total_absent?: number | null;
  readonly member_votes?: readonly NdMemberVote[] | null;
};

function parseNdDate(raw: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/u.exec(raw.trim());
  if (match === null) return null;
  return isoDay(Number(match[1]), Number(match[2]), Number(match[3]));
}

function mapNdVote(raw: string): 'yes' | 'no' | 'other' {
  const norm = squash(raw).toLowerCase();
  if (norm === 'yea' || norm === 'yes' || norm === 'aye') return 'yes';
  if (norm === 'nay' || norm === 'no') return 'no';
  return 'other';
}

function normalizeNdBill(raw: string): string | null {
  const clean = squash(raw).toUpperCase();
  if (clean === '') return null;
  const spaced = /^([A-Z]+)\s*0*(\d+)$/u.exec(clean);
  return spaced !== null ? `${spaced[1] ?? ''} ${spaced[2] ?? ''}` : clean;
}

/**
 * Parses North Dakota's assembly bulk `roll_call.json` feed into Open States dump-shaped rows,
 * checking stated yeas/nays/absent tallies against listed member votes.
 */
export function parseRollCalls(
  documents: readonly NativeDocument[],
  ctx: NativeContext,
): OwnSiteResult {
  const counts: Counts = {};
  const parsedCalls: ParsedRollCall[] = [];

  for (const doc of documents) {
    let payload: unknown;
    try {
      payload = JSON.parse(doc.body);
    } catch {
      throw new OwnSiteFormatError('nd-rollcalls document is not valid JSON');
    }
    const list =
      typeof payload === 'object' &&
      payload !== null &&
      Array.isArray((payload as { roll_call?: unknown }).roll_call)
        ? (payload as { roll_call: readonly NdRollCallEntry[] }).roll_call
        : null;
    if (list === null) {
      throw new OwnSiteFormatError('nd-rollcalls payload missing roll_call array');
    }

    for (let idx = 0; idx < list.length; idx += 1) {
      const entry = list[idx];
      if (entry === undefined) continue;
      const date = parseNdDate(entry.date ?? '');
      if (date === null) {
        bump(counts, 'rows_bad_date');
        continue;
      }
      if (ctx.from !== undefined && date < ctx.from) {
        bump(counts, 'before_from');
        continue;
      }

      const chamberRaw = squash(entry.chamber ?? '').toLowerCase();
      const bodyKey =
        chamberRaw === 'senate' ? 'nd-senate' : chamberRaw === 'house' ? 'nd-house' : null;
      if (bodyKey === null) continue;

      const session = sessionFor(ctx.sessions, date, () => true, date.slice(0, 4));
      if (session === null) {
        bump(counts, 'sessions_unknown');
        continue;
      }

      const rawVotes = entry.member_votes ?? [];
      const votes: { readonly option: 'yes' | 'no' | 'other'; readonly name: string }[] = [];
      let listedYes = 0;
      let listedNo = 0;
      let listedOther = 0;
      for (const mv of rawVotes) {
        const name = squash(mv.name ?? '');
        if (name === '') continue;
        const option = mapNdVote(mv.vote ?? '');
        votes.push({ option, name });
        if (option === 'yes') listedYes += 1;
        else if (option === 'no') listedNo += 1;
        else listedOther += 1;
      }

      const statedYes = typeof entry.total_yeas === 'number' ? entry.total_yeas : listedYes;
      const statedNo = typeof entry.total_nays === 'number' ? entry.total_nays : listedNo;
      const statedOther = typeof entry.total_absent === 'number' ? entry.total_absent : listedOther;

      const billIdentifier = normalizeNdBill(entry.bill ?? '');
      const callId = String(entry.roll_call_id ?? entry.id ?? idx);
      const motionText = squash(entry.motion ?? '') || 'Floor Roll Call';
      const resultRaw = squash(entry.result ?? '').toLowerCase();
      const result: 'pass' | 'fail' =
        resultRaw !== ''
          ? /\b(?:fail|lost|defeat)\b/u.test(resultRaw)
            ? 'fail'
            : 'pass'
          : statedYes > statedNo
            ? 'pass'
            : 'fail';

      parsedCalls.push({
        key: `nd-rollcalls|${session.identifier}|${bodyKey}|${callId}`,
        bodyKey,
        sessionId: session.id,
        motionText,
        motionClassification: /\b(?:pass|final)\b/iu.test(motionText) ? '{passage}' : '{}',
        startDate: date,
        result,
        billIdentifier,
        counts: [
          ['yes', statedYes],
          ['no', statedNo],
          ['other', statedOther],
        ],
        votes,
        tallies: [
          { option: 'yes', stated: statedYes, listed: listedYes },
          { option: 'no', stated: statedNo, listed: listedNo },
          { option: 'other', stated: statedOther, listed: listedOther },
        ],
        sourceUrl: doc.url,
        dedupeKey: null,
      });
    }
  }

  return assembleRows(
    parsedCalls,
    { ...ctx, url: documents[0]?.url ?? ndAssemblyRollCallsUrl(70, 2027) },
    counts,
  );
}

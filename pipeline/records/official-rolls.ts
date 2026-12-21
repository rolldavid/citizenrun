// Supplement only already present, unclassified Senate floor rolls. Preserve
// all Open States choices and raw-link diagnostics. The official source must
// agree with every linked voter before even one new choice can be accepted.
import type { BMemberVote } from '@citizenrun/shared/kinds';
import { memberVoteKey } from '@citizenrun/shared/record';
import type { RunContext } from '../lib/runner.ts';
import { byteOrder } from './build-rows.ts';
import { vaFileUrl } from './daily/parsers/native/va-lis.ts';
import { massachusettsRoll } from './massachusetts-rolls.ts';
import { senatorCodes } from './official-members.ts';
import type { SenateState, Senator } from './official-members.ts';
import type { RecordsMeasureRow, RecordsMemberServiceRow, RecordsRollCallRow } from './rows.ts';
import { virginiaRolls } from './virginia-rolls.ts';

type Input = {
  rollCalls: readonly RecordsRollCallRow[];
  measures: readonly RecordsMeasureRow[];
  memberVotes: readonly BMemberVote[];
  members: readonly RecordsMemberServiceRow[];
  counts: Record<string, number>;
};
export type OfficialCall = { roll: RecordsRollCallRow; bill: string; linked: BMemberVote[] };
export type OfficialReceipt = Omit<OfficialCall, 'bill'> & {
  choices: ReadonlyMap<string, 'yes' | 'no'>;
  url: string;
};

function callsFor(input: Input, state: SenateState, today: string) {
  const from = new Date(Date.parse(today) - 730 * 86_400_000).toISOString().slice(0, 10);
  const bills = new Map(input.measures.map((m) => [m.source_key, m]));
  const candidates = new Map<string, OfficialCall | null>();
  for (const roll of input.rollCalls) {
    const m = roll.measure_key ? bills.get(roll.measure_key) : undefined;
    if (
      !m ||
      m.scope !== state ||
      m.session !== roll.session ||
      m.measure_type !== 'bill' ||
      roll.measure_type !== 'bill' ||
      roll.tally_only ||
      roll.kind !== 'unknown' ||
      roll.cross_check !== 'openstates' ||
      !roll.passed ||
      roll.question !== roll.motion_text ||
      roll.party_tallies !== null ||
      roll.present_count ||
      roll.not_voting_count ||
      roll.vote_date < from ||
      roll.vote_date > today
    )
      continue;
    const bill = m.identifier.replace(' ', '');
    const n = roll.yes_count + roll.no_count;
    if (state === 'VA') {
      if (
        roll.body_key !== 'va-senate' ||
        roll.session !== '2026' ||
        !roll.vote_date.startsWith('2026-') ||
        n !== 40 ||
        roll.procedure.length ||
        !/^Passage {1,2}R$/.test(roll.question) ||
        !/^(?:HB|SB) [1-9]\d{0,4}$/.test(m.identifier) ||
        m.source_url !== 'https://lis.virginia.gov/bill-details/20261/' + bill ||
        roll.source_url !== 'https://lis.virginia.gov/vote-details/' + bill + '/20261/None'
      )
        continue;
    } else {
      const journal =
        /^https:\/\/malegislature\.gov\/Journal\/Senate\/194\/\d+\/sj(\d{4})(202[56])_\d{4}[AP]M\.pdf$/.exec(
          roll.source_url,
        );
      if (
        roll.body_key !== 'ma-senate' ||
        roll.session !== '194th' ||
        !journal ||
        String(journal[2]) + String(journal[1]) !== roll.vote_date.replaceAll('-', '') ||
        n < 39 ||
        n > 40 ||
        roll.procedure.length !== 1 ||
        roll.procedure[0] !== 'passage' ||
        !/ to be (?:engrossed|enacted)$/.test(roll.question) ||
        !/^[HS] [1-9]\d{0,4}$/.test(m.identifier) ||
        m.source_url !== 'https://malegislature.gov/Bills/194/' + bill
      )
        continue;
    }
    const key =
      state === 'MA' ? bill : [bill, roll.vote_date, roll.yes_count, roll.no_count].join('|');
    candidates.set(key, candidates.has(key) ? null : { roll, bill, linked: [] });
  }
  const byId = new Map<string, OfficialCall>();
  for (const call of candidates.values()) if (call) byId.set(call.roll.source_key, call);
  if (byId.size)
    for (const vote of input.memberVotes) byId.get(vote.roll_call_key)?.linked.push(vote);
  return [...byId.values()]
    .filter((c) => c.linked.length < c.roll.yes_count + c.roll.no_count)
    .sort(
      (a, b) =>
        byteOrder(b.roll.vote_date, a.roll.vote_date) ||
        byteOrder(a.roll.source_key, b.roll.source_key),
    );
}

async function transient(ctx: RunContext, state: SenateState, url: string) {
  const chunks: Uint8Array[] = [];
  const response = await ctx.fetcher.stream(
    {
      class: 'adapter',
      state,
      url,
      transientStream: true,
      maxBytes: state === 'VA' ? 8_000_000 : 1_000_000,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (
    response.kind !== 'streamed' ||
    response.aborted ||
    response.status !== 200 ||
    response.finalUrl !== url
  )
    throw Error('Official chamber receipt unavailable');
  return Buffer.concat(chunks).toString('utf8');
}

export async function officialRolls<T extends Input>(
  ctx: RunContext,
  state: SenateState,
  rows: readonly Senator[],
  input: T,
) {
  const calls = callsFor(input, state, ctx.today);
  if (!calls.length) return input;
  const profiles = senatorCodes(state, rows);
  const terms = new Map([...profiles.values()].map((p) => [p.person, p.since]));
  const get = (url: string) => transient(ctx, state, url);
  const receipts: OfficialReceipt[] = [];
  if (state === 'VA' && profiles.size === 40) {
    const files = {
      members: await get(vaFileUrl('20261', 'Members.csv')),
      votes: await get(vaFileUrl('20261', 'VOTE.CSV')),
      history: await get(vaFileUrl('20261', 'HISTORY.CSV')),
    };
    for (const receipt of virginiaRolls(calls, profiles, files)) receipts.push(receipt);
  } else if (state === 'MA' && profiles.size) {
    // At most nine serial reads. Stop after a reconciled passage.
    for (const call of calls.slice(0, 3)) {
      const receipt = await massachusettsRoll(call, profiles, get);
      if (receipt && receipt.choices.size > call.linked.length) {
        receipts.push(receipt);
        break;
      }
    }
  }
  const added: BMemberVote[] = [];
  const urls = new Map<string, string>();
  const services = new Map(input.members.map((m) => [m.body_key + '|' + m.person_key, m]));
  if (services.size !== input.members.length) return input;
  for (const { roll, linked, choices, url } of receipts) {
    const existing = new Set(linked.map((v) => v.person_key));
    if (
      existing.size !== linked.length ||
      linked.some((v) => choices.get(v.person_key) !== v.option)
    )
      continue;
    const pending = [...choices].filter(([person]) => !existing.has(person));
    if (
      !pending.length ||
      pending.some(([person]) => {
        const service = services.get(roll.body_key + '|' + person);
        return (
          !terms.has(person) ||
          (service &&
            (service.first_day > roll.vote_date ||
              (service.last_day && service.last_day < roll.vote_date)))
        );
      })
    )
      continue;
    urls.set(roll.source_key, url);
    for (const [person, option] of pending) {
      const key = roll.body_key + '|' + person;
      // Use the dated current office itself. A single confirmed choice
      // cannot shorten a member's service and make an incomplete record complete.
      const first = terms.get(person);
      if (!first) throw Error('Missing chamber service');
      if (!services.has(key))
        services.set(key, {
          body_key: roll.body_key,
          person_key: person,
          basis: 'office_records',
          first_day: first,
          last_day: null,
        });
      added.push({
        source_key: memberVoteKey({ rollCallKey: roll.source_key, personKey: person }),
        person_key: person,
        roll_call_key: roll.source_key,
        option,
      });
    }
  }
  const counts = {
    ...input.counts,
    official_profiles: profiles.size,
    official_candidates: calls.length,
    official_receipts: urls.size,
    official_member_votes: added.length,
    member_votes: input.memberVotes.length + added.length,
    members: services.size,
  };
  if (!added.length) return { ...input, counts };
  return {
    ...input,
    counts,
    memberVotes: [...input.memberVotes, ...added].sort((a, b) =>
      a.source_key < b.source_key ? -1 : a.source_key > b.source_key ? 1 : 0,
    ),
    members: [...services.values()].sort((a, b) =>
      byteOrder(a.body_key + '|' + a.person_key, b.body_key + '|' + b.person_key),
    ),
    rollCalls: input.rollCalls.map((r) =>
      urls.has(r.source_key) ? { ...r, source_url: urls.get(r.source_key) ?? r.source_url } : r,
    ),
  };
}

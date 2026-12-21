// Require the same numbered roll in the bill's Senate list, its unstricken
// dated action and the official individual vote. A journal date alone cannot
// distinguish amendments, reconsiderations or the two passage stages.
import { z } from 'zod';
import type { Senator } from './official-members.ts';
import type { OfficialCall, OfficialReceipt } from './official-rolls.ts';

const root = 'https://malegislature.gov/api/GeneralCourts/194/';
const ref = z.object({
  GeneralCourtNumber: z.literal(194),
  Branch: z.string(),
  RollCallNumber: z.int().positive(),
  Details: z.string(),
});
const document = z.object({
  GeneralCourtNumber: z.literal(194),
  BillNumber: z.string(),
  BillHistory: z.string(),
  RollCalls: z.array(ref),
});
const actions = z.array(
  z.object({ Date: z.string(), Branch: z.string(), Action: z.string(), IsStricken: z.boolean() }),
);
const member = z.object({
  GeneralCourtNumber: z.literal(194),
  MemberCode: z.string().regex(/^[A-Za-z][A-Za-z _][A-Za-z]\d?$/),
  Details: z.string(),
});
const detail = ref
  .omit({ Details: true })
  .extend({ Yeas: z.array(member), Nays: z.array(member), Absent: z.array(member) });

function json(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    throw Error('Unreadable chamber receipt');
  }
}

export async function massachusettsRoll(
  call: OfficialCall,
  profiles: ReadonlyMap<string, Senator>,
  get: (url: string) => Promise<string>,
): Promise<OfficialReceipt | null> {
  const { bill, roll, linked } = call;
  const path = root + 'Documents/' + bill;
  const data = document.safeParse(json(await get(path)));
  if (
    !data.success ||
    data.data.BillNumber !== bill ||
    data.data.BillHistory !== path + '/DocumentHistoryActions'
  )
    return null;
  const senate = data.data.RollCalls.filter((r) => r.Branch === 'Senate');
  const [r] = senate;
  if (
    !r ||
    senate.length !== 1 ||
    r.Details !== root + 'Branches/Senate/RollCalls/' + String(r.RollCallNumber)
  )
    return null;
  const history = actions.safeParse(json(await get(data.data.BillHistory)));
  if (!history.success) return null;
  const token = 'Roll Call #' + String(r.RollCallNumber);
  const matches = history.data.filter(
    (a) => a.Branch === 'Senate' && a.Action.includes(token + ' '),
  );
  const [action] = matches;
  const motion = roll.question.endsWith(' to be engrossed') ? 'Passed to be engrossed' : 'Enacted';
  if (
    !action ||
    matches.length !== 1 ||
    action.IsStricken ||
    action.Date !== roll.vote_date + 'T00:00:00' ||
    action.Action !==
      motion +
        ' -see ' +
        token +
        ' (Yeas ' +
        String(roll.yes_count) +
        ' to Nays ' +
        String(roll.no_count) +
        ')'
  )
    return null;
  const result = detail.safeParse(json(await get(r.Details)));
  if (!result.success) return null;
  const v = result.data;
  if (
    v.RollCallNumber !== r.RollCallNumber ||
    v.Branch !== 'Senate' ||
    v.Absent.length ||
    v.Yeas.length !== roll.yes_count ||
    v.Nays.length !== roll.no_count
  )
    return null;
  const codes = new Set<string>();
  const choices = new Map<string, 'yes' | 'no'>();
  for (const [rows, option] of [
    [v.Yeas, 'yes'],
    [v.Nays, 'no'],
  ] as const) {
    for (const row of rows) {
      const code = row.MemberCode;
      if (row.Details !== root + 'LegislativeMembers/' + code || codes.has(code.toUpperCase()))
        return null;
      codes.add(code.toUpperCase());
      const p = profiles.get(code);
      if (p && p.since <= roll.vote_date) choices.set(p.person, option);
    }
  }
  return { roll, linked, choices, url: r.Details };
}

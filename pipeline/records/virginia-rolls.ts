// Virginia LIS, regular 2026 Senate only. No implied choice from a short
// Open States tally. Require a direct, unique member code and an explicit Y/N.
import { csvFields, textLines } from './daily/parsers/native/common.ts';
import { parseHistory, parseMembers } from './daily/parsers/native/va-lis.ts';
import type { Senator } from './official-members.ts';
import type { OfficialCall, OfficialReceipt } from './official-rolls.ts';

const nameKey = (name: string) => name.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();

export function virginiaRolls(
  calls: readonly OfficialCall[],
  profiles: ReadonlyMap<string, Senator>,
  files: { members: string; votes: string; history: string },
): OfficialReceipt[] {
  const registry = parseMembers(files.members);
  if (registry.size !== textLines(files.members).length - 1) return [];
  const senators = new Map<string, Senator>();
  for (const [code, profile] of profiles) {
    const names = new Set(profile.names.map(nameKey).filter(Boolean));
    const matches = [...registry].filter(
      ([, m]) => m.chamber === 'S' && names.has(nameKey(m.name)),
    );
    if (matches.length === 1 && matches[0]?.[0] === code) senators.set(code, profile);
  }
  if (senators.size !== 40) return [];
  const index = new Map<string, string | null>();
  const refs = new Map<string, number>();
  for (const a of parseHistory(files.history)) {
    if (!/^SV[1-9]\d*$/.test(a.refid)) continue;
    refs.set(a.refid, (refs.get(a.refid) ?? 0) + 1);
    const m = /^S (?:Read third time and passed|Passed) Senate \((\d+)-Y (\d+)-N 0-A\)$/.exec(
      a.description,
    );
    if (!m || !a.date) continue;
    const key = [a.date, a.billId, m[1], m[2]].join('|');
    index.set(key, index.has(key) ? null : a.refid);
  }
  // A malformed second row must invalidate its identifier too. Do not
  // allow a Map overwrite or drop a trailing unpaired code.
  const votes = new Map<string, string[] | null>();
  for (const line of textLines(files.votes)) {
    const [id, ...fields] = csvFields(line).map((f) => f.trim());
    if (id && refs.has(id)) votes.set(id, votes.has(id) || fields.length !== 80 ? null : fields);
  }
  const receipts: OfficialReceipt[] = [];
  for (const { roll, bill, linked } of calls) {
    if (linked.length !== 39) continue;
    const ref = index.get([roll.vote_date, bill, roll.yes_count, roll.no_count].join('|'));
    if (!ref || refs.get(ref) !== 1) continue;
    const fields = votes.get(ref);
    if (!fields) continue;
    const choices = new Map<string, 'yes' | 'no'>();
    for (let i = 0; i < fields.length; i += 2) {
      const p = senators.get(fields[i] ?? '');
      const v = fields[i + 1];
      if (!p || p.since > roll.vote_date || (v !== 'Y' && v !== 'N')) break;
      choices.set(p.person, v === 'Y' ? 'yes' : 'no');
    }
    if (
      choices.size !== 40 ||
      [...choices.values()].filter((v) => v === 'yes').length !== roll.yes_count
    )
      continue;
    receipts.push({
      roll,
      linked,
      choices,
      url: 'https://lis.virginia.gov/vote-details/' + bill + '/20261/' + ref,
    });
  }
  return receipts;
}

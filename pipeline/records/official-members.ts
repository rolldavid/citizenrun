// Only profile IDs named in the same Open States edition as the current
// assignment can identify a recorded vote. No name-only voter matching.
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { parseYaml } from '../lib/yaml.ts';
import { openDatasetFile } from '../sources/dataset.ts';
import { readTarGz } from '../sources/openstates-executive.ts';
import { parseLegislator } from '../sources/openstates-legislature.ts';
import type { PeopleFacts } from './own-words-people.ts';
import type { StateService } from './state-service.ts';

export type Senator = {
  person: string;
  since: string;
  names: readonly string[];
  links: readonly string[];
};
export type SenateState = 'VA' | 'MA';

const urls = z.object({
  sources: z
    .array(z.object({ url: z.string().max(2000) }))
    .max(200)
    .optional(),
});

export async function senateProfiles(
  ctx: RunContext,
  edition: string,
  people: PeopleFacts,
  terms: StateService,
  states: readonly string[],
) {
  const index = new Map<SenateState, Senator[]>();
  const active = new Map<string, string>();
  for (const state of ['VA', 'MA'] as const) {
    if (!states.includes(state)) continue;
    index.set(state, []);
    for (const [id, office] of people.currentOffices({ state, officeTypeIds: ['state-senate'] })) {
      const term = terms.get(id);
      if (term?.office === office) active.set(state + id, term.since);
    }
  }
  if (!active.size) return index;
  const stream = await openDatasetFile(
    ctx,
    bucketKeys.dataset('openstates-people', edition, 'main.tar.gz'),
  );
  for await (const { path, bytes } of readTarGz(stream, (p) =>
    /\/data\/(?:va|ma)\/legislature\/[^/]+\.yml$/.test(p),
  )) {
    const state = path.split('/').at(-3) === 'va' ? 'VA' : 'MA';
    const group = index.get(state);
    if (!group) continue;
    const text = Buffer.from(bytes).toString('utf8');
    const p = parseLegislator(text, state);
    if (!p) continue;
    const person = 'openstates:' + p.id;
    const since = active.get(state + person);
    const name = people.nameOf(person);
    if (!since || !name) continue;
    const src = urls.safeParse(parseYaml(text, 'legislature'));
    if (!src.success) continue;
    group.push({
      person,
      since,
      names: [name, ...(p.otherNames ?? [])],
      links: [
        people.websiteOf(person) ?? '',
        ...(p.links ?? []),
        ...(src.data.sources ?? []).map((e) => e.url),
      ],
    });
  }
  return index;
}

// Ambiguity excludes every affected profile, including one with a single
// code when another profile claims the same code among several.
export function senatorCodes(state: SenateState, rows: readonly Senator[]) {
  const ids = new Map<string, number>();
  const owners = new Map<string, number>();
  const pairs = new Map<Senator, Set<string>>();
  for (const row of rows) {
    ids.set(row.person, (ids.get(row.person) ?? 0) + 1);
    const codes = new Set<string>();
    for (const link of row.links) {
      const code =
        state === 'VA'
          ? /^https?:\/\/(?:apps\.)?senate\.virginia\.gov\/Senator\/memberpage\.php\?id=S(\d{1,4})$/.exec(
              link,
            )?.[1]
          : /^https?:\/\/(?:www\.)?malegislature\.gov\/Legislators\/Profile\/([A-Z0-9]+)\/?$/i.exec(
              link,
            )?.[1];
      if (code) codes.add(state === 'VA' ? 'S' + code.padStart(4, '0') : code.toUpperCase());
    }
    for (const c of codes) owners.set(c, (owners.get(c) ?? 0) + 1);
    pairs.set(row, codes);
  }
  const out = new Map<string, Senator>();
  for (const [row, codes] of pairs) {
    const [code] = codes;
    if (code && codes.size === 1 && ids.get(row.person) === 1 && owners.get(code) === 1)
      out.set(code, row);
  }
  return out;
}

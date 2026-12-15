// DATA-funding-state-lobbying: `data/funding/states/<ST>/lobbying.yaml`, one state's reviewed
// lobbying table. Employers are named only through its reviewed entries (R1) and officials linked
// only through its reviewed matches (R3); a state whose file is missing or whose `reviewed_on` is
// null builds no rows.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { IsoDateSchema, looksPersonal } from '@citizenrun/shared';
import { EntityKeySchema } from '@citizenrun/shared/kinds';
import { z } from 'zod';
import { PersonKeySchema } from '../../lib/data-files-funding.ts';
import { dataDir } from '../../lib/paths.ts';
import { parseYamlWith } from '../../lib/yaml.ts';
import { normalisePacName } from '../lobbying.ts';

const NAME_MAX = 200;
const name = z.string().trim().min(1).max(NAME_MAX);

const EmployerSchema = z.strictObject({
  key: z.string().regex(/^lobby-employer:[A-Z]{2}:[a-z0-9]+(-[a-z0-9]+)*$/),
  display_name: name,
  spellings: z.array(name).min(1).max(20),
  kind: z.literal('organisation'),
  entity: EntityKeySchema.nullable(),
});

const OfficialSchema = z.strictObject({
  person_key: PersonKeySchema.refine((key) => !key.startsWith('filing:'), 'not a people key'),
  filed_names: z.array(name).min(1).max(20),
  role_text: name.nullable(),
});

export const LobbyingReviewSchema = z
  .strictObject({
    state: z.string().regex(/^[A-Z]{2}$/),
    reviewed_on: IsoDateSchema.nullable(),
    employers: z.array(EmployerSchema).max(5000),
    officials: z.array(OfficialSchema).max(2000),
    not_organisation: z.array(name).max(5000),
  })
  .superRefine((file, ctx) => {
    const keys = new Set<string>();
    const spellings = new Map<string, string>();
    file.employers.forEach((entry, i) => {
      if (!entry.key.startsWith(`lobby-employer:${file.state}:`)) {
        ctx.addIssue({ code: 'custom', path: ['employers', i, 'key'], message: 'another state' });
      }
      if (keys.has(entry.key)) {
        ctx.addIssue({ code: 'custom', path: ['employers', i, 'key'], message: 'repeated key' });
      }
      keys.add(entry.key);
      if (looksPersonal(entry.display_name) || entry.spellings.some((s) => looksPersonal(s))) {
        ctx.addIssue({ code: 'custom', path: ['employers', i], message: 'looks personal' });
      }
      for (const spelling of entry.spellings) {
        const normal = normalisePacName(spelling);
        const owner = spellings.get(normal);
        if (normal === '' || (owner !== undefined && owner !== entry.key)) {
          ctx.addIssue({
            code: 'custom',
            path: ['employers', i, 'spellings'],
            message: normal === '' ? 'a spelling with no word' : 'a spelling of two employers',
          });
        }
        spellings.set(normal, entry.key);
      }
    });
    file.not_organisation.forEach((spelling, i) => {
      if (spellings.has(normalisePacName(spelling))) {
        ctx.addIssue({
          code: 'custom',
          path: ['not_organisation', i],
          message: 'a spelling both listed and not an organisation',
        });
      }
    });
    const people = new Set<string>();
    file.officials.forEach((entry, i) => {
      if (people.has(entry.person_key)) {
        ctx.addIssue({ code: 'custom', path: ['officials', i], message: 'repeated person' });
      }
      people.add(entry.person_key);
    });
  });
export type LobbyingReview = z.infer<typeof LobbyingReviewSchema>;
export type LobbyingEmployerEntry = LobbyingReview['employers'][number];
export type LobbyingOfficialEntry = LobbyingReview['officials'][number];

/** `data/funding/states/<ST>/lobbying.yaml` under `dir`. */
export function lobbyingReviewPath(state: string, dir: string = dataDir()): string {
  return join(dir, 'funding', 'states', state, 'lobbying.yaml');
}

/**
 * The state's table, or null when the file is missing. A file of another state, or one that does
 * not parse, throws DataFileError.
 */
export function loadLobbyingReview(state: string, dir: string = dataDir()): LobbyingReview | null {
  const path = lobbyingReviewPath(state, dir);
  if (!existsSync(path)) {
    return null;
  }
  const label = `data/funding/states/${state}/lobbying.yaml`;
  const file = parseYamlWith(readFileSync(path, 'utf8'), label, LobbyingReviewSchema);
  if (file.state !== state) {
    throw new RangeError(`${label} names another state`);
  }
  return file;
}

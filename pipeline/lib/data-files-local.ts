// The local government files the pipeline reads: the Legistar client list found by discovery
// (`data/legistar-discovery.yaml`). A strict schema, one loader and the writer of the file's text;
// problems are reported by file and path, never by value.
import { readFile } from 'node:fs/promises';
import { isAbsolute, join, relative } from 'node:path';
import { IsoDateSchema, SourceKeySchema, StateCodeSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { dataDir, repoRoot } from './paths.ts';
import { parseYamlWith } from './yaml.ts';

export const LEGISTAR_DISCOVERY_FILE = 'legistar-discovery.yaml';

/** A Legistar client name: the lower-case word in `https://webapi.legistar.com/v1/<client>/`. */
export const LEGISTAR_CLIENT_NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;

/** The answers a listed client can have; a name that is no client is never listed. */
export const LEGISTAR_DISCOVERY_ANSWERS = [
  'ok',
  'token_required',
  'events_not_public',
  'refused',
] as const;
export type LegistarDiscoveryAnswer = (typeof LEGISTAR_DISCOVERY_ANSWERS)[number];

/** The largest number of clients the file may list. */
export const LEGISTAR_DISCOVERY_MAX_CLIENTS = 5000;

export const LegistarDiscoveryClientSchema = z.strictObject({
  client: z.string().regex(LEGISTAR_CLIENT_NAME),
  pid6: z.string().regex(/^\d{6}$/),
  jurisdiction: SourceKeySchema,
  state: StateCodeSchema,
  answer: z.enum(LEGISTAR_DISCOVERY_ANSWERS),
  events_365: z.int().min(0).nullable(),
  last_event_on: IsoDateSchema.nullable(),
  checked_on: IsoDateSchema,
});
export type LegistarDiscoveryClient = z.infer<typeof LegistarDiscoveryClientSchema>;

export const LegistarDiscoveryProgressSchema = z.strictObject({
  pass: z.enum(['A', 'B']),
  done: z.boolean(),
  checked_through: IsoDateSchema,
});
export type LegistarDiscoveryProgress = z.infer<typeof LegistarDiscoveryProgressSchema>;

export const LegistarDiscoverySchema = z
  .strictObject({
    progress: LegistarDiscoveryProgressSchema,
    clients: z.array(LegistarDiscoveryClientSchema).max(LEGISTAR_DISCOVERY_MAX_CLIENTS),
  })
  .superRefine((file, ctx) => {
    const seen = new Set<string>();
    file.clients.forEach((entry, index) => {
      if (seen.has(entry.client)) {
        ctx.addIssue({
          code: 'custom',
          path: ['clients', index, 'client'],
          message: 'the client is listed twice',
        });
      }
      seen.add(entry.client);
    });
  });
export type LegistarDiscovery = z.infer<typeof LegistarDiscoverySchema>;

function labelFor(path: string): string {
  const fromRoot = relative(repoRoot(), path);
  return fromRoot.startsWith('..') || isAbsolute(fromRoot) ? path : fromRoot;
}

/** The path of the client list inside the data folder `dir`. */
export function legistarDiscoveryPath(dir: string = dataDir()): string {
  return join(dir, LEGISTAR_DISCOVERY_FILE);
}

/** Reads and validates `data/legistar-discovery.yaml`; throws DataFileError with every problem. */
export async function loadLegistarDiscovery(dir: string = dataDir()): Promise<LegistarDiscovery> {
  const path = legistarDiscoveryPath(dir);
  return parseYamlWith(await readFile(path, 'utf8'), labelFor(path), LegistarDiscoverySchema);
}

/** A YAML single-quoted scalar. */
function quoted(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

function scalar(value: string | number | null): string {
  if (value === null) {
    return 'null';
  }
  return typeof value === 'number' ? String(value) : quoted(value);
}

const HEADER = [
  '# Legistar Web API clients, found by probing client names derived from the Census Government',
  '# Units Listing (`pnpm pipeline legistar-discover`, merged with `--merge`). Client names, Census',
  '# codes, answers, counts and dates only.',
];

/**
 * The file's text: the header comment, `progress`, then one flow mapping a client in the order
 * given. Every string is single-quoted, so a client name that reads as a number or a boolean stays
 * a string. The value is validated first.
 */
export function renderLegistarDiscovery(file: LegistarDiscovery): string {
  const valid = LegistarDiscoverySchema.parse(file);
  const lines = [
    ...HEADER,
    'progress:',
    `  pass: ${valid.progress.pass}`,
    `  done: ${String(valid.progress.done)}`,
    `  checked_through: ${quoted(valid.progress.checked_through)}`,
  ];
  if (valid.clients.length === 0) {
    lines.push('clients: []');
  } else {
    lines.push('clients:');
    for (const entry of valid.clients) {
      const fields = (Object.keys(LegistarDiscoveryClientSchema.shape) as (keyof typeof entry)[])
        .map((key) => `${key}: ${scalar(entry[key])}`)
        .join(', ');
      lines.push(`  - { ${fields} }`);
    }
  }
  return `${lines.join('\n')}\n`;
}

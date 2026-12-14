// The fundraising and volunteer platforms of `data/campaign-platforms.yaml` (PIPE-campaign-links
// source 3): a donate or volunteer link off the campaign's own domain is kept only when its
// host is one of these, or a subdomain of one, and the platform serves that kind of link.
import { join } from 'node:path';
import { IsoDateSchema, SafeUrlSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { dataDir } from '../lib/paths.ts';
import { readYamlFile } from '../lib/yaml.ts';

export const PLATFORMS_FILE = 'campaign-platforms.yaml';

const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

export const PlatformKindSchema = z.enum(['donate', 'volunteer']);
export type PlatformKind = z.infer<typeof PlatformKindSchema>;

export const PlatformSchema = z.strictObject({
  host: z.string().max(253).regex(HOST),
  name: z.string().min(1).max(100),
  kinds: z.array(PlatformKindSchema).min(1).max(2),
  terms_url: SafeUrlSchema.nullable(), // null: the platform's site refused the request on read_on
  read_on: IsoDateSchema,
  notes: z.string().min(1).max(1000).optional(),
});
export type Platform = z.infer<typeof PlatformSchema>;

export const PlatformsFileSchema = z
  .strictObject({ platforms: z.array(PlatformSchema).min(1).max(100) })
  .refine(
    (file) => new Set(file.platforms.map((p) => p.host)).size === file.platforms.length,
    'each host is listed once',
  );

/** Reads and validates the platforms file. */
export async function loadPlatforms(
  path: string = join(dataDir(), PLATFORMS_FILE),
): Promise<readonly Platform[]> {
  return (await readYamlFile(path, PlatformsFileSchema)).platforms;
}

/** The platform `host` belongs to (the listed host or a subdomain of it), or null. */
export function platformOf(host: string, platforms: readonly Platform[]): Platform | null {
  const name = host.toLowerCase().replace(/\.$/, '');
  return (
    platforms.find((platform) => name === platform.host || name.endsWith(`.${platform.host}`)) ??
    null
  );
}

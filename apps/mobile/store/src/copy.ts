// DS-store-assets: the store listing copy. The file holds two placeholders and no product name:
// {{appName}} is the brand's production display name, and {{govSources}} is the list of
// government sources the credits page holds (D-354).
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { z } from 'zod';

import type { StoreShotId } from '../shots.ts';

export type StoreCopy = {
  appStore: Record<'name' | 'subtitle' | 'promotionalText' | 'description' | 'keywords', string>;
  googlePlay: Record<'title' | 'shortDescription' | 'fullDescription', string>;
  shots: Record<StoreShotId, string>;
};

/** Each store's field limits, in characters; the App Store counts its keywords in UTF-8 bytes. */
export const STORE_LIMITS = {
  appStore: { name: 30, subtitle: 30, promotionalText: 170, description: 4000, keywordsBytes: 100 },
  googlePlay: { title: 30, shortDescription: 80, fullDescription: 4000 },
} as const;

const StoreCopySchema = z.strictObject({
  appStore: z.strictObject({
    name: z.string().min(1),
    subtitle: z.string().min(1),
    promotionalText: z.string().min(1),
    description: z.string().min(1),
    keywords: z.string().min(1),
  }),
  googlePlay: z.strictObject({
    title: z.string().min(1),
    shortDescription: z.string().min(1),
    fullDescription: z.string().min(1),
  }),
  shots: z.strictObject({
    home: z.string().min(1),
    office: z.string().min(1),
    exploreMap: z.string().min(1),
    runPlan: z.string().min(1),
    campaigns: z.string().min(1),
    thread: z.string().min(1),
  }),
});

/** Reads `copy.<locale>.json` beside the store folder's sources and checks its shape. */
export function loadStoreCopy(locale: 'en'): StoreCopy {
  const file = path.join(import.meta.dirname, '..', `copy.${locale}.json`);
  return StoreCopySchema.parse(JSON.parse(readFileSync(file, 'utf8')));
}

/**
 * Normalizes a `.gov` URL to its registrable `.gov` apex origin (for example
 * `https://www.fec.gov/` and `https://api.open.fec.gov/` both become `https://fec.gov/`), or
 * returns `null` when the host is not under `.gov`.
 */
export function govSourceDomain(url: string): string | null {
  const { hostname } = new URL(url);
  const lower = hostname.toLowerCase();
  if (!lower.endsWith('.gov')) return null;
  const labels = lower.split('.');
  if (labels.length < 2) return null;
  return `https://${labels.slice(-2).join('.')}/`;
}

/**
 * The registrable `.gov` domain of each government credit, once each, in the credits' order: the
 * government sources the store listing names within Google Play's 4,000-character limit.
 */
export function govSourceUrls(credits: readonly { url: string | null }[]): string[] {
  const urls: string[] = [];
  for (const { url } of credits) {
    if (url === null) continue;
    const domain = govSourceDomain(url);
    if (domain !== null && !urls.includes(domain)) {
      urls.push(domain);
    }
  }
  return urls;
}

const PLACEHOLDER = /\{\{([^{}]*)\}\}/g;

/** Fills {{appName}} and {{govSources}}, one `- <url>` line per source; throws on any other. */
export function renderStoreCopy(
  copy: StoreCopy,
  values: { appName: string; govSources: readonly string[] },
): StoreCopy {
  const sources = values.govSources.map((url) => `- ${url}`).join('\n');
  const fill = (text: string): string => {
    const filled = text.replace(PLACEHOLDER, (whole, name: string) => {
      if (name === 'appName') return values.appName;
      if (name === 'govSources') return sources;
      throw new Error(`Unknown placeholder ${whole} in the store copy.`);
    });
    if (filled.includes('{{') || filled.includes('}}')) {
      throw new Error('A placeholder in the store copy is not closed.');
    }
    return filled;
  };
  const fillAll = <K extends string>(fields: Record<K, string>): Record<K, string> => {
    const out = { ...fields };
    for (const key of Object.keys(fields) as K[]) {
      out[key] = fill(fields[key]);
    }
    return out;
  };
  return {
    appStore: fillAll(copy.appStore),
    googlePlay: fillAll(copy.googlePlay),
    shots: fillAll(copy.shots),
  };
}

// CLI runner for the nightly DNS site-health monitor.
// Reads listed hosts from a JSON/NDJSON target file (or stdin), compares against yesterday's
// snapshot JSON if present, queries two independent recursive DNS resolvers at a gentle rate
// limit, writes today's snapshot and queue report, and logs counts only.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createNodeDnsResolver,
  formatSiteHealthSummary,
  runSiteHealthCheck,
  type SiteHealthSnapshot,
  type SiteHealthTarget,
} from './site-health.ts';

type CliArgs = {
  readonly targetsPath: string | null;
  readonly yesterdayPath: string | null;
  readonly outPath: string | null;
  readonly hostsPerSecond: number;
  readonly includeNs: boolean | undefined;
  readonly primaryServer: string;
  readonly secondaryServer: string;
};

function parseArgs(argv: readonly string[]): CliArgs {
  let targetsPath: string | null = null;
  let yesterdayPath: string | null = null;
  let outPath: string | null = null;
  let hostsPerSecond = 4;
  let includeNs: boolean | undefined;
  let primaryServer = '1.1.1.1';
  let secondaryServer = '8.8.8.8';

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === '--targets' && next !== undefined) {
      targetsPath = next;
      i += 1;
    } else if (arg === '--yesterday' && next !== undefined) {
      yesterdayPath = next;
      i += 1;
    } else if (arg === '--out' && next !== undefined) {
      outPath = next;
      i += 1;
    } else if (arg === '--rate' && next !== undefined) {
      const n = Number(next);
      if (Number.isFinite(n) && n > 0) hostsPerSecond = n;
      i += 1;
    } else if (arg === '--include-ns') {
      includeNs = true;
    } else if (arg === '--no-ns') {
      includeNs = false;
    } else if (arg === '--primary-dns' && next !== undefined) {
      primaryServer = next;
      i += 1;
    } else if (arg === '--secondary-dns' && next !== undefined) {
      secondaryServer = next;
      i += 1;
    }
  }
  return {
    targetsPath,
    yesterdayPath,
    outPath,
    hostsPerSecond,
    includeNs,
    primaryServer,
    secondaryServer,
  };
}

async function loadTargets(path: string | null): Promise<readonly SiteHealthTarget[]> {
  if (path === null) return [];
  const raw = await readFile(path, 'utf8');
  const trimmed = raw.trim();
  if (trimmed === '') return [];
  if (trimmed.startsWith('[')) {
    return JSON.parse(trimmed) as SiteHealthTarget[];
  }
  return trimmed
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as SiteHealthTarget);
}

async function loadYesterday(path: string | null): Promise<SiteHealthSnapshot | null> {
  if (path === null) return null;
  try {
    const raw = await readFile(path, 'utf8');
    return JSON.parse(raw) as SiteHealthSnapshot;
  } catch {
    return null;
  }
}

export async function runSiteHealthCli(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv);
  const targets = await loadTargets(args.targetsPath);
  const yesterday = await loadYesterday(args.yesterdayPath);
  const report = await runSiteHealthCheck({
    targets,
    yesterday,
    now: new Date(),
    primaryResolver: createNodeDnsResolver('primary', args.primaryServer),
    secondaryResolver: createNodeDnsResolver('secondary', args.secondaryServer),
    hostsPerSecond: args.hostsPerSecond,
    includeNs: args.includeNs,
  });
  if (args.outPath !== null) {
    await mkdir(dirname(args.outPath), { recursive: true });
    await writeFile(args.outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  }
  process.stdout.write(`${formatSiteHealthSummary(report)}\n`);
  return 0;
}

const entry = process.argv[1];
if (entry !== undefined && resolve(entry) === fileURLToPath(import.meta.url)) {
  process.exitCode = await runSiteHealthCli(process.argv.slice(2));
}

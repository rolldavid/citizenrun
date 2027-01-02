// Puts the encryption of the private chats into the phone apps: fetches its source at the commit that
// apps/mobile/phone-core.json names, builds the libraries and lays the finished Expo module into
// apps/mobile/modules/protected-core, which is never committed. Without that folder the apps build as before
// and have no private chats.
// The pin fixes what goes in: the commit, its lock file, the Rust and the NDK. The libraries do not come out the
// same in every place, so the build itself writes their checksums down beside them.
//   pnpm phone:core ios|android|all
// Libraries that were built before for the same pin are taken again. Prints what is wrong and exits 1.
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { run } from './lib/exec.ts';
import { repoRoot } from './lib/repo-root.ts';

const Sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const FileName = z.string().regex(/^[\w.-]+(?:\/[\w.-]+)+$/);
const Pin = z.strictObject({
  repository: z.string().regex(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\.git$/),
  commit: z.string().regex(/^[0-9a-f]{40}$/),
  /** The Rust of that commit, and the NDK it was built with for Android. */
  toolchain: z.string().regex(/^\d+\.\d+\.\d+$/),
  ndk: z.string().regex(/^\d+\.\d+\.\d+$/),
  cargoLock: Sha256,
  /** The files each build leaves, and no other. */
  ios: z.array(FileName).min(1),
  android: z.array(FileName).min(1),
});
export type PhoneCorePin = z.infer<typeof Pin>;
/** What a build writes beside its libraries: of which pin they are, and the checksum of each. */
const Built = z.strictObject({ pin: Pin, files: z.record(FileName, Sha256) });

export const PLATFORMS = ['ios', 'android'] as const;
export type PhonePlatform = (typeof PLATFORMS)[number];

const PIN_FILE = 'apps/mobile/phone-core.json';
const WORK = '.phone-core';
const MODULE = 'apps/mobile/modules/protected-core';
const CORE = 'packages/protected-core';
/** Where the build of a platform leaves its libraries, from the Expo module's folder on. */
const LIBRARIES: Readonly<Record<PhonePlatform, string>> = {
  ios: 'ios',
  android: 'android/src/main/jniLibs',
};
/** What Xcode writes beside the libraries, each time in another order: it names them, and nothing else. */
const UNCHECKED = 'ProtectedCoreRust.xcframework/Info.plist';

export const readPin = (root: string): PhoneCorePin =>
  Pin.parse(JSON.parse(readFileSync(join(root, PIN_FILE), 'utf8')));

const sha256 = (path: string): string =>
  createHash('sha256').update(readFileSync(path)).digest('hex');

function filesIn(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)))
    .sort();
}

/** What is wrong with the names of the libraries in `dir`: one is missing, or one is not expected. */
export function libraryProblems(dir: string, names: readonly string[]): string[] {
  const there = existsSync(dir) ? filesIn(dir) : [];
  return [
    ...names.filter((name) => !there.includes(name)).map((name) => `${name} is missing`),
    ...there
      .filter((name) => !names.includes(name) && name !== UNCHECKED)
      .map((name) => `${name} is not expected`),
  ];
}

const sumsOf = (dir: string, names: readonly string[]): Record<string, string> =>
  Object.fromEntries(names.map((name) => [name, sha256(join(dir, name))]));

/** Whether these libraries were built for this very pin, and are as the build left them. */
function isBuilt(dir: string, platform: PhonePlatform, pin: PhoneCorePin): boolean {
  const note = `${dir}.json`;
  if (!existsSync(note) || libraryProblems(dir, pin[platform]).length > 0) return false;
  const built = Built.safeParse(JSON.parse(readFileSync(note, 'utf8')));
  return built.success && isDeepStrictEqual(built.data, { pin, files: sumsOf(dir, pin[platform]) });
}

class Problem extends Error {}

async function mustRun(
  command: string,
  args: readonly string[],
  cwd: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<void> {
  const { code } = await run(command, args, { cwd, env, inherit: true });
  if (code !== 0) throw new Problem(`${command} ${args[0] ?? ''} ended with ${String(code)}`);
}
async function git(cwd: string, ...args: string[]): Promise<string> {
  const { code, stdout } = await run('git', args, { cwd });
  if (code !== 0) throw new Problem(`git ${args[0] ?? ''} ended with ${String(code)}`);
  return stdout.trim();
}

/** The source at exactly that commit, without a change. */
async function fetchSource(pin: PhoneCorePin, dir: string): Promise<void> {
  const isThere =
    existsSync(join(dir, '.git')) &&
    (await run('git', ['rev-parse', 'HEAD'], { cwd: dir })).stdout.trim() === pin.commit;
  if (!isThere) {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    await git(dir, 'init', '--quiet');
    await git(dir, 'fetch', '--quiet', '--depth', '1', pin.repository, pin.commit);
    await git(dir, 'checkout', '--quiet', '--detach', 'FETCH_HEAD');
  }
  if ((await git(dir, 'rev-parse', 'HEAD')) !== pin.commit) {
    throw new Problem('the source is not at the commit of the pin');
  }
  if ((await git(dir, 'status', '--porcelain')) !== '') {
    throw new Problem(`somebody has changed the source in ${dir}`);
  }
  if (sha256(join(dir, CORE, 'Cargo.lock')) !== pin.cargoLock) {
    throw new Problem('Cargo.lock is not the one of the pin');
  }
  const toolchain = readFileSync(join(dir, CORE, 'rust-toolchain.toml'), 'utf8');
  if (!toolchain.includes(`channel = "${pin.toolchain}"`)) {
    throw new Problem('the source asks for another Rust than the pin');
  }
}

function buildEnv(platform: PhonePlatform, pin: PhoneCorePin): Record<string, string | undefined> {
  // What somebody has set for other Rust code would change the libraries.
  const env = { ...process.env, RUSTFLAGS: undefined, CARGO_TARGET_DIR: undefined };
  if (platform === 'ios') return env;
  const sdk = process.env.ANDROID_HOME ?? '';
  const ndk = join(sdk, 'ndk', pin.ndk);
  if (sdk === '' || !existsSync(ndk)) {
    throw new Problem(`Android's NDK ${pin.ndk} is missing under ANDROID_HOME`);
  }
  return { ...env, ANDROID_NDK_HOME: ndk };
}

const FOLDER_OF: Readonly<Record<PhonePlatform, 'apple' | 'android'>> = {
  ios: 'apple',
  android: 'android',
};

/**
 * Lays the module there: of each platform that was built its sources, as they stand in the commit, and its
 * libraries. A platform without libraries is left out, or its app would not compile.
 */
export async function layModule(
  source: string,
  target: string,
  built: readonly { platform: PhonePlatform; dir: string }[],
): Promise<void> {
  const config = JSON.parse(
    readFileSync(join(source, 'expo-module.config.json'), 'utf8'),
  ) as Record<string, unknown>;
  const mine = built.map(({ platform }) => FOLDER_OF[platform]);
  const others = Object.values(FOLDER_OF).filter((name) => !mine.includes(name));
  const own = Object.fromEntries(
    Object.entries(config).filter(([name]) => !others.some((other) => other === name)),
  );
  const folders = built.map(({ platform }) => platform);
  const names = (await git(source, 'ls-files', '-z', 'package.json', ...folders)).split('\0');
  rmSync(target, { recursive: true, force: true });
  for (const name of names) if (name !== '') cpSync(join(source, name), join(target, name));
  writeFileSync(
    join(target, 'expo-module.config.json'),
    `${JSON.stringify({ ...own, platforms: mine }, null, 2)}\n`,
  );
  for (const { platform, dir } of built) {
    cpSync(dir, join(target, LIBRARIES[platform]), { recursive: true });
  }
}

export async function phoneCore(root: string, wanted: readonly PhonePlatform[]): Promise<void> {
  const pin = readPin(root);
  const source = join(root, WORK, 'source');
  const expo = join(source, CORE, 'expo');
  const keptIn = (platform: PhonePlatform): string => join(root, WORK, 'built', platform);
  await fetchSource(pin, source);
  for (const platform of wanted) {
    const kept = keptIn(platform);
    if (isBuilt(kept, platform, pin)) {
      console.log(`${platform}: taken again, built before`);
      continue;
    }
    await mustRun('rustup', ['toolchain', 'install', pin.toolchain, '--profile', 'minimal'], root);
    await mustRun(
      'sh',
      [`phone/build-${platform}.sh`],
      join(source, CORE),
      buildEnv(platform, pin),
    );
    rmSync(kept, { recursive: true, force: true });
    rmSync(`${kept}.json`, { force: true });
    const made = join(expo, LIBRARIES[platform]);
    const isLibrary = (path: string): boolean =>
      platform === 'android' || path === made || path.includes('ProtectedCoreRust.xcframework');
    cpSync(made, kept, { recursive: true, filter: isLibrary });
    const problems = libraryProblems(kept, pin[platform]);
    if (problems.length > 0) throw new Problem(problems.join('\n'));
    const files = sumsOf(kept, pin[platform]);
    writeFileSync(`${kept}.json`, `${JSON.stringify({ pin, files }, null, 2)}\n`);
    for (const [name, sum] of Object.entries(files))
      console.log(`${platform}: built ${name} ${sum}`);
  }
  // One that was laid for the other platform before stays.
  const built = PLATFORMS.map((platform) => ({ platform, dir: keptIn(platform) })).filter(
    ({ platform, dir }) => isBuilt(dir, platform, pin),
  );
  await layModule(expo, join(root, MODULE), built);
}

export async function main(args: readonly string[]): Promise<number> {
  const [asked, ...rest] = args;
  const wanted = PLATFORMS.filter((platform) => asked === 'all' || asked === platform);
  if (wanted.length === 0 || rest.length > 0) {
    console.error('usage: pnpm phone:core ios|android|all');
    return 2;
  }
  try {
    await phoneCore(repoRoot(), wanted);
    return 0;
  } catch (error) {
    if (!(error instanceof Problem)) throw error;
    for (const line of error.message.split('\n')) console.error(`phone-core: ${line}`);
    return 1;
  }
}

const entry = process.argv[1];
if (entry !== undefined && resolve(entry) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}

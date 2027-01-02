import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { libraryProblems, phoneCore, readPin } from './phone-core.ts';
import { repoRoot } from './lib/repo-root.ts';

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');
const put = (root: string, name: string, text: string): void => {
  mkdirSync(dirname(join(root, name)), { recursive: true });
  writeFileSync(join(root, name), text);
};
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'user.name=a', '-c', 'user.email=a@example.test', ...args], {
    cwd,
    encoding: 'utf8',
  }).trim();

const LIBRARY = 'arm64-v8a/lib.so';
const MODULE = 'apps/mobile/modules/protected-core';
let base: string;
let app: string;
let source: string;

/** A build that counts itself and leaves one library. */
const BUILD = `cd "$(dirname "$0")/.."
echo built >> ../../../builds
mkdir -p expo/android/src/main/jniLibs/arm64-v8a
printf '%s' "\${WHAT:-the library}" > expo/android/src/main/jniLibs/${LIBRARY}
`;
const builds = (): number => {
  const path = join(app, '.phone-core/builds');
  return existsSync(path) ? readFileSync(path, 'utf8').trim().split('\n').length : 0;
};

function pin(change: object = {}): void {
  put(
    app,
    'apps/mobile/phone-core.json',
    JSON.stringify({
      repository: 'https://github.com/example/messaging.git',
      commit: git(source, 'rev-parse', 'HEAD'),
      toolchain: '1.2.3',
      ndk: '27.0.1',
      cargoLock: sha256('lock'),
      ios: ['ProtectedCoreRust.xcframework/ios-arm64/lib.a'],
      android: [LIBRARY],
      ...change,
    }),
  );
}

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'phone-core-'));
  [app, source] = [join(base, 'app'), join(base, 'source')];
  for (const [name, text] of Object.entries({
    'packages/protected-core/Cargo.lock': 'lock',
    'packages/protected-core/rust-toolchain.toml': 'channel = "1.2.3"',
    'packages/protected-core/phone/build-android.sh': BUILD,
    'packages/protected-core/expo/.gitignore': 'android/src/main/jniLibs/\n',
    'packages/protected-core/expo/package.json': '{}',
    'packages/protected-core/expo/expo-module.config.json': JSON.stringify({
      platforms: ['apple', 'android'],
      apple: { modules: ['A'] },
      android: { modules: ['B'] },
    }),
    'packages/protected-core/expo/ios/A.swift': 'swift',
    'packages/protected-core/expo/android/build.gradle': 'gradle',
    'packages/protected-core/expo/check/index.js': 'check',
  })) {
    put(source, name, text);
  }
  git(source, 'init', '--quiet');
  git(source, 'add', '.');
  git(source, 'commit', '--quiet', '-m', 'one');
  mkdirSync(join(base, 'sdk/ndk/27.0.1'), { recursive: true });
  vi.stubEnv('ANDROID_HOME', join(base, 'sdk'));
  put(base, 'bin/rustup', '#!/bin/sh\nexit 0\n');
  chmodSync(join(base, 'bin/rustup'), 0o755);
  vi.stubEnv('PATH', `${join(base, 'bin')}:${process.env.PATH ?? ''}`);
  // The repository of the pin is this folder.
  vi.stubEnv('GIT_CONFIG_COUNT', '1');
  vi.stubEnv('GIT_CONFIG_KEY_0', `url.file://${source}.insteadOf`);
  vi.stubEnv('GIT_CONFIG_VALUE_0', 'https://github.com/example/messaging.git');
  pin();
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(base, { recursive: true, force: true });
});

describe('the encryption for the phones', () => {
  it('has a pin that can be read, with libraries for both phones', () => {
    const real = readPin(repoRoot());
    expect(real.ios.some((name) => name.includes('ios-arm64/'))).toBe(true);
    expect(real.android.some((name) => name.startsWith('arm64-v8a/'))).toBe(true);
  });

  it('lays the module of the platform it built, and no other', async () => {
    await phoneCore(app, ['android']);
    expect(readFileSync(join(app, MODULE, 'android/src/main/jniLibs', LIBRARY), 'utf8')).toBe(
      'the library',
    );
    expect(existsSync(join(app, MODULE, 'android/build.gradle'))).toBe(true);
    for (const none of ['ios', 'check']) expect(existsSync(join(app, MODULE, none))).toBe(false);
    expect(JSON.parse(readFileSync(join(app, MODULE, 'expo-module.config.json'), 'utf8'))).toEqual({
      platforms: ['android'],
      android: { modules: ['B'] },
    });
  });

  it('takes what was built before, and builds again what is not it any more', async () => {
    await phoneCore(app, ['android']);
    await phoneCore(app, ['android']);
    expect(builds()).toBe(1);
    put(app, `.phone-core/built/android/${LIBRARY}`, 'another');
    await phoneCore(app, ['android']);
    expect(builds()).toBe(2);
  });

  it('builds again for another pin, whatever lies there', async () => {
    await phoneCore(app, ['android']);
    put(source, 'packages/protected-core/expo/package.json', '{"a":1}');
    git(source, 'commit', '--quiet', '-am', 'two');
    pin();
    await phoneCore(app, ['android']);
    expect(builds()).toBe(2);
    expect(readFileSync(join(app, MODULE, 'package.json'), 'utf8')).toBe('{"a":1}');
  });

  it('lays nothing when the build leaves another file than the pin names', async () => {
    pin({ android: [LIBRARY, 'x86_64/lib.so'] });
    await expect(phoneCore(app, ['android'])).rejects.toThrow('x86_64/lib.so is missing');
    expect(existsSync(join(app, MODULE))).toBe(false);
  });

  it.each([
    ['the lock file', { cargoLock: sha256('other') }, 'Cargo.lock'],
    ['the toolchain', { toolchain: '9.9.9' }, 'another Rust'],
    ['the NDK', { ndk: '28.0.0' }, 'NDK 28.0.0 is missing'],
    ['the commit', { commit: 'a'.repeat(40) }, 'git fetch'],
  ])('builds nothing when it is not %s', async (_what, change, said) => {
    pin(change);
    await expect(phoneCore(app, ['android'])).rejects.toThrow(said);
    expect(builds()).toBe(0);
  });

  it('builds nothing from a source that somebody has changed', async () => {
    await phoneCore(app, ['android']);
    put(app, '.phone-core/source/packages/protected-core/expo/ios/A.swift', 'mine');
    await expect(phoneCore(app, ['android'])).rejects.toThrow('has changed the source');
  });

  it('names a library that is missing, and one nobody expects', () => {
    put(base, 'libraries/x/b.so', 'b');
    expect(libraryProblems(join(base, 'libraries'), ['x/a.so'])).toEqual([
      'x/a.so is missing',
      'x/b.so is not expected',
    ]);
  });
});

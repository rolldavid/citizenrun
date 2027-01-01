import { newSecrets, StateSigner } from '@citizenrun/key-log';
import { existsSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Makes the key in reserve that signs the states of the key log one day, on a computer and not on a server:
//   pnpm --filter @citizenrun/worker exec tsx scripts/make-log-key.ts <absolute path of a new file>
// It asks for no setting, no database and no network. The file gets the private half, which belongs in the
// password manager and never in the repository or on a server before it is needed. The line on the screen
// holds the public half, which the app carries. A path inside a working tree of git is refused.

class InsideGit extends Error {
  constructor() {
    super('That folder belongs to a git repository.');
  }
}

/** A clone has `.git` as a folder, a further working tree as a file. Links are followed. */
function refuseGit(folder: string): void {
  if (existsSync(join(folder, '.git'))) {
    throw new InsideGit();
  }
  const above = dirname(folder);
  if (above !== folder) {
    refuseGit(above);
  }
}

/** Writes a new private key there, which nobody else may read, and gives the public one. */
export function makeLogKey(path: string): { signer: string } {
  refuseGit(realpathSync(dirname(path)));
  const { signer } = newSecrets();
  // `wx`: a file that is there is never written over, for it may hold the only copy of a key.
  writeFileSync(path, signer, { flag: 'wx', mode: 0o600 });
  return { signer: new StateSigner(signer).publicKey };
}

function main([path, ...rest]: readonly string[]): number {
  if (path === undefined || !path.startsWith('/') || rest.length > 0) {
    process.stderr.write('usage: make-log-key.ts <absolute path of a new file>\n');
    return 2;
  }
  try {
    process.stdout.write(`${JSON.stringify(makeLogKey(path))}\n`);
    return 0;
  } catch (error) {
    if (error instanceof InsideGit) {
      process.stderr.write('refused: that folder belongs to a git repository.\n');
      return 1;
    }
    const isThere = error instanceof Error && 'code' in error && error.code === 'EEXIST';
    process.stderr.write(
      isThere ? 'refused: that file is there already.\n' : 'the file could not be written.\n',
    );
    return 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exitCode = main(process.argv.slice(2));
}

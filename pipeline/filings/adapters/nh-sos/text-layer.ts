// Writes one saved New Hampshire list's text layer, without its address columns, for `filings
// seed` to store (the PDF itself is never stored as a filing snapshot). Prints counts only: never a
// name or any other value of the list.
//
// pnpm --filter @citizenrun/pipeline exec tsx filings/adapters/nh-sos/text-layer.ts --in <pdf> --out <txt>
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { nhTextLayer } from './layout.ts';

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { in: { type: 'string' }, out: { type: 'string' } },
    strict: true,
  });
  if (values.in === undefined || values.out === undefined) {
    throw new Error('usage: text-layer.ts --in <pdf> --out <txt>');
  }
  const text = await nhTextLayer(new Uint8Array(readFileSync(values.in)));
  writeFileSync(values.out, text, 'utf8');
  const lines = text.split('\n');
  process.stdout.write(
    `${JSON.stringify({
      pages: lines.filter((line) => line.startsWith('#PAGE\t')).length,
      rows: lines.filter((line) => !line.startsWith('#')).length,
      bytes: Buffer.byteLength(text, 'utf8'),
    })}\n`,
  );
}

if (realpathSync(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  await main();
}

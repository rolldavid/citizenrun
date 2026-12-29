// Compresses the web export once, for the API's image, and checks what was written (E-WEB-04):
//   pnpm --filter @citizenrun/api run pack:web
// Reads apps/mobile/dist and writes apps/api/dist/web-export. Exits 1 when the export lacks a chunk
// that its page or another chunk asks for.
import { fileURLToPath } from 'node:url';
import { ExportIncompleteError, packExport, readPackedExport } from '../src/web/packed-export.ts';

const root = fileURLToPath(new URL('../../mobile/dist', import.meta.url));
const packDir = fileURLToPath(new URL('../dist/web-export', import.meta.url));

async function main(): Promise<number> {
  try {
    const { files } = await packExport(root, packDir);
    const read = await readPackedExport(root, packDir, { everyByte: true });
    if (!read.ok) {
      process.stderr.write(`pack-web-export: ${read.problem} ${read.file ?? ''}\n`);
      return 1;
    }
    process.stdout.write(
      `pack-web-export: ${String(files)} files, ${String(read.copies.size)} of them compressed\n`,
    );
    return 0;
  } catch (error) {
    if (error instanceof ExportIncompleteError) {
      process.stderr.write(`pack-web-export: the export lacks ${error.missing.join(', ')}\n`);
      return 1;
    }
    throw error;
  }
}

process.exitCode = await main();

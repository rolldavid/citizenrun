import { refusalOfChatFile } from './chat-file.ts';

// The whole of the process that `checkChatFile` starts for one file: it reads the bytes, answers and
// ends. It is built into a file of its own beside the worker.

const chunks: Buffer[] = [];
for await (const chunk of process.stdin) {
  chunks.push(chunk as Buffer);
}
process.stdout.write(
  JSON.stringify(refusalOfChatFile(Buffer.concat(chunks), process.argv[2] ?? '')),
);

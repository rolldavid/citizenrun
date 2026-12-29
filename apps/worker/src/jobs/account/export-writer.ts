import type { FileHandle } from 'node:fs/promises';
import { ExportFileSchema } from '@citizenrun/shared';
import type { ExportFile } from '@citizenrun/shared';

type Section = keyof ExportFile;

/** The sections that are lists, and one element of each. */
type ListSection = {
  [K in Section]: ExportFile[K] extends readonly unknown[] ? K : never;
}[Section];
export type ExportElement<K extends ListSection> = ExportFile[K][number];

/** Text is handed to the file system in pieces of about this many characters. */
const BUFFER_LENGTH = 64 * 1024;

const SECTIONS = Object.keys(ExportFileSchema.shape) as Section[]; // the keys of ExportFile

/** The element schema of a list section; its type is the element's. */
function elementSchema(section: ListSection): { parse(value: unknown): unknown } {
  return ExportFileSchema.shape[section].element;
}

/**
 * Writes an ExportFile to an open file section by section, in the order of the schema, holding no
 * more than one buffer of it. Every section, or every element of a list, is parsed with the schema
 * before it is written, so the bytes are those of `JSON.stringify(ExportFileSchema.parse(file))`.
 * A parse failure is a defect: it is thrown, and nothing is uploaded.
 */
export class ExportFileWriter {
  readonly #file: FileHandle;
  #buffer = '';
  #bytes = 0;
  #written = 0;

  constructor(file: FileHandle) {
    this.#file = file;
  }

  /** A whole section at once. */
  async section<K extends Section>(section: K, value: ExportFile[K]): Promise<void> {
    const parsed: unknown = ExportFileSchema.shape[section].parse(value);
    this.#begin(section);
    await this.#write(JSON.stringify(parsed));
  }

  /** A list section, whose elements `fill` adds one after another. */
  async list<K extends ListSection>(
    section: K,
    fill: (add: (element: ExportElement<K>) => Promise<void>) => Promise<void>,
  ): Promise<void> {
    const schema = elementSchema(section);
    this.#begin(section);
    let separator = '[';
    await fill(async (element) => {
      await this.#write(separator + JSON.stringify(schema.parse(element)));
      separator = ',';
    });
    await this.#write(separator === '[' ? '[]' : ']');
  }

  /**
   * The conversations, whose messages can be as many as all the other sections together: `fill` gives
   * each message with its conversation, those of one conversation after another.
   */
  async conversations(
    fill: (
      add: (
        conversation: Pick<ExportElement<'conversations'>, 'id' | 'otherHandle'>,
        message: ExportElement<'conversations'>['messages'][number],
      ) => Promise<void>,
    ) => Promise<void>,
  ): Promise<void> {
    const schema = ExportFileSchema.shape.conversations.element;
    this.#begin('conversations');
    let open = ''; // the id of the conversation being written
    await fill(async ({ id, otherHandle }, message) => {
      const { messages, ...head } = schema.parse({ id, otherHandle, messages: [message] });
      let before = ',';
      if (open !== id) {
        // `messages` is the last key of a conversation.
        before = `${open === '' ? '[' : ']},'}${JSON.stringify(head).slice(0, -1)},"messages":[`;
        open = id;
      }
      await this.#write(before + JSON.stringify(messages).slice(1, -1));
    });
    await this.#write(open === '' ? '[]' : ']}]');
  }

  /** Ends the file and returns its size in bytes; throws when a section is missing. */
  async end(): Promise<number> {
    if (this.#written !== SECTIONS.length) {
      throw new Error('The export file lacks a section.');
    }
    this.#buffer += '}';
    await this.#flush();
    return this.#bytes;
  }

  #begin(section: Section): void {
    if (SECTIONS[this.#written] !== section) {
      throw new Error('A section of the export file is out of order.');
    }
    this.#buffer += `${this.#written === 0 ? '{' : ','}${JSON.stringify(section)}:`;
    this.#written += 1;
  }

  async #write(text: string): Promise<void> {
    this.#buffer += text;
    if (this.#buffer.length >= BUFFER_LENGTH) {
      await this.#flush();
    }
  }

  async #flush(): Promise<void> {
    // JSON.stringify escapes a lone surrogate, so no character is ever cut between two pieces.
    const bytes = Buffer.from(this.#buffer, 'utf8');
    this.#buffer = '';
    this.#bytes += bytes.length;
    await this.#file.appendFile(bytes);
  }
}

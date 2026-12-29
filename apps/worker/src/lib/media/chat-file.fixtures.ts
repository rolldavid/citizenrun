import { crc32, deflateRawSync } from 'node:zlib';

// Documents for the tests of files in chats, made here part by part.

export type ZipPart = {
  name: string;
  text?: string;
  bytes?: Buffer;
  stored?: boolean;
  /** What the zip says the part unpacks to, when that is not true. */
  claimedSize?: number;
  flags?: number;
  localName?: string;
};

export function zipOf(parts: readonly ZipPart[]): Buffer {
  const files: Buffer[] = [];
  const directory: Buffer[] = [];
  let at = 0;
  for (const part of parts) {
    const content = part.bytes ?? Buffer.from(part.text ?? '', 'utf8');
    const packed = part.stored === true ? content : deflateRawSync(content);
    const name = Buffer.from(part.name, 'utf8');
    const localName = Buffer.from(part.localName ?? part.name, 'utf8');
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0);
    common.writeUInt16LE(part.flags ?? 0x0800, 2);
    common.writeUInt16LE(part.stored === true ? 0 : 8, 4);
    common.writeUInt32LE(crc32(content), 10);
    common.writeUInt32LE(packed.length, 14);
    common.writeUInt32LE(part.claimedSize ?? content.length, 18);
    common.writeUInt16LE(localName.length, 22);
    const file = Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), common, localName, packed]);
    const central = Buffer.alloc(46);
    central.write('PK\x01\x02', 0, 'latin1');
    central.writeUInt16LE(20, 4);
    common.copy(central, 6);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(at, 42);
    files.push(file);
    directory.push(central, name);
    at += file.length;
  }
  const list = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 0, 'latin1');
  end.writeUInt16LE(parts.length, 8);
  end.writeUInt16LE(parts.length, 10);
  end.writeUInt32LE(list.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...files, list, end]);
}

const OFFICE = 'application/vnd.openxmlformats-officedocument.';
const MAIN = {
  docx: { part: 'word/document.xml', type: `${OFFICE}wordprocessingml.document` },
  xlsx: { part: 'xl/workbook.xml', type: `${OFFICE}spreadsheetml.sheet` },
  pptx: { part: 'ppt/presentation.xml', type: `${OFFICE}presentationml.presentation` },
} as const;

export const OFFICE_TYPES = {
  docx: MAIN.docx.type,
  xlsx: MAIN.xlsx.type,
  pptx: MAIN.pptx.type,
} as const;

const RELATION = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

export function typesPart(kind: keyof typeof MAIN, more = '', mainType?: string): ZipPart {
  const { part, type } = MAIN[kind];
  return {
    name: '[Content_Types].xml',
    text: `<?xml version="1.0" encoding="UTF-8"?><Types><Default Extension="xml" ContentType="application/xml"/>${more}<Override PartName="/${part}" ContentType="${mainType ?? `${type}.main+xml`}"/></Types>`,
  };
}

export function relationsPart(name: string, relations: string): ZipPart {
  return {
    name,
    text: `<?xml version="1.0"?><Relationships>${relations}</Relationships>`,
  };
}

export function relation(type: string, target: string, mode?: string): string {
  const outside = mode === undefined ? '' : ` TargetMode="${mode}"`;
  return `<Relationship Id="r1" Type="${RELATION}/${type}" Target="${target}"${outside}/>`;
}

/** A small document that opens, with whatever else a test puts into it. */
export function officeFile(kind: keyof typeof MAIN, more: readonly ZipPart[] = []): Buffer {
  return zipOf([
    typesPart(kind),
    relationsPart('_rels/.rels', relation('officeDocument', MAIN[kind].part)),
    { name: MAIN[kind].part, text: '<?xml version="1.0"?><main>Meeting notes</main>' },
    ...more,
  ]);
}

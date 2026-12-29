import { crc32, deflateRawSync, deflateSync } from 'node:zlib';

// Documents for the tests of files in chats, made here part by part.

export type ZipPart = {
  name: string;
  text?: string;
  bytes?: Buffer;
  stored?: boolean;
  /** Its packed bytes, where a test packs them itself. */
  packed?: Buffer;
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
    const packed = part.packed ?? (part.stored === true ? content : deflateRawSync(content));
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

/**
 * A small PDF. Of `packed` each is the text of one object in an object stream, whose dictionary is
 * `dictionary` where a test writes its own.
 */
export function pdfFile(
  options: {
    objects?: readonly (string | Buffer)[];
    packed?: readonly string[];
    /** Where the last packed object is said to begin: this far into the text of it. */
    into?: number;
    dictionary?: string;
    trailer?: string;
  } = {},
): Buffer {
  const { objects = [], packed = [], trailer = '' } = options;
  const parts: Buffer[] = [Buffer.from('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
  const all: (string | Buffer)[] = [
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[]/Count 0>>',
  ];
  all.push(...objects);
  if (packed.length > 0) {
    let at = 0;
    const places = packed.map((text, n) => {
      const into = n === packed.length - 1 ? (options.into ?? 0) : 0;
      const place = `${String(n + 100)} ${String(at + into)}`;
      at += text.length + 1;
      return place;
    });
    const head = `${places.join(' ')} `;
    const data = deflateSync(Buffer.from(`${head}${packed.join(' ')}`, 'latin1'));
    const dictionary =
      options.dictionary ??
      `<</Type/ObjStm/N ${String(packed.length)}/First ${String(head.length)}/Filter/FlateDecode/Length ${String(data.length)}>>`;
    all.push(
      Buffer.concat([
        Buffer.from(`${dictionary}stream\r\n`, 'latin1'),
        data,
        Buffer.from('\nendstream'),
      ]),
    );
  }
  for (const [n, object] of all.entries()) {
    parts.push(
      Buffer.from(`${String(n + 1)} 0 obj\n`),
      typeof object === 'string' ? Buffer.from(object, 'latin1') : object,
      Buffer.from('\nendobj\n'),
    );
  }
  parts.push(Buffer.from(`trailer\n<</Root 1 0 R${trailer}>>\n%%EOF\n`));
  return Buffer.concat(parts);
}

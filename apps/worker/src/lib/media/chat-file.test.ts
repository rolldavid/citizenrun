import { describe, expect, it } from 'vitest';
import {
  OFFICE_TYPES,
  officeFile,
  relation,
  relationsPart,
  typesPart,
  zipOf,
} from './chat-file.fixtures.ts';
import { refusalOfChatFile } from './chat-file.ts';

const PDF = 'application/pdf';
const { docx, xlsx, pptx } = OFFICE_TYPES;
const pdf = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF');
const RELS = 'word/_rels/document.xml.rels';

describe('what a file in a chat is', () => {
  it('takes each kind when it is what it says', () => {
    expect(refusalOfChatFile(pdf, PDF)).toBeNull();
    expect(refusalOfChatFile(Buffer.from('Straße, 2 € \u{1F5F3}\n'), 'text/plain')).toBeNull();
    expect(refusalOfChatFile(Buffer.from('a,b\r\n1,2\r\n'), 'text/csv')).toBeNull();
    for (const [kind, type] of Object.entries(OFFICE_TYPES)) {
      expect(
        refusalOfChatFile(officeFile(kind as keyof typeof OFFICE_TYPES), type),
        kind,
      ).toBeNull();
    }
  });

  it('refuses a file under the type of another', () => {
    const program = Buffer.from('MZ\x90\x00\x03\x00', 'latin1');
    const page = Buffer.from('<!doctype html><script>1</script>');
    for (const type of [PDF, docx, xlsx, pptx]) {
      expect(refusalOfChatFile(program, type), type).toBe('bad_type');
      expect(refusalOfChatFile(page, type), type).toBe('bad_type');
      expect(refusalOfChatFile(Buffer.alloc(0), type), type).toBe('bad_type');
    }
    expect(refusalOfChatFile(pdf, docx)).toBe('bad_type');
    expect(refusalOfChatFile(officeFile('docx'), PDF)).toBe('bad_type');
    expect(refusalOfChatFile(officeFile('docx'), xlsx)).toBe('bad_type');
    expect(refusalOfChatFile(zipOf([{ name: 'a.txt', text: 'a' }]), docx)).toBe('bad_type');
    expect(refusalOfChatFile(pdf, 'application/zip')).toBe('bad_type');
  });

  it('refuses text that is no text', () => {
    expect(refusalOfChatFile(Buffer.from('a\0b'), 'text/plain')).toBe('bad_type');
    expect(refusalOfChatFile(Buffer.from([0x61, 0xff, 0xfe]), 'text/csv')).toBe('bad_type');
    expect(refusalOfChatFile(Buffer.from([0xff, 0xfe, 0x61, 0x00]), 'text/plain')).toBe('bad_type');
  });

  it('refuses a document with macros, under any of the ways to carry them', () => {
    const vba = { name: 'word/vbaProject.bin', text: 'x' };
    expect(refusalOfChatFile(officeFile('docx', [vba]), docx)).toBe('macros');
    const otherCase = { name: 'word/VBAPROJECT.BIN', text: 'x' };
    expect(refusalOfChatFile(officeFile('docx', [otherCase]), docx)).toBe('macros');
    const sheet = { name: 'xl/macrosheets/sheet1.xml', text: '<x/>' };
    expect(refusalOfChatFile(officeFile('xlsx', [sheet]), xlsx)).toBe('macros');
    const control = { name: 'word/activeX/activeX1.xml', text: '<x/>' };
    expect(refusalOfChatFile(officeFile('docx', [control]), docx)).toBe('macros');
    // The part has a harmless name, and only the description or a link says what it is.
    const main = { name: 'word/document.xml', text: '<x/>' };
    const enabled = 'application/vnd.ms-word.document.macroEnabled.main+xml';
    expect(refusalOfChatFile(zipOf([typesPart('docx', '', enabled), main]), docx)).toBe('macros');
    const hidden =
      '<Override PartName="/word/a.bin" ContentType="application/vnd.ms-office.vbaProject"/>';
    expect(refusalOfChatFile(zipOf([typesPart('docx', hidden), main]), docx)).toBe('macros');
    const link = relationsPart(RELS, relation('vbaProject', 'a.bin'));
    expect(refusalOfChatFile(officeFile('docx', [link]), docx)).toBe('macros');
  });

  it('refuses a document that carries another file', () => {
    const inside = { name: 'word/embeddings/oleObject1.bin', text: 'x' };
    expect(refusalOfChatFile(officeFile('docx', [inside]), docx)).toBe('embedded');
    for (const type of ['oleObject', 'package', 'control']) {
      const link = relationsPart(RELS, relation(type, 'media/a.bin'));
      expect(refusalOfChatFile(officeFile('docx', [link]), docx), type).toBe('embedded');
    }
  });

  it('refuses a document that loads something from outside, and lets a link be a link', () => {
    for (const type of ['attachedTemplate', 'image', 'frame', 'externalLink']) {
      const link = relationsPart(RELS, relation(type, 'https://example.test/a', 'External'));
      expect(refusalOfChatFile(officeFile('docx', [link]), docx), type).toBe('outside_link');
    }
    const words = relationsPart(RELS, relation('hyperlink', 'https://example.test/', 'External'));
    expect(refusalOfChatFile(officeFile('docx', [words]), docx)).toBeNull();
    // Written with entities, with other quotes, with a prefix or in another case.
    for (const text of [
      '<Relationship Type="x/attachedTemplate" Target="a" TargetMode="Extern&#97;l"/>',
      "<Relationship Type='x/attachedTemplate' Target='a' TargetMode = 'External'/>",
      '<r:Relationship Type="x/attachedTemplate" Target="a" TargetMode="External"/>',
      '<Relationship Type="x/hyperlink" Target="a" TargetMode="external"/>',
    ]) {
      expect(refusalOfChatFile(officeFile('docx', [relationsPart(RELS, text)]), docx), text).toBe(
        'outside_link',
      );
    }
  });

  it('refuses an encrypted document', () => {
    const main = { name: 'word/document.xml', text: '<x/>', flags: 1 };
    expect(refusalOfChatFile(zipOf([typesPart('docx'), main]), docx)).toBe('encrypted');
    // A password makes the whole file another container.
    const container = Buffer.from('d0cf11e0a1b11ae1', 'hex');
    expect(refusalOfChatFile(container, docx)).toBe('bad_type');
  });

  it('unpacks no more than its limits, whatever the zip says about itself', () => {
    const bomb = relationsPart(RELS, ' '.repeat(3 * 1024 * 1024));
    expect(refusalOfChatFile(officeFile('docx', [bomb]), docx)).toBe('too_large');
    expect(refusalOfChatFile(officeFile('docx', [{ ...bomb, claimedSize: 10 }]), docx)).toBe(
      'too_large',
    );
    const many = Array.from({ length: 10 }, (_, n) =>
      relationsPart(`word/_rels/a${String(n)}.xml.rels`, ' '.repeat(1_900_000)),
    );
    expect(refusalOfChatFile(officeFile('docx', many), docx)).toBe('too_large');
    const claims = [1, 2].map((n) => ({
      name: `word/media/${String(n)}.png`,
      text: 'x',
      claimedSize: 300 * 1024 * 1024,
    }));
    expect(refusalOfChatFile(officeFile('docx', claims), docx)).toBe('too_large');
    const parts = Array.from({ length: 10_001 }, (_, n) => ({
      name: `word/media/${String(n)}`,
      text: '',
    }));
    expect(refusalOfChatFile(officeFile('docx', parts), docx)).toBe('too_large');
  });

  it('refuses a zip that two programs could read in two ways', () => {
    const good = officeFile('docx');
    expect(refusalOfChatFile(good.subarray(0, good.length - 30), docx)).toBe('broken');
    expect(refusalOfChatFile(Buffer.concat([good, Buffer.from('more')]), docx)).toBe('broken');
    for (const part of [
      { name: 'word/a.xml', localName: 'word/b.xml', text: 'x' },
      { name: 'WORD/document.xml', text: 'x' },
      { name: '../a.xml', text: 'x' },
      { name: '/a.xml', text: 'x' },
      { name: 'word\\a.xml', text: 'x' },
    ]) {
      expect(refusalOfChatFile(officeFile('docx', [part]), docx), part.name).toBe('broken');
    }
    const types = '<!DOCTYPE Types [<!ENTITY a "b">]><Types/>';
    const own = { name: '[Content_Types].xml', text: types };
    const main = { name: 'word/document.xml', text: '<x/>' };
    expect(refusalOfChatFile(zipOf([own, main]), docx)).toBe('broken');
    const wide = { name: '[Content_Types].xml', bytes: Buffer.from('<Types/>', 'utf16le') };
    expect(refusalOfChatFile(zipOf([wide, main]), docx)).toBe('broken');
  });

  it('reads a part made to take long in no time', () => {
    const started = performance.now();
    for (const text of [
      '<Relationship '.repeat(140_000),
      `<Relationship ${'a'.repeat(1_900_000)}`,
      `<Relationship ${'a'.repeat(1_900_000)}/>`,
      `<Relationship ${'a="'.repeat(600_000)}/>`,
      `<Relationship a${' '.repeat(1_900_000)}/>`,
      '&'.repeat(1_900_000),
    ]) {
      expect(refusalOfChatFile(officeFile('docx', [relationsPart(RELS, text)]), docx)).toBeNull();
    }
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});

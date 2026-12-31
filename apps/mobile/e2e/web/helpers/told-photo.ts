/// <reference lib="dom" />
import type { Page } from '@playwright/test';

// A photo that says where and with what it was taken, as the photos of phones do, and what a page sends
// of it.

const MAKER = 'maker-of-the-camera';
const PLACE = 'place-of-the-photo';
const TOLD = ['Exif', MAKER, PLACE];

const MAKE_TAG = 0x010f;
const GPS_TAG = 0x8825;
const AREA_TAG = 0x001c;
const TYPE = { text: 2, place: 4, any: 7 } as const;
const ENTRY_BYTES = 12;

function entry(tag: number, type: number, count: number, value: number): Buffer {
  const bytes = Buffer.alloc(ENTRY_BYTES);
  bytes.writeUInt16BE(tag, 0);
  bytes.writeUInt16BE(type, 2);
  bytes.writeUInt32BE(count, 4);
  bytes.writeUInt32BE(value, 8);
  return bytes;
}
function list(...entries: Buffer[]): Buffer {
  const count = Buffer.alloc(2);
  count.writeUInt16BE(entries.length);
  return Buffer.concat([count, ...entries, Buffer.alloc(4)]);
}

/** The same JPEG with the maker of a camera and a place in it. */
export function toldPhoto(jpeg: Buffer): Buffer {
  const header = Buffer.from([0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8]);
  const placesAt = header.length + 2 + 2 * ENTRY_BYTES + 4;
  const makerAt = placesAt + 2 + ENTRY_BYTES + 4;
  const areaAt = makerAt + MAKER.length + 1;
  const told = Buffer.concat([
    Buffer.from('Exif\0\0', 'latin1'),
    header,
    list(
      entry(MAKE_TAG, TYPE.text, MAKER.length + 1, makerAt),
      entry(GPS_TAG, TYPE.place, 1, placesAt),
    ),
    list(entry(AREA_TAG, TYPE.any, PLACE.length, areaAt)),
    Buffer.from(`${MAKER}\0${PLACE}`, 'latin1'),
  ]);
  const marker = Buffer.from([0xff, 0xe1, 0, 0]);
  marker.writeUInt16BE(told.length + 2, 2);
  return Buffer.concat([jpeg.subarray(0, 2), marker, told, jpeg.subarray(2)]);
}

/** What of it is in these bytes. */
export function toldIn(bytes: Buffer): string[] {
  return TOLD.filter((words) => bytes.includes(Buffer.from(words, 'latin1')));
}

type Kept = Window & { sentFile?: Promise<string> };

/** The bytes of the next file that the page sends, read in the page as they leave it. */
export async function nextFileOf(page: Page): Promise<() => Promise<Buffer>> {
  await page.evaluate(() => {
    const { prototype } = XMLHttpRequest;
    const own = Object.getOwnPropertyDescriptor(prototype, 'send');
    if (own === undefined) throw new Error('the page cannot send');
    prototype.send = function (body) {
      const file =
        body instanceof FormData ? [...body.values()].find((value) => value instanceof Blob) : null;
      if (file instanceof Blob) {
        (window as Kept).sentFile = new Promise((resolve) => {
          const reader = new FileReader();
          reader.onload = () => {
            resolve(typeof reader.result === 'string' ? reader.result : '');
          };
          reader.readAsDataURL(file);
        });
        Object.defineProperty(prototype, 'send', own);
      }
      Reflect.apply(own.value as typeof prototype.send, this, [body]);
    };
  });
  return async () => {
    await page.waitForFunction(() => 'sentFile' in window);
    const sent = await page.evaluate(() => (window as Kept).sentFile ?? '');
    return Buffer.from(sent.slice(sent.indexOf(',') + 1), 'base64');
  };
}

import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { choosePhoto, embedJpeg, embedStoredPhoto } from './og-photo.ts';
import type { OgPhotoPerson } from './og-photo.ts';

// CARD-photo-embed: the JPEG a canvas receives, and the rule that decides whether a photo is drawn.

const DATA_URI = 'data:image/jpeg;base64,';
const BOX = { width: 400, height: 500 };

async function decoded(uri: string): Promise<{ format: string; width: number; height: number }> {
  expect(uri.startsWith(DATA_URI)).toBe(true);
  const meta = await sharp(Buffer.from(uri.slice(DATA_URI.length), 'base64')).metadata();
  return { format: meta.format, width: meta.width, height: meta.height };
}

function image(format: 'jpeg' | 'png'): Promise<Buffer> {
  const made = sharp({ create: { width: 320, height: 480, channels: 3, background: '#4060a0' } });
  return (format === 'jpeg' ? made.jpeg() : made.png()).toBuffer();
}

describe('embedJpeg', () => {
  it('crops a JPEG to the box as a JPEG data URI', async () => {
    const uri = await embedJpeg(await image('jpeg'), BOX);
    expect(await decoded(uri)).toEqual({ format: 'jpeg', width: 400, height: 500 });
  });

  it('a PNG comes out as a JPEG of the box', async () => {
    const uri = await embedJpeg(await image('png'), BOX);
    expect(await decoded(uri)).toEqual({ format: 'jpeg', width: 400, height: 500 });
  });
});

describe('embedStoredPhoto', () => {
  it('a stored portrait is embedded at the photo slot', async () => {
    const uri = await embedStoredPhoto(await image('jpeg'));
    expect(uri).not.toBeNull();
    expect((await decoded(uri ?? '')).format).toBe('jpeg');
  });

  it('an empty or corrupt object leaves the illustration instead of failing the render', async () => {
    expect(await embedStoredPhoto(new Uint8Array(0))).toBeNull();
    expect(await embedStoredPhoto(new Uint8Array([0xff, 0xd8, 0xff]))).toBeNull();
    const cut = await image('jpeg');
    expect(await embedStoredPhoto(cut.subarray(0, 40))).toBeNull();
  });
});

describe('choosePhoto', () => {
  const eligible: OgPhotoPerson = {
    photoKey: 'people/fixture-person-1.jpg',
    photoWidth: 400,
    photoHeight: 500,
    photoLicense: 'LicenseRef-PD-USGov',
  };
  const on = { photoSlotEnabled: true };

  it('an eligible public-domain photo with the slot on is chosen by its key', () => {
    expect(choosePhoto(eligible, on)).toEqual({ key: 'people/fixture-person-1.jpg' });
  });

  it('every other case draws the illustration', () => {
    expect(choosePhoto(eligible, { photoSlotEnabled: false })).toBeNull();
    expect(choosePhoto(null, on)).toBeNull();
    expect(choosePhoto({ ...eligible, photoKey: null }, on)).toBeNull();
    expect(choosePhoto({ ...eligible, photoWidth: 300, photoHeight: 375 }, on)).toBeNull();
    expect(choosePhoto({ ...eligible, photoWidth: null }, on)).toBeNull();
    expect(choosePhoto({ ...eligible, photoLicense: 'CC-BY-4.0' }, on)).toBeNull();
    expect(choosePhoto({ ...eligible, photoLicense: null }, on)).toBeNull();
  });
});

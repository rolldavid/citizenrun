import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { newId } from '../ids.ts';
import { chatAttachmentKeys, copyPieceKey, sealedFileKey } from './chat-keys.ts';

describe('L-object-keys for attachments', () => {
  it('puts the objects of one attachment under its random place', () => {
    const place = randomUUID();
    const prefix = `chats/${place}/`;
    expect(chatAttachmentKeys(place, 'photo')).toEqual({
      object: `${prefix}1080.jpg`,
      thumb: `${prefix}320.jpg`,
      poster: null,
    });
    expect(chatAttachmentKeys(place, 'video')).toEqual({
      object: `${prefix}720.mp4`,
      thumb: `${prefix}320.jpg`,
      poster: `${prefix}poster.jpg`,
    });
    expect(chatAttachmentKeys(place, 'file')).toEqual({
      object: `${prefix}file`,
      thumb: null,
      poster: null,
    });
  });

  it('refuses an id of ours, which holds a time, and anything that is no id', () => {
    for (const place of [newId(), randomUUID().toUpperCase(), '../x', '']) {
      expect(() => chatAttachmentKeys(place, 'file'), place).toThrow(RangeError);
    }
  });
});

describe('L-object-keys for encrypted files', () => {
  it('gives one object under a random place, and takes nothing else for one', () => {
    const place = randomUUID();
    expect(sealedFileKey(place)).toBe(`sealed/${place}`);
    for (const other of [newId(), randomUUID().toUpperCase(), '../x', '']) {
      expect(() => sealedFileKey(other), other).toThrow(RangeError);
    }
  });
});

describe('L-object-keys for the pieces of a sealed copy', () => {
  it('gives one object under a random place, and takes nothing else for one', () => {
    const place = randomUUID();
    expect(copyPieceKey(place)).toBe(`copies/${place}`);
    for (const other of [newId(), randomUUID().toUpperCase(), '../x', '']) {
      expect(() => copyPieceKey(other), other).toThrow(RangeError);
    }
  });
});

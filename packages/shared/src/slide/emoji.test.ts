import { expect, it } from 'vitest';
import { SlideDesignSchema } from '../schemas/slide.ts';
import { slideDesign, slideSticker } from '../testing/slide.ts';
import { loadEmojis } from './emoji.ts';

it('every emoji of the list is one a sticker may be, once, with a name', async () => {
  const entries = (await loadEmojis()).flatMap((group) => group.entries);
  expect(new Set(entries.map((entry) => entry.emoji)).size).toBe(entries.length);
  for (const { emoji, name, words } of entries) {
    const boxes = [slideSticker(emoji, { sticker: 'emoji' })];
    const design = { ...slideDesign('x'), boxes };
    expect(SlideDesignSchema.safeParse(design).success, emoji).toBe(true);
    expect(name).toMatch(/^[A-Za-z][A-Za-z -]+$/);
    expect(words).toContain(name.toLowerCase());
  }
});

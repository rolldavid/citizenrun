// The `@citizenrun/shared/slide` entry: what a slide of a post is made of. The root entry exports
// it for the server; the app imports it from here, so only the pages that make a slide load it.
export * from './vocabulary.ts';
export * from './words.ts';
export * from './pairs.ts';
// The types alone: the validator needs zod, which the app does not load. It is on the root entry.
export type { SlideBox, SlideDesign, SlideItem, SlideSticker } from '../schemas/slide.ts';
export * from './items.ts';
export * from '../design/slide.ts';
export * from '../design/slide-fonts.ts';
// The list itself is on the root entry: only what shows it loads it, and a page that makes a slide
// opens without it.
export type { EmojiEntry, EmojiGroup, EmojiGroupId } from './emoji.ts';

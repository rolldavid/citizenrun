import type { FontFace as FileFace } from '@citizenrun/shared';
import type { FontFace } from './types.ts';

/**
 * The file face a canvas face is drawn in: regular 400, medium 600, title and label 700 (label is
 * for capital labels, with tracking), bold 800 for figures and poster statements.
 */
export function canvasFaceFile(face: FontFace): FileFace {
  switch (face) {
    case 'regular':
      return 'regular';
    case 'medium':
      return 'semibold';
    case 'title':
    case 'label':
      return 'bold';
    case 'bold':
      return 'extrabold';
  }
}

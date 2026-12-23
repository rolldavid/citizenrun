import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const SlidesIcon: IconComponent = (props) =>
  drawIcon(
    {
      d: 'M10 4h7.5a2.5 2.5 0 0 1 2.5 2.5v9a2.5 2.5 0 0 1-2.5 2.5H10a2.5 2.5 0 0 1-2.5-2.5v-9A2.5 2.5 0 0 1 10 4zM4.5 8v10a2.5 2.5 0 0 0 2.5 2.5h8',
      filled: false,
    },
    props,
  );

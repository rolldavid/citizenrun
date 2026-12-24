import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const SortIcon: IconComponent = (props) =>
  drawIcon(
    {
      d: 'M7 5v14M7 19l-3-3M7 19l3-3M17 19V5M17 5l-3 3M17 5l3 3',
      filled: false,
    },
    props,
  );

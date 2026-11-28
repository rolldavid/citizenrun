import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const FilterIcon: IconComponent = (props) =>
  drawIcon(
    {
      d: 'M4 8h8.500M17.500 8H20M4 16h2.500M11.500 16H20M15 5.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5zM9 13.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5z',
      filled: false,
    },
    props,
  );

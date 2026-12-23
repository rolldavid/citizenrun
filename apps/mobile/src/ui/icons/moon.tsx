import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const MoonIcon: IconComponent = (props) =>
  drawIcon(
    {
      d: 'M19 14.500A7.500 7.500 0 0 1 9.500 5a7.500 7.500 0 1 0 9.500 9.500z',
      filled: false,
    },
    props,
  );

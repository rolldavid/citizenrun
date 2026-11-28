import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const ActivityFilledIcon: IconComponent = (props) =>
  drawIcon(
    {
      d: 'M6.500 16.500V11a5.500 5.500 0 0 1 11 0v5.500l1.500 2H5zM10 20.800a2.200 2.200 0 0 0 4 0',
      filled: true,
    },
    props,
  );

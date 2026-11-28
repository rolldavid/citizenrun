import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const TrashIcon: IconComponent = (props) =>
  drawIcon(
    {
      d: 'M4.500 7h15M9.500 7V5.500A1.500 1.500 0 0 1 11 4h2a1.500 1.500 0 0 1 1.500 1.500V7M6.500 7l.8 11.200a2 2 0 0 0 2 1.800h5.400a2 2 0 0 0 2-1.800L17.500 7M10 11v5M14 11v5',
      filled: false,
    },
    props,
  );

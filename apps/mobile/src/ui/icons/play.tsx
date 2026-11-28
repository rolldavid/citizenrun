import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const PlayIcon: IconComponent = (props) =>
  drawIcon({ d: 'M8 5.500v13l10.500-6.500z', filled: false }, props);

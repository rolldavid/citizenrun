// The image classifier's tunable numbers. Changing one is a plan change, never a local tweak.

export const T_LOW = 0.2; // D-279, D-415 row 16: the published default
export const T_HIGH = 0.85; // D-279, D-415 row 16
export const CROP_RATIO = 1.5; // J-media.process: long side at least 1.5 times the short side
export const CLASSIFIER_INPUT_SIZE = 224; // D-279
export const CLASSIFIER_THREADS = 2; // D-279: intraOpNumThreads
export const CLASSIFIER_CHUNK = 16; // views per run when a model's batch dimension is dynamic

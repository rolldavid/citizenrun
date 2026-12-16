import math
from collections.abc import Iterable

import numpy

from citizenrun_ml.constants import MIN_KEYS_FOR_SPLIT, MIN_ROWS_FOR_SPLIT, VALID_SHARE


def split_by_key(keys: Iterable[str], rng: numpy.random.Generator) -> frozenset[str]:
    """The validation keys: the first floor(VALID_SHARE x count) distinct keys of a seeded permutation of the
    sorted keys; empty under MIN_KEYS_FOR_SPLIT distinct keys (ML-train-params)."""
    distinct = sorted(set(keys))
    if len(distinct) < MIN_KEYS_FOR_SPLIT:
        return frozenset()
    permuted = rng.permutation(len(distinct))
    take = math.floor(VALID_SHARE * len(distinct))
    return frozenset(str(distinct[int(i)]) for i in permuted[:take])


def split_rows(n: int, rng: numpy.random.Generator) -> numpy.ndarray:
    """A boolean mask of length n, true for the validation rows; all false under MIN_ROWS_FOR_SPLIT rows."""
    mask = numpy.zeros(n, dtype=bool)
    if n < MIN_ROWS_FOR_SPLIT:
        return mask
    permuted = rng.permutation(n)
    mask[permuted[: math.floor(VALID_SHARE * n)]] = True
    return mask

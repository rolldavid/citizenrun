import { z } from 'zod';

// In a file of its own: the response shapes the app loads use it, and the money rows' schemas would
// come with it otherwise.

/** The kind of a donor category (T-donor_categories). */
export const DonorCategoryKindSchema = z.enum(['industry', 'interest_group', 'status']);

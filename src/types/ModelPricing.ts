import { z } from 'zod';

// USD per million tokens, the columns of Anthropic's pricing table.
const RatesSchema = z.object({
    input: z.number().min(0),
    write5m: z.number().min(0),
    write1h: z.number().min(0),
    read: z.number().min(0),
    output: z.number().min(0)
});

export const ModelPriceSchema = RatesSchema.extend({
    // Cache write tier a compaction that misses the cache is billed at.
    compactWrite: z.enum(['5m', '1h']).optional(),
    // The compaction request diverges from the cached prefix even while the
    // cache is warm, so it is always billed as a rewrite.
    compactRewrites: z.boolean().optional(),
    // Rates that apply once a prompt exceeds the threshold (in tokens).
    longContext: RatesSchema.extend({ threshold: z.number().int().positive() }).optional()
});

export const ModelPricingSchema = z.record(z.string(), ModelPriceSchema);

export type ModelPriceRates = z.infer<typeof RatesSchema>;
export type ModelPrice = z.infer<typeof ModelPriceSchema>;
export type ModelPricing = z.infer<typeof ModelPricingSchema>;

import type {
    ModelPrice,
    ModelPriceRates,
    ModelPricing
} from '../types/ModelPricing';

// Defaults from https://platform.claude.com/docs/en/about-claude/pricing
// (checked 2026-10-09). settings.modelPricing replaces or adds entries, so a
// price change needs no code change. Keys match model ids by prefix; the
// longest matching key wins (claude-opus-5-5 before claude-opus-5).
//
// Compaction behaviour was measured on real compactions (proxy per-request
// logs, 2026-10-08): Opus 5.5 rewrites a missed cache at the 5-minute rate,
// Haiku 5.5 at the 1-hour rate, and Haiku 5.5's compaction request diverges
// from the cached prefix even while the cache is warm. Unmeasured models
// default to the 1-hour rate so the estimate errs high.
export const DEFAULT_MODEL_PRICING: ModelPricing = {
    'claude-fable-5-1': { input: 10, write5m: 12.5, write1h: 20, read: 0.25, output: 50 },
    'claude-fable-5': { input: 10, write5m: 12.5, write1h: 20, read: 1, output: 50 },
    'claude-opus-5-5': { input: 4, write5m: 5, write1h: 8, read: 0.2, output: 20, compactWrite: '5m' },
    'claude-opus-5': { input: 5, write5m: 6.25, write1h: 10, read: 0.5, output: 25 },
    'claude-opus-4-8': { input: 5, write5m: 6.25, write1h: 10, read: 0.5, output: 25 },
    'claude-opus-4-7': { input: 5, write5m: 6.25, write1h: 10, read: 0.5, output: 25 },
    'claude-opus-4-6': { input: 5, write5m: 6.25, write1h: 10, read: 0.5, output: 25 },
    'claude-opus-4-5': { input: 5, write5m: 6.25, write1h: 10, read: 0.5, output: 25 },
    'claude-sonnet-5-5': { input: 2, write5m: 2.5, write1h: 4, read: 0.1, output: 10 },
    'claude-sonnet-5': { input: 2, write5m: 2.5, write1h: 4, read: 0.2, output: 10 },
    'claude-sonnet-4-6': { input: 3, write5m: 3.75, write1h: 6, read: 0.3, output: 15 },
    'claude-sonnet-4-5': { input: 3, write5m: 3.75, write1h: 6, read: 0.3, output: 15 },
    'claude-haiku-5-5': {
        input: 0.1, write5m: 0.125, write1h: 0.2, read: 0.01, output: 0.5,
        compactWrite: '1h',
        compactRewrites: true,
        longContext: { threshold: 100000, input: 0.5, write5m: 0.625, write1h: 1, read: 0.05, output: 2.5 }
    },
    'claude-haiku-4-5': { input: 1, write5m: 1.25, write1h: 2, read: 0.1, output: 5 }
};

/** The price entry for a model id, or null when no key is a prefix of it. */
export function resolveModelPrice(modelId: string | undefined, overrides?: ModelPricing): ModelPrice | null {
    if (!modelId) {
        return null;
    }
    const table = { ...DEFAULT_MODEL_PRICING, ...overrides };
    let best: string | null = null;
    for (const key of Object.keys(table)) {
        if (modelId.startsWith(key) && (best === null || key.length > best.length)) {
            best = key;
        }
    }
    return best === null ? null : table[best] ?? null;
}

export interface CompactCostEstimate {
    read: number;    // the compaction request reads the conversation from cache
    rewrite: number; // the request misses and writes the conversation again
}

function ratesFor(price: ModelPrice, promptTokens: number): ModelPriceRates {
    const long = price.longContext;
    return long && promptTokens > long.threshold ? long : price;
}

export interface NextRequestCostEstimate {
    warm: number; // the prefix is read from cache
    cold: number; // the cache lapsed and the prefix is written again
}

// What re-sending the cached prefix costs on the next request. Output and any
// follow-up tool calls are left out: their size cannot be known in advance.
// The rewrite is priced at the TTL tier the cache is written with (Claude Code
// reports it); an unknown TTL takes the dearer 1-hour rate.
export function estimateNextRequestCost(price: ModelPrice, prefixTokens: number, ttlSeconds: number | null): NextRequestCostEstimate {
    const rates = ratesFor(price, prefixTokens);
    const writeRate = ttlSeconds !== null && ttlSeconds <= 300 ? rates.write5m : rates.write1h;
    return {
        warm: prefixTokens * rates.read / 1e6,
        cold: prefixTokens * writeRate / 1e6
    };
}

export function estimateCompactCost(price: ModelPrice, contextTokens: number, outputTokens: number): CompactCostEstimate {
    const rates = ratesFor(price, contextTokens);
    const writeRate = price.compactWrite === '5m' ? rates.write5m : rates.write1h;
    const output = outputTokens * rates.output;
    return {
        read: (contextTokens * rates.read + output) / 1e6,
        rewrite: (contextTokens * writeRate + output) / 1e6
    };
}

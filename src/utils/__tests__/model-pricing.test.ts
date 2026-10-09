import {
    describe,
    expect,
    it
} from 'vitest';

import {
    estimateCompactCost,
    estimateNextRequestCost,
    resolveModelPrice
} from '../model-pricing';

describe('resolveModelPrice', () => {
    it('picks the longest matching model id prefix', () => {
        expect(resolveModelPrice('claude-opus-5-5')?.input).toBe(4);
        expect(resolveModelPrice('claude-opus-5')?.input).toBe(5);
        expect(resolveModelPrice('claude-opus-5-5[1m]')?.input).toBe(4);
    });

    it('returns null for an unknown or missing model', () => {
        expect(resolveModelPrice('gpt-6')).toBeNull();
        expect(resolveModelPrice(undefined)).toBeNull();
    });

    it('lets settings replace a price or add a model', () => {
        const overrides = {
            'claude-opus-5-5': { input: 1, write5m: 1, write1h: 1, read: 1, output: 1 },
            'my-model': { input: 2, write5m: 2, write1h: 2, read: 2, output: 2 }
        };
        expect(resolveModelPrice('claude-opus-5-5', overrides)?.read).toBe(1);
        expect(resolveModelPrice('my-model-v2', overrides)?.output).toBe(2);
    });
});

function priceOf(modelId: string) {
    const price = resolveModelPrice(modelId);
    if (!price) {
        throw new Error(`no default price for ${modelId}`);
    }
    return price;
}

describe('estimateCompactCost', () => {
    it('prices the cache-read and the rewrite case (Opus 5.5 rewrites at the 5-minute rate)', () => {
        const estimate = estimateCompactCost(priceOf('claude-opus-5-5'), 503579, 7870);
        expect(estimate.read).toBeCloseTo(503579 * 0.2e-6 + 7870 * 20e-6, 6);
        expect(estimate.rewrite).toBeCloseTo(503579 * 5e-6 + 7870 * 20e-6, 6);
    });

    it('uses the long-context prices above the threshold (Haiku 5.5)', () => {
        const price = priceOf('claude-haiku-5-5');
        expect(price.compactRewrites).toBe(true);
        expect(estimateCompactCost(price, 315124, 7270).rewrite).toBeCloseTo(315124 * 1e-6 + 7270 * 2.5e-6, 6);
        expect(estimateCompactCost(price, 50000, 7270).rewrite).toBeCloseTo(50000 * 0.2e-6 + 7270 * 0.5e-6, 6);
    });
});

describe('estimateNextRequestCost', () => {
    it('reads the prefix while warm and rewrites it at the reported TTL rate once cold', () => {
        // Opus 5.5 after an 87-minute idle gap: 503,683 tokens rewritten at the 1-hour rate.
        const oneHour = estimateNextRequestCost(priceOf('claude-opus-5-5'), 503683, 3600);
        expect(oneHour.warm).toBeCloseTo(503683 * 0.2e-6, 6);
        expect(oneHour.cold).toBeCloseTo(503683 * 8e-6, 6);
        expect(estimateNextRequestCost(priceOf('claude-opus-5-5'), 503683, 300).cold).toBeCloseTo(503683 * 5e-6, 6);
    });

    it('assumes the 1-hour rate when the TTL is unknown, so it errs high', () => {
        expect(estimateNextRequestCost(priceOf('claude-sonnet-5-5'), 100000, null).cold).toBeCloseTo(100000 * 4e-6, 6);
    });

    it('uses the long-context prices above the threshold (Haiku 5.5)', () => {
        expect(estimateNextRequestCost(priceOf('claude-haiku-5-5'), 200000, 3600).cold).toBeCloseTo(200000 * 1e-6, 6);
    });
});

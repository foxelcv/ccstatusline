import {
    describe,
    expect,
    it
} from 'vitest';

import {
    getObservedPromptCache,
    parseTtlSeconds
} from '../prompt-cache';

describe('parseTtlSeconds', () => {
    it.each([
        ['5m', 300],
        ['1h', 3600],
        ['300s', 300],
        ['90', 90],
        [' 2H ', 7200],
        ['1.5h', 5400]
    ])('parses %s as %d seconds', (input, expected) => {
        expect(parseTtlSeconds(input)).toBe(expected);
    });

    it.each([null, undefined, '', 'soon', '0m', '-5m', '5d'])('rejects %s', (input) => {
        expect(parseTtlSeconds(input)).toBeNull();
    });
});

describe('getObservedPromptCache', () => {
    it('returns the object only when it carries a caching signal', () => {
        expect(getObservedPromptCache({})).toBeNull();
        expect(getObservedPromptCache({ data: { prompt_cache: null } })).toBeNull();
        expect(getObservedPromptCache({ data: { prompt_cache: { caching_observed: false, misses: 1 } } })).toBeNull();
        expect(getObservedPromptCache({ data: { prompt_cache: { caching_observed: true, misses: 1 } } })?.misses).toBe(1);
    });
});

import type { RenderContext } from '../../types/RenderContext';
import type { StatusJSON } from '../../types/StatusJSON';

export type PromptCache = NonNullable<StatusJSON['prompt_cache']>;

/**
 * Claude Code's prompt_cache object when it carries a real signal, otherwise
 * null. caching_observed === false means caching is off or the provider does
 * not report it, which is no signal rather than "cold".
 */
export function getObservedPromptCache(context: RenderContext): PromptCache | null {
    const cache = context.data?.prompt_cache;
    if (!cache || cache.caching_observed === false) {
        return null;
    }
    return cache;
}

const TTL_UNIT_SECONDS: Record<string, number> = { s: 1, m: 60, h: 3600 };

/**
 * Parse a TTL label such as "5m", "1h" or "300s" into seconds. A bare number is
 * read as seconds. Returns null for anything unrecognised so callers can fall
 * back instead of counting down from a wrong window.
 */
export function parseTtlSeconds(ttl: string | null | undefined): number | null {
    if (typeof ttl !== 'string') {
        return null;
    }
    const match = /^\s*(\d+(?:\.\d+)?)\s*([smh]?)\s*$/i.exec(ttl);
    if (!match) {
        return null;
    }
    const seconds = Number(match[1]) * (TTL_UNIT_SECONDS[(match[2] ?? '').toLowerCase()] ?? 1);
    return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

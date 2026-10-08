import type { RenderContext } from '../../types/RenderContext';
import type { StatusJSON } from '../../types/StatusJSON';
import { iterateJsonlLinesReverseSync } from '../../utils/jsonl-lines';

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

interface AssistantRow {
    type?: string;
    timestamp?: string;
    isSidechain?: boolean;
    isApiErrorMessage?: boolean;
    message?: {
        model?: string;
        usage?: { cache_read_input_tokens?: number; cache_creation_input_tokens?: number };
    };
}

// Main-conversation rows from a real model; subagents run on their own cache
// and synthetic/error rows never reached a model.
function getMainChainModelRow(line: string): { model: string; at: number; rewrote: boolean } | null {
    if (!line.includes('"assistant"')) {
        return null;
    }
    let entry: AssistantRow;
    try {
        entry = JSON.parse(line) as AssistantRow;
    } catch {
        return null;
    }
    const model = entry.message?.model;
    if (entry.type !== 'assistant' || entry.isSidechain === true || entry.isApiErrorMessage === true
        || !model || model.startsWith('<') || !entry.timestamp) {
        return null;
    }
    const at = Date.parse(entry.timestamp) / 1000;
    const usage = entry.message?.usage;
    // A miss re-processes the prefix, so its request writes more than it reads.
    const rewrote = (usage?.cache_creation_input_tokens ?? 0) > (usage?.cache_read_input_tokens ?? 0);
    return Number.isFinite(at) ? { model, at, rewrote } : null;
}

/**
 * Whether the request that missed at `missAt` (prompt_cache.last_miss_at, the
 * request start) ran on a different model than the request before it. Each
 * model has its own cache, so a switch rewrites the whole prefix, but Claude
 * Code reports no cause for it. The miss's own row is the oldest main-chain
 * row recorded at or after `missAt` (rows are stamped when the response
 * lands); the row before it is its predecessor. Reads newest-first and stops
 * at the predecessor.
 * Timing alone cannot prove that row belongs to the missed request: when that
 * request left no row (an error, an interrupt), the candidate is a later
 * ordinary turn. So the candidate must also be rewrite-shaped; otherwise the
 * cause stays unknown rather than misattributed.
 */
export function isModelSwitchMiss(transcriptPath: string, missAt: number): boolean {
    let missRow: { model: string; rewrote: boolean } | null = null;
    try {
        for (const line of iterateJsonlLinesReverseSync(transcriptPath)) {
            const row = getMainChainModelRow(line);
            if (!row) {
                continue;
            }
            if (row.at >= missAt) {
                missRow = row;
                continue;
            }
            return missRow !== null && missRow.rewrote && row.model !== missRow.model;
        }
    } catch {
        return false;
    }
    return false;
}

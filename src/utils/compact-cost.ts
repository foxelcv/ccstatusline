import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { isCompactBoundary } from './compaction';
import { iterateJsonlLinesReverseSync } from './jsonl-lines';

// What a compaction cost. Claude Code counts the summarization request in
// cost.total_cost_usd but writes no usage row for it to the transcript, so the
// only measurement is the cost delta across the compact_boundary: the cost seen
// by the last render before the boundary appeared versus the first render after.
// Requires a status line render between the compaction and the next turn, which
// Claude Code triggers when /compact finishes.

export interface CompactCostInput {
    sessionId: string;
    transcriptPath: string;
    totalCostUsd: number;
    modelId?: string;
    cacheWarm?: boolean | null;
}

export interface CompactCostEntry {
    at: string;
    sessionId: string;
    boundaryUuid: string;
    trigger: string | null;
    preTokens: number | null;
    postTokens: number | null;
    modelId: string | null;
    cacheWarmBefore: boolean | null;
    costUsd: number;
}

interface SessionState {
    costUsd: number;
    boundaryUuid: string | null;
    cacheWarm: boolean | null;
    last: CompactCostEntry | null;
}

interface Boundary {
    uuid: string;
    at: string;
    trigger: string | null;
    preTokens: number | null;
    postTokens: number | null;
}

export function getDefaultCompactCostDir(): string {
    return path.join(os.homedir(), '.cache', 'ccstatusline', 'compact-cost');
}

const LOG_FILE = 'compact-costs.jsonl';

const finiteOrNull = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

function findNewestBoundary(transcriptPath: string): Boundary | null {
    try {
        for (const line of iterateJsonlLinesReverseSync(transcriptPath)) {
            if (!line.includes('compact_boundary')) {
                continue;
            }
            let record: unknown;
            try {
                record = JSON.parse(line);
            } catch {
                continue;
            }
            if (!isCompactBoundary(record)) {
                continue;
            }
            const r = record as { uuid?: unknown; timestamp?: unknown; compactMetadata?: Record<string, unknown> };
            if (typeof r.uuid !== 'string') {
                continue;
            }
            const meta = r.compactMetadata ?? {};
            return {
                uuid: r.uuid,
                at: typeof r.timestamp === 'string' ? r.timestamp : new Date().toISOString(),
                trigger: typeof meta.trigger === 'string' ? meta.trigger : null,
                preTokens: finiteOrNull(meta.preTokens),
                postTokens: finiteOrNull(meta.postTokens)
            };
        }
    } catch {
        return null;
    }
    return null;
}

function statePath(dir: string, sessionId: string): string {
    return path.join(dir, `session-${sessionId.replace(/[^\w-]/g, '_')}.json`);
}

function readState(dir: string, sessionId: string): SessionState | null {
    try {
        return JSON.parse(fs.readFileSync(statePath(dir, sessionId), 'utf8')) as SessionState;
    } catch {
        return null;
    }
}

function writeState(dir: string, sessionId: string, state: SessionState): void {
    const target = statePath(dir, sessionId);
    const temp = `${target}.${process.pid}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(state), 'utf8');
    fs.renameSync(temp, target);
}

/**
 * Update the per-session tracker with this render's cost and return the most
 * recent measured compaction for the session, or null when none was measured.
 * A compaction that happened before the session's first tracked render has no
 * "before" cost, so it is skipped rather than guessed.
 */
export function trackCompactCost(input: CompactCostInput, dir: string = getDefaultCompactCostDir()): CompactCostEntry | null {
    if (!input.sessionId || !Number.isFinite(input.totalCostUsd)) {
        return null;
    }
    const boundary = findNewestBoundary(input.transcriptPath);
    const previous = readState(dir, input.sessionId);
    let last = previous?.last ?? null;

    if (previous && boundary && boundary.uuid !== previous.boundaryUuid) {
        last = {
            at: boundary.at,
            sessionId: input.sessionId,
            boundaryUuid: boundary.uuid,
            trigger: boundary.trigger,
            preTokens: boundary.preTokens,
            postTokens: boundary.postTokens,
            modelId: input.modelId ?? null,
            cacheWarmBefore: previous.cacheWarm,
            costUsd: Math.max(0, input.totalCostUsd - previous.costUsd)
        };
    }

    try {
        fs.mkdirSync(dir, { recursive: true });
        if (last && last !== previous?.last) {
            fs.appendFileSync(path.join(dir, LOG_FILE), `${JSON.stringify(last)}\n`, 'utf8');
        }
        writeState(dir, input.sessionId, {
            costUsd: input.totalCostUsd,
            boundaryUuid: boundary?.uuid ?? null,
            cacheWarm: input.cacheWarm ?? null,
            last
        });
    } catch {
        // A read-only or full cache dir must not break the status line.
    }
    return last;
}

export function readCompactCostLog(dir: string = getDefaultCompactCostDir()): CompactCostEntry[] {
    try {
        return fs.readFileSync(path.join(dir, LOG_FILE), 'utf8')
            .split('\n')
            .filter(line => line.trim().length > 0)
            .map(line => JSON.parse(line) as CompactCostEntry);
    } catch {
        return [];
    }
}

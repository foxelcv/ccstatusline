import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it
} from 'vitest';

import {
    readCompactCostLog,
    trackCompactCost,
    type CompactCostInput
} from '../compact-cost';

describe('trackCompactCost', () => {
    let dir: string;
    let transcript: string;

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccstatusline-compact-cost-'));
        transcript = path.join(dir, 'session.jsonl');
        fs.writeFileSync(transcript, `${JSON.stringify({ type: 'user', timestamp: '2026-10-08T16:05:00Z' })}\n`, 'utf8');
    });

    afterEach(() => {
        fs.rmSync(dir, { recursive: true, force: true });
    });

    const boundary = (uuid: string, extra: Record<string, unknown> = {}): void => {
        fs.appendFileSync(transcript, `${JSON.stringify({
            type: 'system',
            subtype: 'compact_boundary',
            uuid,
            timestamp: '2026-10-08T16:06:21.981Z',
            compactMetadata: { trigger: 'manual', preTokens: 162981, postTokens: 7000 },
            ...extra
        })}\n`, 'utf8');
    };
    const input = (cost: number, extra: Partial<CompactCostInput> = {}): CompactCostInput => ({
        sessionId: 'sid-1',
        transcriptPath: transcript,
        totalCostUsd: cost,
        modelId: 'claude-haiku-5-5',
        cacheWarm: true,
        ...extra
    });

    it('reports nothing before any compaction', () => {
        expect(trackCompactCost(input(0.18), dir)).toBeNull();
        expect(trackCompactCost(input(0.20), dir)).toBeNull();
    });

    it('attributes the cost delta across a new compact boundary to that compaction', () => {
        trackCompactCost(input(0.1787), dir);
        boundary('b1');
        const last = trackCompactCost(input(0.3533), dir);
        expect(last?.costUsd).toBeCloseTo(0.1746, 4);
        expect(last).toMatchObject({ preTokens: 162981, postTokens: 7000, trigger: 'manual', cacheWarmBefore: true, modelId: 'claude-haiku-5-5' });
    });

    it('keeps showing the last compaction and logs it exactly once', () => {
        trackCompactCost(input(0.1787), dir);
        boundary('b1');
        trackCompactCost(input(0.3533), dir);
        const later = trackCompactCost(input(0.50), dir);
        expect(later?.costUsd).toBeCloseTo(0.1746, 4);
        expect(readCompactCostLog(dir)).toHaveLength(1);
    });

    it('records the warm state seen before the compaction, not after', () => {
        trackCompactCost(input(1, { cacheWarm: false }), dir);
        boundary('b1');
        expect(trackCompactCost(input(2, { cacheWarm: true }), dir)?.cacheWarmBefore).toBe(false);
    });

    it('does not invent a cost for a compaction that happened before tracking began', () => {
        boundary('b0');
        expect(trackCompactCost(input(5), dir)).toBeNull();
        boundary('b1');
        expect(trackCompactCost(input(5.4), dir)?.costUsd).toBeCloseTo(0.4, 6);
        expect(readCompactCostLog(dir).map(entry => entry.boundaryUuid)).toEqual(['b1']);
    });

    it('keeps sessions apart', () => {
        trackCompactCost(input(1), dir);
        trackCompactCost(input(10, { sessionId: 'sid-2' }), dir);
        boundary('b1');
        expect(trackCompactCost(input(1.3), dir)?.costUsd).toBeCloseTo(0.3, 6);
    });

    it('ignores sidechain boundaries and survives missing inputs', () => {
        trackCompactCost(input(1), dir);
        boundary('side', { isSidechain: true });
        expect(trackCompactCost(input(1.5), dir)).toBeNull();
        expect(trackCompactCost(input(1.5, { transcriptPath: path.join(dir, 'missing.jsonl') }), dir)).toBeNull();
        expect(trackCompactCost(input(Number.NaN), dir)).toBeNull();
    });
});

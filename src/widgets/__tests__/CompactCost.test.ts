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

import type { RenderContext } from '../../types';
import { DEFAULT_SETTINGS } from '../../types/Settings';
import type { WidgetItem } from '../../types/Widget';
import { CompactCostWidget } from '../CompactCost';

const item = (extra: Partial<WidgetItem> = {}): WidgetItem => ({ id: 'compact-cost', type: 'compact-cost', ...extra });

describe('CompactCost widget', () => {
    let dir: string;
    let transcript: string;

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccstatusline-compact-widget-'));
        transcript = path.join(dir, 's.jsonl');
        fs.writeFileSync(transcript, '', 'utf8');
    });

    afterEach(() => {
        fs.rmSync(dir, { recursive: true, force: true });
    });

    const context = (cost: number, warm = true): RenderContext => ({
        data: {
            session_id: 'sid',
            transcript_path: transcript,
            model: { id: 'claude-opus-5-5', display_name: 'Opus 5.5' },
            cost: { total_cost_usd: cost },
            prompt_cache: { caching_observed: true, warm }
        }
    });
    const compact = (): void => {
        fs.appendFileSync(transcript, `${JSON.stringify({ type: 'system', subtype: 'compact_boundary', uuid: 'b1', timestamp: '2026-10-08T16:06:21Z', compactMetadata: { trigger: 'manual', preTokens: 450000, postTokens: 9000 } })}\n`, 'utf8');
    };

    it('renders a preview', () => {
        expect(new CompactCostWidget(dir).render(item(), { isPreview: true }, DEFAULT_SETTINGS)).toBe('Compact: $0.29 (450.0k→9.0k)');
    });

    it('renders n/a until a compaction is measured, or hides when empty', () => {
        const widget = new CompactCostWidget(dir);
        expect(widget.render(item(), context(1), DEFAULT_SETTINGS)).toBe('Compact: n/a');
        expect(widget.render(item({ metadata: { hide: 'empty' } }), context(1), DEFAULT_SETTINGS)).toBeNull();
    });

    it('shows the measured cost of the last compaction with its token sizes', () => {
        const widget = new CompactCostWidget(dir);
        widget.render(item(), context(1.0), DEFAULT_SETTINGS);
        compact();
        expect(widget.render(item(), context(1.29), DEFAULT_SETTINGS)).toBe('Compact: $0.29 (450.0k→9.0k)');
    });

    it('marks a compaction that ran on a cold cache', () => {
        const widget = new CompactCostWidget(dir);
        widget.render(item(), context(1.0, false), DEFAULT_SETTINGS);
        compact();
        expect(widget.render(item(), context(3.2), DEFAULT_SETTINGS)).toBe('Compact: ❄️ $2.20 (450.0k→9.0k)');
    });
});

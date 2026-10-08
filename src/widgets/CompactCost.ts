import type { RenderContext } from '../types/RenderContext';
import type { Settings } from '../types/Settings';
import type {
    CustomKeybind,
    HideableState,
    Widget,
    WidgetEditorDisplay,
    WidgetEditorProps,
    WidgetItem
} from '../types/Widget';
import {
    trackCompactCost,
    type CompactCostEntry
} from '../utils/compact-cost';
import { formatTokens } from '../utils/format-tokens';
import {
    formatCost,
    resolveNumberFormat
} from '../utils/number-format';

import { CACHE_EMPTY_HIDEABLE_STATE } from './shared/cache-scope';
import { isHidden } from './shared/hideable';
import { formatRawOrLabeledValue } from './shared/raw-or-labeled';
import {
    getSlotSymbol,
    getSymbolKeybind,
    renderSymbolSlotsEditor,
    type SymbolSlot
} from './shared/symbol-override';

const LABEL = 'Compact: ';
const COLD_SLOT: SymbolSlot = { id: 'symbolCold', label: 'Ran on a cold cache', defaultSymbol: '❄️' };

const SAMPLE: CompactCostEntry = {
    at: '',
    sessionId: '',
    boundaryUuid: '',
    trigger: 'manual',
    preTokens: 450000,
    postTokens: 9000,
    modelId: null,
    cacheWarmBefore: true,
    costUsd: 0.29
};

// Cost of the most recent compaction in this session, measured from the
// session cost delta across it (see utils/compact-cost.ts). Every measured
// compaction is also appended to ~/.cache/ccstatusline/compact-cost/compact-costs.jsonl
// so compaction timing can be planned from history.
export class CompactCostWidget implements Widget {
    constructor(private readonly trackerDir?: string) {}

    getDefaultColor(): string { return 'brightMagenta'; }
    getDescription(): string { return 'Shows what the last compaction cost (session cost delta) and logs every compaction'; }
    getDisplayName(): string { return 'Compact Cost'; }
    getCategory(): string { return 'Cache'; }
    getLabelPrefix(): string { return LABEL; }
    getEditorDisplay(_item: WidgetItem): WidgetEditorDisplay {
        return { displayText: this.getDisplayName() };
    }

    getHideableStates(): HideableState[] {
        return [CACHE_EMPTY_HIDEABLE_STATE];
    }

    render(item: WidgetItem, context: RenderContext, settings: Settings): string | null {
        const entry = context.isPreview ? SAMPLE : this.track(context);
        if (!entry) {
            return isHidden(item, CACHE_EMPTY_HIDEABLE_STATE.key) ? null : formatRawOrLabeledValue(item, this.getLabelPrefix(), 'n/a');
        }

        const tokenFormat = resolveNumberFormat('token', item, settings);
        const parts: string[] = [];
        if (entry.cacheWarmBefore === false) {
            const glyph = getSlotSymbol(item, COLD_SLOT);
            if (glyph.length > 0) {
                parts.push(glyph);
            }
        }
        parts.push(formatCost(entry.costUsd, resolveNumberFormat('cost', item, settings)));
        if (entry.preTokens !== null && entry.postTokens !== null) {
            parts.push(`(${formatTokens(entry.preTokens, tokenFormat)}→${formatTokens(entry.postTokens, tokenFormat)})`);
        }
        return formatRawOrLabeledValue(item, this.getLabelPrefix(), parts.join(' '));
    }

    private track(context: RenderContext): CompactCostEntry | null {
        const data = context.data;
        const cost = data?.cost?.total_cost_usd;
        if (!data?.session_id || !data.transcript_path || typeof cost !== 'number') {
            return null;
        }
        return trackCompactCost({
            sessionId: data.session_id,
            transcriptPath: data.transcript_path,
            totalCostUsd: cost,
            modelId: typeof data.model === 'string' ? data.model : data.model?.id,
            cacheWarm: data.prompt_cache?.caching_observed === false ? null : data.prompt_cache?.warm ?? null
        }, this.trackerDir);
    }

    getCustomKeybinds(): CustomKeybind[] {
        return [getSymbolKeybind()];
    }

    renderEditor(props: WidgetEditorProps) {
        return renderSymbolSlotsEditor(props, [COLD_SLOT]);
    }

    supportsRawValue(): boolean { return true; }
    supportsColors(_item: WidgetItem): boolean { return true; }
    supportsNumberFormat(): boolean { return true; }
}

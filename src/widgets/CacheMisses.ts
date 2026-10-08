import type { RenderContext } from '../types/RenderContext';
import type { Settings } from '../types/Settings';
import type {
    HideableState,
    Widget,
    WidgetEditorDisplay,
    WidgetItem
} from '../types/Widget';

import { CACHE_EMPTY_HIDEABLE_STATE } from './shared/cache-scope';
import { isHidden } from './shared/hideable';
import {
    getObservedPromptCache,
    isModelSwitchMiss,
    type PromptCache
} from './shared/prompt-cache';
import { formatRawOrLabeledValue } from './shared/raw-or-labeled';

const LABEL = 'Miss: ';
const MODEL_SWITCH_LABEL = 'model';

const ZERO_HIDEABLE_STATE: HideableState = { key: 'zero', label: 'when there are no misses' };

// Short labels for the cause names Claude Code reports; unknown names pass
// through unchanged so a new cause still shows up.
const CAUSE_LABELS: Record<string, string> = {
    tools_changed: 'tools',
    system_prompt_changed: 'system',
    likely_server_side: 'server'
};

function formatCause(cause: string): string {
    const label = CAUSE_LABELS[cause];
    if (label) {
        return label;
    }
    const ttl = /^ttl_expired_(\w+)$/.exec(cause);
    return ttl ? `ttl ${ttl[1]}` : cause;
}

// Why the most recent miss happened: Claude Code's own diagnosis when it has
// one, otherwise a model switch read from the transcript, otherwise unknown.
function getLastMissCause(cache: PromptCache, context: RenderContext): string | null {
    const causes = cache.last_miss_cause?.causes?.filter(cause => cause.length > 0) ?? [];
    if (causes.length > 0) {
        return causes.map(formatCause).join('+');
    }
    const transcriptPath = context.data?.transcript_path;
    const missAt = cache.last_miss_at;
    if (transcriptPath && typeof missAt === 'number' && isModelSwitchMiss(transcriptPath, missAt)) {
        return MODEL_SWITCH_LABEL;
    }
    return null;
}

export class CacheMissesWidget implements Widget {
    getDefaultColor(): string { return 'yellow'; }
    getDescription(): string { return 'Shows prompt cache misses this session and the likely cause of the last one (incl. model switches)'; }
    getDisplayName(): string { return 'Cache Misses'; }
    getCategory(): string { return 'Cache'; }
    getLabelPrefix(): string { return LABEL; }
    getEditorDisplay(_item: WidgetItem): WidgetEditorDisplay {
        return { displayText: this.getDisplayName() };
    }

    getHideableStates(): HideableState[] {
        return [CACHE_EMPTY_HIDEABLE_STATE, ZERO_HIDEABLE_STATE];
    }

    render(item: WidgetItem, context: RenderContext, _settings: Settings): string | null {
        if (context.isPreview) {
            return formatRawOrLabeledValue(item, this.getLabelPrefix(), `1 (${MODEL_SWITCH_LABEL})`);
        }

        const cache = getObservedPromptCache(context);
        const misses = cache?.misses;
        if (!cache || typeof misses !== 'number') {
            return isHidden(item, CACHE_EMPTY_HIDEABLE_STATE.key) ? null : formatRawOrLabeledValue(item, this.getLabelPrefix(), 'n/a');
        }

        if (misses === 0) {
            return isHidden(item, ZERO_HIDEABLE_STATE.key) ? null : formatRawOrLabeledValue(item, this.getLabelPrefix(), '0');
        }

        const cause = getLastMissCause(cache, context);
        return formatRawOrLabeledValue(item, this.getLabelPrefix(), cause ? `${misses} (${cause})` : String(misses));
    }

    supportsRawValue(): boolean { return true; }
    supportsColors(_item: WidgetItem): boolean { return true; }
}

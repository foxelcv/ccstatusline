import * as fs from 'node:fs';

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
    isCacheAlertEnabled,
    styleCacheAlert,
    type CacheAlertLevel
} from './shared/cache-alert';
import { CACHE_EMPTY_HIDEABLE_STATE } from './shared/cache-scope';
import { makeModifierText } from './shared/editor-display';
import { isHidden } from './shared/hideable';
import { removeMetadataKeys } from './shared/metadata';
import { makeSegmentBar } from './shared/progress-bar';
import {
    getObservedPromptCache,
    parseTtlSeconds
} from './shared/prompt-cache';
import { formatRawOrLabeledValue } from './shared/raw-or-labeled';
import { getRemoteCacheStatus } from './shared/remote-cache-status';
import {
    getSlotSymbol,
    getSymbolKeybind,
    renderSymbolSlotsEditor,
    type SymbolSlot
} from './shared/symbol-override';

const LABEL = 'Cache: ';

// Anthropic's ephemeral prompt cache defaults to a 5-minute TTL, but Claude Code
// also writes 1-hour breakpoints (cache_control ttl: "1h") for the stable prefix.
// Nothing about the window is hardcoded; each value comes from the most
// authoritative source available, in order:
//   expiry: prompt_cache.expires_at > newest cache-touching transcript row + TTL
//   TTL:    prompt_cache.ttl > configured ttlSeconds > 5-minute default
// The configured TTL therefore only matters on Claude Code versions that do
// not report prompt_cache (before v2.1.251).
const TTL_METADATA_KEY = 'ttlSeconds';
const DEFAULT_TTL_SECONDS = 300;
const TTL_OPTIONS = [300, 3600] as const; // 5 minutes, 1 hour
const TOGGLE_TTL_ACTION = 'toggle-ttl';

// Display tuning, overridable per widget through settings.json metadata.
const SAFETY_MARGIN_METADATA_KEY = 'safetyMarginSeconds'; // show COLD this many seconds early
const FRESH_PERCENT_METADATA_KEY = 'freshPercent'; // more than this % of the window left: fresh
const URGENT_PERCENT_METADATA_KEY = 'urgentPercent'; // this % or less left: urgent
const BAR_METADATA_KEY = 'bar'; // segment count of an optional gauge before the countdown
const DEFAULT_SAFETY_MARGIN = 5;
const DEFAULT_FRESH_PERCENT = 50;
const DEFAULT_URGENT_PERCENT = 20;

// One editable glyph per display state, so nerd-font / ASCII users can replace
// the emoji (which ignore the widget's color) with symbols that respect it.
const HOT_SLOT: SymbolSlot = { id: 'symbolHot', label: 'Working', defaultSymbol: '🔥' };
const FRESH_SLOT: SymbolSlot = { id: 'symbolFresh', label: 'Fresh', defaultSymbol: '🟢' };
const DRAINING_SLOT: SymbolSlot = { id: 'symbolDraining', label: 'Draining', defaultSymbol: '🟡' };
const URGENT_SLOT: SymbolSlot = { id: 'symbolUrgent', label: 'Urgent', defaultSymbol: '🔴' };
const COLD_SLOT: SymbolSlot = { id: 'symbolCold', label: 'Cold', defaultSymbol: '❄️' };
const SYMBOL_SLOTS: SymbolSlot[] = [HOT_SLOT, FRESH_SLOT, DRAINING_SLOT, URGENT_SLOT, COLD_SLOT];

interface TranscriptEntry {
    type?: string;
    timestamp?: string;
    isSidechain?: boolean;
    isApiErrorMessage?: boolean;
    message?: {
        usage?: {
            cache_read_input_tokens?: number;
            cache_creation_input_tokens?: number;
        };
    };
}

// Whether this assistant row's request actually read or wrote the prompt
// cache. Rows without usage data cannot be classified and are assumed to be
// cache events so older transcript formats keep driving the countdown.
function hasCacheActivity(entry: TranscriptEntry): boolean {
    const usage = entry.message?.usage;
    if (!usage) {
        return true;
    }
    return (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) > 0;
}

// A single transcript record can exceed the initial tail read (pasted prompts
// and tool results reach hundreds of KiB), leaving only an unparseable
// fragment in view, so the read doubles until the state resolves or the whole
// file has been scanned.
const INITIAL_TAIL_BYTES = 32768;

/**
 * Read the last N bytes of a file, reporting whether the read reached back to
 * the start of the file. Avoids loading large transcript files entirely.
 */
function readFileTail(filePath: string, bytes: number): { text: string; isComplete: boolean } | null {
    try {
        const fd = fs.openSync(filePath, 'r');
        try {
            const size = fs.fstatSync(fd).size;
            const readSize = Math.min(bytes, size);
            const buf = Buffer.alloc(readSize);
            fs.readSync(fd, buf, 0, readSize, size - readSize);
            return { text: buf.toString('utf-8'), isComplete: readSize === size };
        } finally {
            fs.closeSync(fd);
        }
    } catch {
        return null;
    }
}

type TranscriptState = { isWorking: true } | { isWorking: false; lastAssistant: Date | null };

/**
 * Find the cache state from the newest main-chain rows in the transcript tail.
 * A trailing user-role row (a prompt or a tool result, both recorded as role
 * 'user' by Claude Code) means a turn is in flight and the cache is being
 * refreshed, so report { isWorking: true }. Once an assistant row has ended
 * the turn, the countdown anchors on the newest assistant row whose request
 * actually read or wrote the cache.
 * The tail read grows until a relevant record fits in view, so a trailing
 * record larger than the initial read still resolves to a state.
 */
function getTranscriptState(transcriptPath: string): TranscriptState {
    for (let bytes = INITIAL_TAIL_BYTES; ; bytes *= 2) {
        const tail = readFileTail(transcriptPath, bytes);
        if (!tail || tail.text.length === 0) {
            return { isWorking: false, lastAssistant: null };
        }
        const state = scanTailForState(tail.text);
        if (state) {
            return state;
        }
        if (tail.isComplete) {
            return { isWorking: false, lastAssistant: null };
        }
    }
}

// Scan the tail's lines newest-first for the state; null means no relevant
// record was found (so a larger tail may still surface one).
function scanTailForState(tail: string): TranscriptState | null {
    const lines = tail.split('\n').reverse();
    // Set once an assistant row is seen: the turn is over, so any older user
    // row belongs to a previous exchange and must not report HOT while the
    // scan keeps looking for the newest row with real cache activity.
    let turnFinished = false;
    for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) {
            continue;
        }
        try {
            const entry = JSON.parse(trimmed) as TranscriptEntry;
            // Sidechain (subagent) traffic runs against its own prompt prefix
            // and never touches this conversation's cache.
            if (entry.isSidechain === true) {
                continue;
            }
            if (entry.type === 'assistant') {
                turnFinished = true;
                // Synthetic API-error rows and requests with no cache reads
                // or writes (caching disabled or unsupported) refreshed
                // nothing: they end the in-flight state but must not anchor
                // the countdown. A malformed timestamp is likewise no anchor.
                if (entry.isApiErrorMessage !== true && hasCacheActivity(entry) && entry.timestamp) {
                    const parsed = new Date(entry.timestamp);
                    if (!Number.isNaN(parsed.getTime())) {
                        return { isWorking: false, lastAssistant: parsed };
                    }
                }
                continue;
            }
            if (entry.type === 'user' && !turnFinished) {
                return { isWorking: true };
            }
        } catch {
            continue;
        }
    }
    return null;
}

// A numeric metadata override, or the fallback when absent or malformed.
function getNumericMetadata(item: WidgetItem, key: string, fallback: number, isValid: (value: number) => boolean): number {
    const raw = item.metadata?.[key];
    if (raw === undefined) {
        return fallback;
    }
    const parsed = Number(raw);
    return Number.isFinite(parsed) && isValid(parsed) ? parsed : fallback;
}

const isPercent = (value: number): boolean => value >= 0 && value <= 100;

function getSafetyMarginSeconds(item: WidgetItem): number {
    return getNumericMetadata(item, SAFETY_MARGIN_METADATA_KEY, DEFAULT_SAFETY_MARGIN, value => value >= 0);
}

// The configured TTL in seconds. Defaults to 5 minutes; the (t)tl keybind cycles
// 5m/1h, and any other positive value can be set directly in settings.json.
function getTtlSeconds(item: WidgetItem): number {
    const margin = getSafetyMarginSeconds(item);
    return getNumericMetadata(item, TTL_METADATA_KEY, DEFAULT_TTL_SECONDS, value => Number.isInteger(value) && value > margin);
}

interface CacheWindow {
    ttlSeconds: number;
    marginSeconds: number;
}

// The TTL actually in force for this session, see the precedence note at the top.
function resolveCacheWindow(item: WidgetItem, context: RenderContext): CacheWindow {
    const ttlSeconds = parseTtlSeconds(getObservedPromptCache(context)?.ttl) ?? getTtlSeconds(item);
    const margin = getSafetyMarginSeconds(item);
    return { ttlSeconds, marginSeconds: margin < ttlSeconds ? margin : 0 };
}

function cycleTtl(item: WidgetItem): WidgetItem {
    const current = getTtlSeconds(item);
    const index = (TTL_OPTIONS as readonly number[]).indexOf(current);
    const next = TTL_OPTIONS[(index + 1) % TTL_OPTIONS.length] ?? DEFAULT_TTL_SECONDS;
    if (next === DEFAULT_TTL_SECONDS) {
        return removeMetadataKeys(item, [TTL_METADATA_KEY]);
    }
    return {
        ...item,
        metadata: {
            ...item.metadata,
            [TTL_METADATA_KEY]: String(next)
        }
    };
}

function formatTtlLabel(ttlSeconds: number): string {
    return ttlSeconds % 3600 === 0 ? `${ttlSeconds / 3600}h` : `${Math.round(ttlSeconds / 60)}m`;
}

function getRemainingSeconds(lastAssistant: Date, window: CacheWindow): number {
    const elapsedSeconds = (Date.now() - lastAssistant.getTime()) / 1000;
    return window.ttlSeconds - window.marginSeconds - elapsedSeconds;
}

/**
 * Seconds left according to Claude Code's own prompt_cache, or null when it
 * carries no usable signal (older Claude Code, or nothing cached yet).
 * Reported state beats any countdown inferred from timestamps: it survives a
 * resumed session, and it is right even when the last turn read a cache entry
 * written much earlier. warm === false is authoritative even without an expiry.
 */
function getReportedRemainingSeconds(context: RenderContext, window: CacheWindow): number | null {
    const cache = getObservedPromptCache(context);
    if (!cache) {
        return null;
    }
    if (cache.warm === false) {
        return 0;
    }
    const expiresAt = cache.expires_at;
    if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt)) {
        return null;
    }
    return expiresAt - Date.now() / 1000 - window.marginSeconds;
}

function formatCountdown(remaining: number): string {
    if (remaining <= 0) {
        return 'COLD';
    }
    const m = Math.floor(remaining / 60);
    const s = Math.floor(remaining % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
}

function getPercentLeft(remaining: number, window: CacheWindow): number {
    return (remaining / (window.ttlSeconds - window.marginSeconds)) * 100;
}

// Prefixes the optional segment gauge (metadata bar: segment count).
function withBar(item: WidgetItem, percent: number, text: string): string {
    const segments = getNumericMetadata(item, BAR_METADATA_KEY, 0, value => Number.isInteger(value) && value > 0);
    return segments > 0 ? `${makeSegmentBar(percent, segments)} ${text}` : text;
}

interface DrainState {
    slot: SymbolSlot;
    alert: CacheAlertLevel;
}

// The current drain state (excluding HOT, handled in render): its glyph and
// how loudly the optional cold alert should style it.
function getDrainState(item: WidgetItem, remaining: number, window: CacheWindow): DrainState {
    if (remaining <= 0) {
        return { slot: COLD_SLOT, alert: 'cold' };
    }
    const percentLeft = getPercentLeft(remaining, window);
    if (percentLeft > getNumericMetadata(item, FRESH_PERCENT_METADATA_KEY, DEFAULT_FRESH_PERCENT, isPercent)) {
        return { slot: FRESH_SLOT, alert: 'normal' };
    }
    if (percentLeft > getNumericMetadata(item, URGENT_PERCENT_METADATA_KEY, DEFAULT_URGENT_PERCENT, isPercent)) {
        return { slot: DRAINING_SLOT, alert: 'normal' };
    }
    return { slot: URGENT_SLOT, alert: 'urgent' };
}

// Joins a glyph to its countdown; a blanked glyph collapses the leading space.
function withGlyph(symbol: string, text: string): string {
    return symbol.length > 0 ? `${symbol} ${text}` : text;
}

// Relay-side expiry (see shared/remote-cache-status). metadata remote: "off"
// disables it; remoteMarker sets the suffix shown while the relay's expiry wins.
const REMOTE_METADATA_KEY = 'remote';
const REMOTE_MARKER_METADATA_KEY = 'remoteMarker';
const DEFAULT_REMOTE_MARKER = '☁';

function getRemoteMarker(item: WidgetItem): string {
    return item.metadata?.[REMOTE_MARKER_METADATA_KEY] ?? DEFAULT_REMOTE_MARKER;
}

function getRemoteRemaining(item: WidgetItem, context: RenderContext, window: CacheWindow): { remaining: number; window: CacheWindow } | null {
    if (item.metadata?.[REMOTE_METADATA_KEY] === 'off') {
        return null;
    }
    const status = getRemoteCacheStatus(context.data?.session_id);
    if (!status) {
        return null;
    }
    const ttlSeconds = Math.max(window.ttlSeconds, status.ttlSeconds);
    const remoteWindow = { ttlSeconds, marginSeconds: window.marginSeconds };
    const remaining = status.expiresAt - Date.now() / 1000 - remoteWindow.marginSeconds;
    return remaining > 0 ? { remaining, window: remoteWindow } : null;
}

export class CacheTimerWidget implements Widget {
    getDefaultColor(): string { return 'brightCyan'; }
    getDescription(): string { return 'Shows time remaining on the prompt cache (Claude Code reported expiry; configurable fallback TTL)'; }
    getDisplayName(): string { return 'Cache Timer'; }
    getCategory(): string { return 'Session'; }
    getLabelPrefix(): string { return LABEL; }

    getEditorDisplay(item: WidgetItem): WidgetEditorDisplay {
        const modifiers: string[] = [];

        const ttlSeconds = getTtlSeconds(item);
        if (ttlSeconds !== DEFAULT_TTL_SECONDS) {
            modifiers.push(`ttl ${formatTtlLabel(ttlSeconds)}`);
        }
        return {
            displayText: this.getDisplayName(),
            modifierText: makeModifierText(modifiers)
        };
    }

    getHideableStates(): HideableState[] {
        return [CACHE_EMPTY_HIDEABLE_STATE];
    }

    handleEditorAction(action: string, item: WidgetItem): WidgetItem | null {
        if (action === TOGGLE_TTL_ACTION) {
            return cycleTtl(item);
        }

        return null;
    }

    render(item: WidgetItem, context: RenderContext, settings: Settings): string | null {
        const hideWhenEmpty = isHidden(item, CACHE_EMPTY_HIDEABLE_STATE.key);
        const output = (value: string, alert: CacheAlertLevel = 'normal'): string => {
            const text = formatRawOrLabeledValue(item, this.getLabelPrefix(), value);
            return isCacheAlertEnabled(item) ? styleCacheAlert(text, alert, item, settings, this.getDefaultColor()) : text;
        };
        const countdown = (remaining: number, window: CacheWindow, marker = ''): string => {
            const state = getDrainState(item, remaining, window);
            const time = formatCountdown(remaining);
            const text = withGlyph(getSlotSymbol(item, state.slot), remaining > 0 ? `${time}${marker}` : time);
            return output(withBar(item, getPercentLeft(remaining, window), text), state.alert);
        };

        if (context.isPreview) {
            return output(withBar(item, 97, withGlyph(getSlotSymbol(item, FRESH_SLOT), '4:52')));
        }

        const window = resolveCacheWindow(item, context);
        const remote = getRemoteRemaining(item, context, window);
        // The relay's keepalive can push expiry past anything seen locally; the
        // later of the two wins, marked so a relay-held cache is recognisable.
        const best = (local: number | null): string | null => {
            if (remote && (local === null || remote.remaining > local)) {
                return countdown(remote.remaining, remote.window, getRemoteMarker(item));
            }
            return local === null ? null : countdown(local, window);
        };
        const empty = (): string | null => best(null) ?? (hideWhenEmpty ? null : output('n/a'));

        const reportedRemaining = getReportedRemainingSeconds(context, window);
        if (reportedRemaining !== null) {
            return best(reportedRemaining);
        }

        const transcriptPath = context.data?.transcript_path;
        if (!transcriptPath) {
            return empty();
        }

        const state = getTranscriptState(transcriptPath);

        if (state.isWorking) {
            return output(withBar(item, 100, withGlyph(getSlotSymbol(item, HOT_SLOT), 'HOT')));
        }

        const { lastAssistant } = state;
        if (!lastAssistant) {
            return empty();
        }

        return best(getRemainingSeconds(lastAssistant, window));
    }

    getCustomKeybinds(): CustomKeybind[] {
        return [
            { key: 't', label: '(t)tl', action: TOGGLE_TTL_ACTION },
            getSymbolKeybind()
        ];
    }

    renderEditor(props: WidgetEditorProps) {
        return renderSymbolSlotsEditor(props, SYMBOL_SLOTS);
    }

    // With the cold alert on, render() emits the foreground for every state.
    preservesRenderedColors(item: WidgetItem): boolean {
        return isCacheAlertEnabled(item);
    }

    supportsRawValue(): boolean { return true; }
    supportsColors(_item: WidgetItem): boolean { return true; }
}

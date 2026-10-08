export interface TimerProgressBarOptions { cursorPercent?: number }

export function makeTimerProgressBar(
    percent: number,
    width: number,
    options?: TimerProgressBarOptions
): string {
    const clampedPercent = Math.max(0, Math.min(100, percent));
    const filledWidth = Math.round((clampedPercent / 100) * width);

    const cursorPos = options?.cursorPercent !== undefined
        ? Math.min(Math.floor((Math.max(0, Math.min(100, options.cursorPercent)) / 100) * width), width - 1)
        : -1;

    let bar = '';
    for (let i = 0; i < width; i++) {
        if (i === cursorPos) {
            bar += '│';
        } else if (i < filledWidth) {
            bar += '█';
        } else {
            bar += '░';
        }
    }

    return bar;
}

// A segmented gauge (▰▰▰▱▱). Any non-zero share shows at least one segment, so
// the bar reads empty only when the measured value really is zero.
export function makeSegmentBar(percent: number, segments: number): string {
    const clampedPercent = Math.max(0, Math.min(100, percent));
    const rounded = Math.round((clampedPercent / 100) * segments);
    const filled = clampedPercent > 0 ? Math.max(1, rounded) : 0;
    return '▰'.repeat(filled) + '▱'.repeat(segments - filled);
}

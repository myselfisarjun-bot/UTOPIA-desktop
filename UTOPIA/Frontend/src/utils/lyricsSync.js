export const LYRIC_SYNC_STEP_SECONDS = 0.5;
export const MAX_LYRIC_SYNC_OFFSET_SECONDS = 30;

export function parseLRCToTimedArray(lrcString) {
    if (!lrcString) return [];

    const lines = String(lrcString).split('\n');
    const result = [];
    const timeRegex = /\[(\d+):([0-5]?\d)(?:[.:](\d{1,3}))?\]/g;

    for (const line of lines) {
        const matches = [...line.matchAll(timeRegex)];
        const text = line.replace(timeRegex, '').trim();

        if (matches.length > 0 && text) {
            for (const match of matches) {
                const minutes = parseInt(match[1], 10);
                const seconds = parseInt(match[2], 10);
                const milliseconds = parseInt((match[3] || '0').padEnd(3, '0'), 10);
                const time = minutes * 60 + seconds + milliseconds / 1000;

                result.push({ time, text });
            }
        }
    }

    result.sort((a, b) => a.time - b.time);
    return result;
}

export function normalizeLyricSyncOffset(value) {
    const numericValue = Number(value);
    if (!Number.isFinite(numericValue)) return 0;

    const steppedValue = Math.round(numericValue / LYRIC_SYNC_STEP_SECONDS) * LYRIC_SYNC_STEP_SECONDS;
    return Math.max(
        -MAX_LYRIC_SYNC_OFFSET_SECONDS,
        Math.min(MAX_LYRIC_SYNC_OFFSET_SECONDS, steppedValue)
    );
}

export function getActiveLyricIndex(timedLyrics, progress, syncOffset = 0) {
    if (!Array.isArray(timedLyrics) || timedLyrics.length === 0) return -1;

    const adjustedProgress = Number(progress || 0) + normalizeLyricSyncOffset(syncOffset);
    let index = -1;

    for (let i = 0; i < timedLyrics.length; i += 1) {
        if (timedLyrics[i].time <= adjustedProgress) {
            index = i;
        } else {
            break;
        }
    }

    return index;
}

export function getSeekTimeForLyric(lineTime, syncOffset = 0) {
    const adjustedSeekTime = Number(lineTime || 0) - normalizeLyricSyncOffset(syncOffset);
    return Math.max(0, adjustedSeekTime);
}

export function formatLyricSyncOffset(syncOffset) {
    const normalizedOffset = normalizeLyricSyncOffset(syncOffset);
    if (normalizedOffset === 0) return '0.0s';
    return `${normalizedOffset > 0 ? '+' : ''}${normalizedOffset.toFixed(1)}s`;
}

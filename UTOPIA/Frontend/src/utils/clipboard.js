export const writeTextToClipboard = async (text) => {
    const value = typeof text === 'string' ? text : '';
    if (!value) return false;

    try {
        if (typeof window !== 'undefined' && window.electronAPI?.clipboard?.writeText) {
            return Boolean(await window.electronAPI.clipboard.writeText(value));
        }

        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(value);
            return true;
        }
    } catch (error) {
        console.warn('[Clipboard] Failed to write text:', error?.message || error);
    }

    return false;
};

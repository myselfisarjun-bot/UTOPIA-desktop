const { contextBridge, ipcRenderer } = require('electron');

// Expose APIs to renderer process safely via context bridge
contextBridge.exposeInMainWorld('electronAPI', {
    // Theme API
    onThemeChange: (callback) => {
        ipcRenderer.on('theme-changed', (_event, isDarkMode) => callback(isDarkMode));
    },
    getTheme: () => ipcRenderer.invoke('get-theme'),
    onSystemLifecycle: (callback) => {
        if (typeof callback !== 'function') return () => {};

        const handler = (_event, payload) => {
            if (payload && typeof payload.type === 'string') {
                callback(payload);
            }
        };

        ipcRenderer.on('system-lifecycle', handler);
        return () => ipcRenderer.removeListener('system-lifecycle', handler);
    },
    openExternal: (url) => ipcRenderer.invoke('open-external-url', url),
    clipboard: {
        writeText: (text) => {
            if (typeof text !== 'string' || text.length === 0) return false;
            return ipcRenderer.invoke('clipboard-write-text', text);
        },
    },

    // Storage API - Persistent storage using app data folder instead of localStorage
    storage: {
        get: (key) => ipcRenderer.invoke('storage-get', key),
        set: (key, value) => ipcRenderer.invoke('storage-set', key, value),
        remove: (key) => ipcRenderer.invoke('storage-remove', key),
    },
});

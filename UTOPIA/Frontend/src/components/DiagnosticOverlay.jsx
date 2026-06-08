import React, { useEffect, useSyncExternalStore } from 'react';
import innertubeClient from '../utils/innertubeClient';

let logSequence = 0;
let diagnosticSnapshot = {
    status: 'IDLE',
    logs: [],
    latency: null,
};
let diagnosticRunPromise = null;
const diagnosticListeners = new Set();

const createLogEntry = (message) => ({
    id: `${Date.now()}-${logSequence++}`,
    message: `[${new Date().toLocaleTimeString()}] ${message}`,
});

const emitDiagnosticSnapshot = (nextSnapshot) => {
    diagnosticSnapshot = {
        ...diagnosticSnapshot,
        ...nextSnapshot,
    };
    diagnosticListeners.forEach((listener) => listener());
};

const appendDiagnosticLog = (message) => {
    emitDiagnosticSnapshot({
        logs: [...diagnosticSnapshot.logs, createLogEntry(message)],
    });
};

const subscribeDiagnosticOverlay = (listener) => {
    diagnosticListeners.add(listener);
    return () => diagnosticListeners.delete(listener);
};

const getDiagnosticSnapshot = () => diagnosticSnapshot;

const runDiagnostics = () => {
    if (diagnosticRunPromise) return diagnosticRunPromise;

    diagnosticRunPromise = (async () => {
        emitDiagnosticSnapshot({
            status: 'RUNNING',
            logs: [createLogEntry('Starting diagnostics...')],
            latency: null,
        });

        try {
            const start = performance.now();
            appendDiagnosticLog('Initializing Innertube Client...');
            const client = await innertubeClient.initialize();
            appendDiagnosticLog('Innertube Client Initialized.');

            appendDiagnosticLog('Fetching Explore data...');
            const exploreData = await client.music.getExplore();
            const end = performance.now();

            emitDiagnosticSnapshot({ latency: Math.round(end - start) });

            appendDiagnosticLog(exploreData
                ? 'Success! Fetched explore data.'
                : 'Warning: Explore data returned empty/null.');
            emitDiagnosticSnapshot({ status: 'SUCCESS' });
        } catch (err) {
            const message = err?.message || 'Unknown diagnostics failure';
            console.error('[DiagnosticOverlay] Diagnostics failed:', err);
            appendDiagnosticLog(`ERROR: ${message}`);
            emitDiagnosticSnapshot({ status: 'FAILURE' });
        }
    })();

    return diagnosticRunPromise;
};

const getStatusClassName = (status) => {
    if (status === 'SUCCESS') return 'text-[#00ff00]';
    if (status === 'FAILURE') return 'text-[#ff0000]';
    return 'text-[#ffff00]';
};

const DiagnosticOverlay = () => {
    const { status, logs, latency } = useSyncExternalStore(
        subscribeDiagnosticOverlay,
        getDiagnosticSnapshot,
        getDiagnosticSnapshot
    );

    useEffect(() => {
        runDiagnostics().catch((error) => {
            console.error('[DiagnosticOverlay] Unexpected diagnostics runner failure:', error);
        });
    }, []);

    if (import.meta.env.PROD && status === 'SUCCESS') return null;

    return (
        <div className="pointer-events-none fixed left-2.5 top-2.5 z-[9999] max-h-[80vh] max-w-[400px] overflow-auto rounded-lg border border-[#333] bg-black/90 p-5 font-mono text-xs text-[#00ff00]">
            <h3 className="mb-2.5 border-b border-[#333] pb-1.5">
                SYSTEM DIAGNOSTICS
            </h3>
            <div>
                <strong>Status:</strong> <span className={getStatusClassName(status)}>{status}</span>
            </div>
            {latency && (
                <div><strong>Latency:</strong> {latency}ms</div>
            )}
            <div className="mt-2.5">
                {logs.map((log) => (
                    <div key={log.id}>{log.message}</div>
                ))}
            </div>
        </div>
    );
};

export default DiagnosticOverlay;

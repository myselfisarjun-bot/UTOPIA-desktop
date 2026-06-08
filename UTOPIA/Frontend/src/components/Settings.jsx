import { FiToggleLeft, FiToggleRight, FiSettings, FiVolume2, FiLayout, FiCpu, FiCommand } from 'react-icons/fi';
import { useCallback, useRef, memo, useState } from 'react';
import useStore from '../store/useStore';
import { useShallow } from 'zustand/react/shallow';

const STORAGE_KEY = 'utopia-storage';

// Moved OUTSIDE component to prevent recreation on every render
const ModernToggle = memo(({ isOn }) => (
    <div
        className={`w-12 h-7 flex items-center rounded-full p-1 pointer-events-none ${isOn ? 'bg-white shadow-[0_0_10px_rgba(255,255,255,0.4)]' : 'bg-white/10'}`}
    >
        <div
            className={`w-5 h-5 rounded-full shadow-md transition-all duration-200 ${isOn ? 'translate-x-5 bg-black' : 'translate-x-0 bg-white'}`}
        />
    </div>
));

// Moved OUTSIDE component to prevent recreation on every render
const ToggleItem = memo(({ label, settingKey, description, isOn, onToggle }) => (
    <button
        type="button"
        aria-pressed={isOn}
        onClick={() => onToggle(settingKey)}
        className="w-full text-left flex items-center justify-between p-5 bg-white/5 rounded-2xl mb-4 cursor-pointer hover:bg-white/10 select-none"
    >
        <div className="flex-1 pr-6">
            <h4 className="text-base font-bold text-white mb-1">{label}</h4>
            {description && <p className="text-xs text-white/60 font-medium">{description}</p>}
        </div>
        <div className="flex-shrink-0">
            <ModernToggle isOn={isOn} />
        </div>
    </button>
));

const Settings = () => {
    const { settings, updateSettings, showToast } = useStore(useShallow(state => ({
        settings: state.settings,
        updateSettings: state.updateSettings,
        showToast: state.showToast,
    })));
    const [isConfirmingReset, setIsConfirmingReset] = useState(false);
    const lastClickRef = useRef(0);

    const handleToggle = useCallback((key) => {
        const now = Date.now();
        // Debounce: ignore clicks within 150ms of last click
        if (now - lastClickRef.current < 150) {
            return;
        }
        lastClickRef.current = now;
        updateSettings({ [key]: !settings[key] });
    }, [settings, updateSettings]);

    const handleQualityChange = (quality) => {
        updateSettings({ audioQuality: quality });
    };

    const handleLogDiagnostics = async () => {
        try {
            const { songProfiles, songPreferences, playHistory, explorationPool } = await import('../recommendation/engine');
            console.group('Recommendation Engine Diagnostics');
            console.table(Array.from(songPreferences.entries()).slice(0, 10).map(([id, preference]) => ({ id, ...preference })));
            console.groupEnd();
            showToast(`Diagnostics logged: ${songProfiles.size} profiles, ${songPreferences.size} prefs, ${explorationPool.size} explore, ${playHistory.length} history`, 'success');
        } catch (error) {
            console.warn('[Settings] Failed to load recommendation diagnostics:', error);
            showToast(`Diagnostics failed: ${error?.message || 'Unable to load engine'}`, 'error');
        }
    };

    const handleFactoryReset = async () => {
        try {
            const electronStorage = window.electronAPI?.storage;
            if (electronStorage?.remove) {
                const removed = await electronStorage.remove(STORAGE_KEY);
                if (!removed) {
                    showToast('Factory reset could not clear persistent app storage.', 'error');
                    setIsConfirmingReset(false);
                    return;
                }
            }

            localStorage.removeItem(STORAGE_KEY);
            showToast('Factory reset complete. Restarting app.', 'success');
            window.setTimeout(() => {
                window.location.reload();
            }, 250);
        } catch (error) {
            console.warn('[Settings] Factory reset failed:', error);
            showToast(`Factory reset failed: ${error?.message || 'Unknown error'}`, 'error');
            setIsConfirmingReset(false);
        }
    };

    return (
        <div className="h-full flex flex-col w-full max-w-4xl mx-auto pb-40">
            {/* Header */}
            <div className="pt-6 sm:pt-8 pb-6 px-4 sm:px-8 border-b border-white/5 mb-6">
                <h1 className="text-3xl sm:text-4xl font-black text-white tracking-tight mb-2">Control Center</h1>
                <p className="text-gray-400 text-sm font-medium">Customize your Utopia experience</p>
            </div>

            <div className="flex-1 overflow-y-auto px-4 sm:px-8 space-y-10 hover-scrollbar">

                {/* Appearance Settings */}
                <section>
                    <div className="flex items-center gap-4 mb-6">
                        <div className="w-8 h-8 rounded-lg bg-white/10 text-white flex items-center justify-center border border-white/10">
                            <FiLayout className="text-lg" />
                        </div>
                        <h3 className="text-xl font-bold text-white tracking-wide">Interface</h3>
                    </div>

                    <ToggleItem
                        label="Compact Mode"
                        settingKey="compactMode"
                        description="Use tighter spacing for high-density information"
                        isOn={settings.compactMode}
                        onToggle={handleToggle}
                    />
                    <ToggleItem
                        label="Show Track Numbers"
                        settingKey="showTrackNumbers"
                        description="Display index numbers in track lists"
                        isOn={settings.showTrackNumbers}
                        onToggle={handleToggle}
                    />
                </section>

                {/* Playback Settings */}
                <section>
                    <div className="flex items-center gap-4 mb-6">
                        <div className="w-8 h-8 rounded-lg bg-white/10 text-white flex items-center justify-center border border-white/10">
                            <FiVolume2 className="text-lg" />
                        </div>
                        <h3 className="text-xl font-bold text-white tracking-wide">Audio</h3>
                    </div>

                    <div className="bg-white/5 rounded-2xl p-6 mb-4">
                        <div className="flex justify-between items-center mb-4">
                            <h4 className="text-base font-bold text-white">Streaming Quality</h4>
                        </div>
                        <div className="flex flex-col sm:flex-row gap-4">
                            <button
                                type="button"
                                aria-pressed={settings.audioQuality === 'low'}
                                onClick={() => handleQualityChange('low')}
                                className={`flex-1 min-h-11 py-3 px-4 rounded-xl text-xs font-bold uppercase tracking-wider border transition-all ${settings.audioQuality === 'low'
                                    ? 'bg-white/10 border-white text-white'
                                    : 'border-white/5 text-gray-400 hover:bg-white/5'
                                    }`}
                            >
                                Data Saver
                            </button>
                            <button
                                type="button"
                                aria-pressed={settings.audioQuality === 'high'}
                                onClick={() => handleQualityChange('high')}
                                className={`flex-1 min-h-11 py-3 px-4 rounded-xl text-xs font-bold uppercase tracking-wider border transition-all ${settings.audioQuality === 'high'
                                    ? 'bg-white/10 border-white text-white'
                                    : 'border-white/5 text-gray-400 hover:bg-white/5'
                                    }`}
                            >
                                High Fidelity
                            </button>
                        </div>
                    </div>

                    <ToggleItem
                        label="Gapless Playback"
                        settingKey="gaplessPlayback"
                        description="Preload next track for seamless transition"
                        isOn={settings.gaplessPlayback}
                        onToggle={handleToggle}
                    />

                    <ToggleItem
                        label="Normalize Volume"
                        settingKey="normalizeVolume"
                        description="Adjust volume to be consistent across tracks"
                        isOn={settings.normalizeVolume}
                        onToggle={handleToggle}
                    />
                </section>

                {/* Shortcuts Reference */}
                <section>
                    <div className="flex items-center gap-4 mb-6">
                        <div className="w-8 h-8 rounded-lg bg-white/10 text-white flex items-center justify-center border border-white/10">
                            <FiCommand className="text-lg" />
                        </div>
                        <h3 className="text-xl font-bold text-white tracking-wide">Shortcuts</h3>
                    </div>

                    <div className="bg-white/5 rounded-2xl overflow-hidden overflow-x-auto hover-scrollbar">
                        <table className="w-full min-w-[420px] text-sm">
                            <tbody className="divide-y divide-white/5">
                                {[
                                    ['Play / Pause', 'Space'],
                                    ['Seek Back 5s', 'Left Arrow'],
                                    ['Seek Forward 5s', 'Right Arrow'],
                                    ['Next Track', 'N'],
                                    ['Previous Track', 'P'],
                                    ['Volume Up', 'Up Arrow'],
                                    ['Volume Down', 'Down Arrow'],
                                    ['Mute', 'M'],
                                    ['Shuffle', 'S'],
                                    ['Repeat', 'R'],
                                    ['Toggle Queue', 'Q'],
                                ].map(([action, key]) => (
                                    <tr key={action} className="hover:bg-white/5">
                                        <td className="py-4 px-6 text-gray-400 font-medium">{action}</td>
                                        <td className="py-4 px-6 font-mono text-right font-bold text-white bg-black/20">{key}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </section>

                {/* Engine Settings */}
                <section>
                    <div className="flex items-center gap-4 mb-6">
                        <div className="w-8 h-8 rounded-lg bg-white/10 text-white flex items-center justify-center border border-white/10">
                            <FiCpu className="text-lg" />
                        </div>
                        <h3 className="text-xl font-bold text-white tracking-wide">Neural Engine</h3>
                    </div>

                    <ToggleItem
                        label="Recommendation Engine"
                        settingKey="recommendationEngineEnabled"
                        description="Record history and generate personalized suggestions"
                        isOn={settings.recommendationEngineEnabled}
                        onToggle={handleToggle}
                    />
                    <ToggleItem
                        label="Auto-Play Suggestions"
                        settingKey="autoPlayRecommendations"
                        description="Automatically play recommended tracks after your queue ends"
                        isOn={settings.autoPlayRecommendations}
                        onToggle={handleToggle}
                    />
                </section>

                {/* Data & Debugging */}
                <section className="pb-12">
                    <div className="flex items-center gap-4 mb-6">
                        <div className="w-8 h-8 rounded-lg bg-white/10 text-white flex items-center justify-center border border-white/10">
                            <FiSettings className="text-lg" />
                        </div>
                        <h3 className="text-xl font-bold text-white tracking-wide">System</h3>
                    </div>

                    <div className="bg-white/5 rounded-2xl p-6">
                        <h4 className="text-xs font-bold text-white/40 mb-4 uppercase tracking-[0.2em]">Diagnostics</h4>
                        <button
                            type="button"
                            onClick={handleLogDiagnostics}
                            className="w-full py-3 px-4 rounded-xl bg-white/5 text-white text-sm font-bold mb-8 hover:bg-white/10"
                        >
                            Log Neural State
                        </button>

                        <div className="border-t border-white/10 pt-6">
                            <h4 className="text-xs font-bold text-red-500 mb-2 uppercase tracking-[0.2em]">Danger Zone</h4>
                            <p className="text-xs text-gray-400 mb-4">This action cannot be undone.</p>
                            {isConfirmingReset ? (
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    <button
                                        type="button"
                                        onClick={handleFactoryReset}
                                        className="w-full py-3 px-4 rounded-xl border border-red-500/50 text-white bg-red-500/30 text-sm font-bold hover:bg-red-500/40 transition-colors"
                                    >
                                        CONFIRM RESET
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setIsConfirmingReset(false)}
                                        className="w-full py-3 px-4 rounded-xl border border-white/10 text-white bg-white/5 text-sm font-bold hover:bg-white/10 transition-colors"
                                    >
                                        CANCEL
                                    </button>
                                </div>
                            ) : (
                                <button
                                    type="button"
                                    onClick={() => setIsConfirmingReset(true)}
                                    className="w-full py-3 px-4 rounded-xl border border-red-500/30 text-red-400 bg-red-500/10 text-sm font-bold hover:bg-red-500/20 transition-colors"
                                >
                                    FACTORY RESET
                                </button>
                            )}
                        </div>
                    </div>
                </section>

            </div>
        </div>
    );
};

export default Settings;

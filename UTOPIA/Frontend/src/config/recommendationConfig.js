export const RECOMMENDATION_ENGINE_ENABLED = true;
export const AUTOPLAY_RECOMMENDATIONS_ENABLED = true;
export const PLAYLISTS_FEATURE_ENABLED = true;

// Tuning constants
export const RECOMMENDATION_CONSTANTS = {
    // Playback thresholds
    COMPLETE_THRESHOLD: 0.85,
    SKIP_THRESHOLD: 0.3,

    // Scoring weights
    META_WEIGHT: 0.6,
    BEHAVIOR_WEIGHT: 0.4,

    RANKING_WEIGHTS: {
        coListen: 1.4,
        metadata: 0.75,
        preference: 0.08,
        artistAffinity: 0.04,
        exploration: 0.18,
        freshness: 0.12,
        multiSeed: 0.2,
    },

    SOURCE_QUOTAS: {
        dailyMixExplorationRatio: 0.2,
        smartMixExplorationRatio: 0.15,
    },

    DIVERSITY: {
        maxPerArtist: 3,
        upNextMaxPerArtist: 2,
    },

    LIMITS: {
        maxCoListenTargetsPerTrack: 50,
        maxCoListenSources: 1000,
        maxDiagnostics: 50,
    },

    // Storage keys
    STORAGE_KEY_PROFILES: 'utopia_rec_profiles',
    STORAGE_KEY_PREFS: 'utopia_rec_prefs',
    STORAGE_KEY_HISTORY: 'utopia_rec_history',
};

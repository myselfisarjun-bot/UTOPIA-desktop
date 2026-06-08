import { useState, useEffect, useCallback } from 'react';
import { getSuggestions, isExpectedConnectivityError, searchVideos } from '../utils/api';

/**
 * A hook that bridges the "Innertube" request pattern to our working backend API (api.js).
 * This ensures we use the proxy server (avoiding CORS) while keeping the component logic similar.
 */
const useInnertubeData = (endpoint, options = {}) => {
    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(null);

    const fetchData = useCallback(async (forceRefresh = false) => {
        setLoading(true);
        setError(null);

        try {
            // Map 'endpoint' requests to api.js calls
            let result = null;

            switch (endpoint) {
                case 'history':
                    // For now, history simulates "Recent" via local storage or random search if empty
                    // In a real app with auth, this would hit the backend history endpoint
                    // Here we fall back to a "safe" search or empty list
                    result = [];
                    break;

                case 'explore':
                case 'new_releases':
                    // Map 'explore' to a generic broad search or trending
                    // Using "New Music" search as proxy for explore/new releases
                    result = await searchVideos("new trending music", options.limit || 20, {
                        noCancelPrevious: options.noCancelPrevious !== false
                    });
                    break;

                case 'search_suggestions':
                    // Use backend suggestions
                    const query = options.query || '';
                    if (query.length > 0) {
                        const suggestionContainer = await getSuggestions(query);
                        result = suggestionContainer.suggestions;
                    } else {
                        result = [];
                    }
                    break;

                case 'get_search':
                    const q = options.query || 'music';
                    result = await searchVideos(q, options.limit || 20, {
                        noCancelPrevious: options.noCancelPrevious || false
                    });
                    break;

                default:
                    console.warn(`[useInnertubeData] Unknown endpoint: ${endpoint}`);
                    result = [];
            }

            setData(result);
        } catch (err) {
            if (!isExpectedConnectivityError(err)) {
                console.error(`[useInnertubeData] Error fetching ${endpoint}:`, err);
            }
            setError(err);

            // Fallback data for specific critical sections to prevent blank screens
            if (endpoint === 'explore' || endpoint === 'new_releases') {
                setData([]); // Empty list handling in UI
            }
        } finally {
            setLoading(false);
        }
    }, [endpoint, JSON.stringify(options)]);

    useEffect(() => {
        fetchData();
    }, [fetchData]);

    return { data, loading, isLoading: loading, error, fetchData };
};

export default useInnertubeData;

import { FiClock, FiHeart, FiMusic, FiSearch } from 'react-icons/fi';

const EMPTY_SUGGESTIONS = [];
const SOURCE_TYPES = ['history', 'recent', 'favorite', 'api'];
const SOURCE_LABELS = {
    history: 'Recently Searched',
    recent: 'Continue Listening',
    favorite: 'From Favorites',
    api: 'Search Results'
};
const SOURCE_ICONS = {
    history: <FiClock className="w-5 h-5 text-white/40 group-hover:text-white flex-shrink-0" />,
    recent: <FiMusic className="w-5 h-5 text-white/60 group-hover:text-white flex-shrink-0" />,
    favorite: <FiHeart className="w-5 h-5 text-white/60 group-hover:text-white flex-shrink-0" />,
    api: <FiSearch className="w-5 h-5 text-white/40 group-hover:text-white flex-shrink-0" />,
};

const highlightMatch = (text, query, isSelected) => {
    if (!query || !text) return <span className="font-medium text-white">{text}</span>;
    const lowerText = text.toLowerCase();
    const lowerQuery = query.toLowerCase();
    const index = lowerText.indexOf(lowerQuery);

    if (index === -1) return <span className="font-medium text-white">{text}</span>;

    return (
        <span className="font-medium text-white">
            {text.slice(0, index)}
            <span className={isSelected ? 'text-white underline underline-offset-4' : 'text-white/80'}>
                {text.slice(index, index + query.length)}
            </span>
            {text.slice(index + query.length)}
        </span>
    );
};

/**
 * SearchSuggestions - Dropdown for search autocomplete
 * Renders suggestions with source icons and keyboard navigation support
 */
const SearchSuggestions = ({
    suggestions = EMPTY_SUGGESTIONS,
    selectedIndex = -1,
    onSelect,
    onHover,
    isLoading = false,
    query = ''
}) => {
    // If no query and no history/loading, don't show the dropdown at all
    if (!isLoading && suggestions.length === 0 && !query.trim()) {
        return null;
    }

    const renderItem = (suggestion, index, actualIndex) => (
        <li
            key={suggestion.id || `${suggestion.type}-${suggestion.text}-${actualIndex}`}
        >
            <button
                type="button"
                className={`
                    group w-full flex items-center gap-4 px-5 py-3 cursor-pointer font-sans text-left transition-all duration-[300ms] border-l-2
                    ${actualIndex === selectedIndex
                        ? 'bg-white/10 border-white shadow-[0_0_15px_rgba(255,255,255,0.15)]'
                        : 'bg-transparent border-transparent hover:bg-white/5'}
                `}
                onMouseDown={(e) => {
                    e.preventDefault();
                }}
                onClick={() => onSelect(suggestion)}
                onMouseEnter={() => onHover(actualIndex)}
            >
                {/* Source icon */}
                <div className="flex-shrink-0 opacity-70 group-hover:opacity-100 transition-opacity">
                    {SOURCE_ICONS[suggestion.type] || SOURCE_ICONS.api}
                </div>

                {/* Thumbnail (only for tracks/videos, NOT history) */}
                {suggestion.thumbnail && suggestion.type !== 'history' && (
                    <div className="w-10 h-7 rounded overflow-hidden shadow-sm flex-shrink-0 group-hover:scale-105 transition-transform">
                        <img
                            src={suggestion.thumbnail}
                            alt=""
                            className="w-full h-full object-cover"
                        />
                    </div>
                )}

                {/* Text content */}
                <div className="flex-1 min-w-0">
                    <div className="truncate text-[15px] tracking-wide">
                        {highlightMatch(suggestion.text, query, actualIndex === selectedIndex)}
                    </div>
                    {suggestion.artist && (
                        <div className="text-[11px] font-medium uppercase tracking-wider truncate text-gray-400 mt-0.5">
                            {suggestion.artist}
                        </div>
                    )}
                </div>
            </button>
        </li>
    );

    return (
        <div className="absolute top-16 left-0 right-0 glass-panel rounded-2xl shadow-[0_10px_40px_-5px_rgba(0,0,0,0.5)] border border-white/10 overflow-hidden z-[60] py-2 animate-enter">
            {isLoading && suggestions.length === 0 ? (
                <div className="px-5 py-6 text-center">
                    <div className="text-xs font-black text-white/40 tracking-[0.2em] uppercase animate-pulse">Searching Frequency...</div>
                </div>
            ) : (
                <ul className="max-h-[70vh] overflow-y-auto hover-scrollbar py-2">
                    {/* Empty State Prompt */}
                    {!isLoading && suggestions.length === 0 && (
                        <li className="px-6 py-8 text-center opacity-40">
                            <FiSearch className="mx-auto mb-2 text-xl" />
                            <div className="text-[10px] font-black uppercase tracking-[0.1em]">No exact matches found</div>
                            <div className="text-[12px] mt-2">Press enter to search for "{query}"</div>
                        </li>
                    )}

                    {/* Source mapping */}
                    {SOURCE_TYPES.map(type => {
                        const items = suggestions.filter(s => s.type === type);
                        if (items.length === 0) return null;

                        return (
                            <li key={type} className="mb-2 last:mb-0">
                                <div className="px-5 py-2 text-[9px] font-black text-white/30 uppercase tracking-[0.15em] flex items-center gap-2">
                                    <span className="flex-shrink-0">{SOURCE_LABELS[type]}</span>
                                    <div className="h-px flex-1 bg-white/5" />
                                </div>
                                <ul>
                                    {items.map((s, i) => {
                                        // Calculate global index for selection
                                        const typeIdx = SOURCE_TYPES.indexOf(type);
                                        let globalIdx = 0;
                                        for (let k = 0; k < typeIdx; k++) {
                                            globalIdx += suggestions.filter(x => x.type === SOURCE_TYPES[k]).length;
                                        }
                                        return renderItem(s, i, globalIdx + i);
                                    })}
                                </ul>
                            </li>
                        );
                    })}
                </ul>
            )}
        </div>
    );
};

export default SearchSuggestions;

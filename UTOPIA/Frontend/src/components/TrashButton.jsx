import React, { useState } from 'react';

/**
 * TrashButton component with lid flip micro-interaction.
 * Follows specifications:
 * 1. Lid rotates -45 degrees from bottom-left (200ms)
 * 2. Lid rotates back to 0 degrees with bounce (300ms)
 */
const TrashButton = ({ onClick, className = "", ariaLabel = "Delete" }) => {
    const [isAnimate, setIsAnimate] = useState(false);

    const handleClick = (e) => {
        e.stopPropagation();
        setIsAnimate(true);
        // Reset animation state after it completes
        setTimeout(() => setIsAnimate(false), 600);
        onClick(e);
    };

    return (
        <button
            type="button"
            onClick={handleClick}
            aria-label={ariaLabel}
            className={`group/trash min-w-11 min-h-11 rounded-full flex items-center justify-center transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-2 focus-visible:ring-offset-[#121212]
        text-red-500 group-hover:text-red-200 hover:!text-white ${className}`}
            title="Delete"
        >
            <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="overflow-visible"
            >
                {/* Bin Body */}
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
                <path d="M10 11v6" />
                <path d="M14 11v6" />

                {/* Lid Group - Pivot point bottom-left of the line at y=6 */}
                <g
                    className={isAnimate ? "trash-lid-animate" : ""}
                    style={{ transformOrigin: '3px 6px' }}
                >
                    <path d="M3 6h18" />
                    <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                </g>
            </svg>
        </button>
    );
};

export default TrashButton;

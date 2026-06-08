import React, { useState, useEffect } from 'react';
import { FiHeart } from 'react-icons/fi';
import { FaHeart } from 'react-icons/fa';

/**
 * HeartButton component with burst micro-interaction.
 * Follows specifications: 
 * 1. Squash to 0.6 (100ms)
 * 2. Rapid pop to 1.2 + swap to solid red + particle explosion (100ms)
 * 3. Bouncy settle back to 1.0 (150ms)
 */
const HeartButton = ({ isFavorite, onClick, className = "" }) => {
    const [isAnimating, setIsAnimating] = useState(false);

    const handleClick = (e) => {
        e.stopPropagation();
        // Only animate when liking (empty -> red)
        if (!isFavorite) {
            setIsAnimating(true);
        }
        onClick(e);
    };

    useEffect(() => {
        if (isAnimating) {
            const timer = setTimeout(() => setIsAnimating(false), 500);
            return () => clearTimeout(timer);
        }
    }, [isAnimating]);

    return (
        <div className={`relative inline-block ${className}`}>
            <button
                type="button"
                aria-label={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
                onClick={handleClick}
                className={`relative z-10 transition-all duration-[300ms] cubic-bezier(0.16, 1, 0.3, 1)
          ${isAnimating ? 'heart-animation' : 'hover:scale-110 active:scale-95'} 
          ${isFavorite ? 'text-white' : 'text-white/30 group-hover:text-white'}
          flex items-center justify-center w-11 h-11 rounded-full outline-none`}
                title={isFavorite ? "Unlike" : "Like"}
            >
                {isFavorite ? (
                    <FaHeart size={18} />
                ) : (
                    <FiHeart size={18} />
                )}
            </button>

            {isAnimating && (
                <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
                    {[...Array(8)].map((_, i) => (
                        <div
                            key={i}
                            className="particle"
                            style={{
                                '--angle': `${i * 45}deg`,
                                position: 'absolute'
                            }}
                        />
                    ))}
                </div>
            )}
        </div>
    );
};

export default HeartButton;

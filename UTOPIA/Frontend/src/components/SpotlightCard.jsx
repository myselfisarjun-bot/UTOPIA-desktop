import React, { useState, useRef } from 'react';

const SpotlightCard = ({ children, className = "", spotlightColor = "rgba(255,255,255,0.25)" }) => {
    const [mousePosition, setMousePosition] = useState({ x: 0, y: 0 });
    const [isHovering, setIsHovering] = useState(false);
    const containerRef = useRef(null);

    const handleMouseMove = (e) => {
        if (!containerRef.current) return;
        const rect = containerRef.current.getBoundingClientRect();
        setMousePosition({ x: e.clientX - rect.left, y: e.clientY - rect.top });
    };

    return (
        <div
            ref={containerRef}
            onMouseMove={handleMouseMove}
            onMouseEnter={() => setIsHovering(true)}
            onMouseLeave={() => setIsHovering(false)}
            className={`relative overflow-hidden ${className}`}
        >
            {/* Border Spotlight Gradient */}
            <div
                className="absolute inset-0 transition-opacity duration-500 ease-in-out pointer-events-none z-0"
                style={{
                    opacity: isHovering ? 1 : 0,
                    background: `radial-gradient(180px circle at ${mousePosition.x}px ${mousePosition.y}px, ${spotlightColor}, transparent 60%)`
                }}
            />

            {/* Inner Surface Spotlight */}
            <div
                className="absolute inset-[1px] bg-[#121212]/90 backdrop-blur-xl rounded-[inherit] z-0 overflow-hidden pointer-events-none"
            >
                <div
                    className="pointer-events-none absolute -inset-px opacity-0 transition-opacity duration-500 z-10"
                    style={{
                        opacity: isHovering ? 0.15 : 0,
                        background: `radial-gradient(400px circle at ${mousePosition.x}px ${mousePosition.y}px, white, transparent 40%)`
                    }}
                />
            </div>

            {/* Content sitting in normal flow to give parent dynamic height */}
            <div className="relative z-20 h-full w-full p-[1px] rounded-[inherit]">
                {children}
            </div>
        </div>
    );
};

// Wait, the `className` logic usually applies to the OUTER container.
// If the user passes `rounded-2xl`, it works on Outer.
// We need `inset-[1px]` on Inner to reveal the border.
// `rounded-[inherit]` on Inner should work if Outer has rounding.

export default SpotlightCard;

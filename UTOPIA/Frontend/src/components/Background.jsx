import React, { useState, useEffect } from 'react';
import useStore from '../store/useStore';

const Background = () => {
    const currentTrack = useStore(state => state.currentTrack);
    const [backImg, setBackImg] = useState('');
    const [prevImg, setPrevImg] = useState('');
    const [isFading, setIsFading] = useState(false);

    useEffect(() => {
        const nextImg = currentTrack?.thumbnailHigh || currentTrack?.thumbnail || '';
        if (nextImg !== backImg) {
            setPrevImg(backImg);
            setBackImg(nextImg);
            setIsFading(true);
            const timer = setTimeout(() => setIsFading(false), 1000);
            return () => clearTimeout(timer);
        }
    }, [currentTrack?.id]);

    return (
        <div className="fixed inset-0 z-[0] pointer-events-none overflow-hidden bg-[#030303]">
            {/* Dynamic Album Art Layers */}
            {prevImg && (
                <div
                    className="absolute inset-0 z-[0] bg-cover bg-center transition-opacity duration-1000"
                    style={{
                        backgroundImage: `url(${prevImg})`,
                        filter: 'blur(100px) brightness(0.45)',
                        transform: 'scale(1.15)',
                        opacity: isFading ? 1 : 0
                    }}
                />
            )}
            {backImg && (
                <div
                    className="absolute inset-0 z-[1] bg-cover bg-center transition-opacity duration-1000"
                    style={{
                        backgroundImage: `url(${backImg})`,
                        filter: 'blur(100px) brightness(0.45)',
                        transform: 'scale(1.15)',
                        opacity: isFading ? 0 : 1
                    }}
                />
            )}

            {/* Overlay Gradient to blend with VOID */}
            <div className="absolute inset-0 z-[2] bg-gradient-to-b from-transparent via-[#030303]/20 to-[#030303] opacity-70" />

            {/* Animated Organic Orbs - Subtle extra layers */}
            <div className="absolute top-[-10%] left-[-10%] w-[50vw] h-[50vw] rounded-full bg-white opacity-[0.03] blur-[120px] animate-blob mix-blend-screen z-[3]" />
            <div className="absolute top-[20%] right-[-10%] w-[45vw] h-[45vw] rounded-full bg-white opacity-[0.02] blur-[120px] animate-blob animation-delay-2000 mix-blend-screen z-[3]" />
            <div className="absolute bottom-[-10%] left-[20%] w-[55vw] h-[55vw] rounded-full bg-white opacity-[0.02] blur-[120px] animate-blob animation-delay-4000 mix-blend-screen z-[3]" />

            {/* Noise Texture Overlay for that 'frosted' feel */}
            <div className="absolute inset-0 opacity-[0.025] mix-blend-overlay z-[4]"
                style={{ backgroundImage: `url("data:image/svg+xml,%3Csvg viewBox='0 0 200 200' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='noiseFilter'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.65' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23noiseFilter)'/%3E%3C/svg%3E")` }}
            />
        </div>
    );
};

export default Background;

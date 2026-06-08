import React from 'react';

const SkeletonCard = ({ width = '100%', height = '100%' }) => (
    <div className="flex flex-col gap-2" style={{ width, height }}>
        <div
            className="w-full bg-[#282828] rounded-md animate-pulse"
            style={{ aspectRatio: '1/1' }}
        />
        <div className="h-4 bg-[#282828] rounded w-3/4 animate-pulse" />
        <div className="h-3 bg-[#282828] rounded w-1/2 animate-pulse" />
    </div>
);

export default SkeletonCard;

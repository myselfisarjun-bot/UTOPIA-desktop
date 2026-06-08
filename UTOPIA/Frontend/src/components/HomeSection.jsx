import React from 'react';
import QuickPicksSection from './sections/QuickPicksSection';
import RecentlyPlayedSection from './sections/RecentlyPlayedSection';
import RecommendationsSection from './sections/RecommendationsSection';
import NewReleasesSection from './sections/NewReleasesSection';
import ArtistsSection from './sections/ArtistsSection';
import FeaturedPlaylistsSection from './sections/FeaturedPlaylistsSection';

const HomeSection = () => {
    return (
        <div className="w-full max-w-full">
            {/* Spacing wrapper */}
            <div className="flex flex-col gap-8">
                <QuickPicksSection />
                <RecentlyPlayedSection />
                <RecommendationsSection />
                <NewReleasesSection />
                <ArtistsSection />
                <FeaturedPlaylistsSection />
            </div>

            {/* Footer / Copyright / Bottom padding handled by main layout */}
        </div>
    );
};

export default HomeSection;

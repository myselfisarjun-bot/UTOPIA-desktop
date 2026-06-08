import React from 'react';
import useStore from './store/useStore';
import { useShallow } from 'zustand/react/shallow';
import HeaderBar from './components/HeaderBar';
import Sidebar from './components/Sidebar';
import PlayerBar from './components/PlayerBar';
import HomeSection from './components/HomeSection';
import Explore from './components/Explore';
import Favorites from './components/Favorites';
import LocalMusic from './components/LocalMusic';
import SearchResults from './components/SearchResults';
import Playlists from './components/Playlists';
import PlaylistDetail from './components/PlaylistDetail';
import Recent from './components/Recent';
import Settings from './components/Settings';
import Profile from './components/Profile';
import NowPlaying from './components/NowPlaying';
import Queue from './components/Queue';
import LyricsPanel from './components/LyricsPanel';
import Background from './components/Background';
import SmartMix from './components/SmartMix';
import CreatePlaylistModal from './components/CreatePlaylistModal';
import Toast from './components/Toast';
import ErrorBoundary from './components/ErrorBoundary';
import RightSidebar from './components/RightSidebar';
import SectionView from './components/SectionView';
import MobileNavigation from './components/MobileNavigation';

const ViewContent = ({ currentView }) => {
  if (currentView === 'home') return <HomeSection />;
  if (currentView === 'explore') return <Explore />;
  if (currentView === 'favorites') return <Favorites />;
  if (currentView === 'library') return <Playlists />;
  if (currentView === 'local') return <LocalMusic />;
  if (currentView === 'search') return <SearchResults />;
  if (currentView === 'recent') return <Recent />;
  if (currentView === 'settings') return <Settings />;
  if (currentView === 'profile') return <Profile />;
  if (currentView === 'playing') return <NowPlaying />;
  if (currentView === 'smart-mix') return <SmartMix />;
  if (currentView === 'queue') return <Queue embedded />;

  if (currentView === 'lyrics') {
    return (
      <div className="h-full w-full overflow-hidden">
        <LyricsPanel />
      </div>
    );
  }

  if (currentView?.startsWith('section/')) {
    return <SectionView />;
  }

  if (currentView?.startsWith('playlist/')) {
    const playlistId = currentView.split('/')[1];
    return <PlaylistDetail playlistId={playlistId} />;
  }

  return (
    <div className="flex flex-col items-center justify-center h-full text-gray-500 gap-4">
      <div className="text-6xl opacity-20 font-black tracking-tighter uppercase">Demo View</div>
      <div className="text-sm font-medium tracking-widest uppercase">Frequency {currentView} Not Synced</div>
    </div>
  );
};

function App() {
  const { currentView, showQueue, currentTrack, isFullScreen } = useStore(useShallow(state => ({
    currentView: state.currentView,
    showQueue: state.showQueue,
    currentTrack: state.currentTrack,
    isFullScreen: state.isFullScreen,
  })));

  React.useEffect(() => {
    document.title = 'UTOPIA - Music Player';

    const descriptionMeta = document.querySelector('meta[name="description"]');
    const previousDescription = descriptionMeta?.getAttribute('content') || '';
    descriptionMeta?.setAttribute(
      'content',
      'UTOPIA desktop music player for search, playback, queues, favorites, lyrics, and smarter mixes.'
    );

    return () => {
      document.title = 'UTOPIA - Pre-launch Waitlist';
      if (previousDescription) {
        descriptionMeta?.setAttribute('content', previousDescription);
      }
    };
  }, []);

  // Lyrics and Now Playing both depend on the full-bleed media backdrop.
  const isImmersive = isFullScreen || currentView === 'lyrics' || currentView === 'playing';

  return (
    <div className={`bg-black text-white h-full w-full overflow-hidden selection:bg-white selection:text-black font-sans flex flex-col transition-all duration-500 ${isImmersive ? 'p-0 gap-0' : 'p-0 md:p-2 gap-0 md:gap-2'}`}>

      <ErrorBoundary>
        {/* Immersive Background Layer - Covers whole screen */}
        {isImmersive && currentTrack?.thumbnail && (
          <div className="fixed inset-0 z-0 transition-opacity duration-[1500ms] ease-in-out">
            <div
              className="absolute inset-0 bg-cover bg-center scale-110 animate-pulse-slow px-4 opacity-60"
              style={{
                backgroundImage: `url(${currentTrack.thumbnail})`,
                filter: 'blur(8px) saturate(160%)',
              }}
            />
            <div className="absolute inset-0 bg-gradient-to-b from-black/20 via-transparent to-transparent" />
          </div>
        )}

        {/* Top Section: Sidebar + Main + Queue */}
        <div className={`flex-1 flex min-h-0 transition-all duration-[700ms] ease-in-out ${isImmersive ? 'gap-0' : 'gap-0 md:gap-2'}`}>
          {/* 1. Sidebar Panel - Smooth Collapse */}
          <div className={`hidden md:flex h-full flex-col transition-all duration-[700ms] ease-in-out overflow-hidden ${isImmersive ? 'w-0 opacity-0' : 'w-auto opacity-100'}`}>
            <Sidebar />
          </div>


          {/* 2. Main Content Panel */}
          <main className={`flex-1 relative flex flex-col overflow-hidden transition-all duration-[700ms] ease-in-out ${isImmersive ? 'rounded-none bg-transparent' : 'rounded-none md:rounded-lg bg-[#121212]'}`}>


            {/* Header is now sticky inside the main panel */}
            <HeaderBar />

            {/* Scrollable View Area */}
            <div
              className={`flex-1 overflow-y-auto scroll-smooth z-10 hover-scrollbar ${isImmersive ? '' : 'p-4 sm:p-5 md:p-6'}`}
            >
              <div className="pb-8 min-h-full">
                <div key={currentView} className="animate-enter min-h-full">
                  <ViewContent currentView={currentView} />
                </div>
              </div>
            </div>

          </main>

          {/* 3. Right Sidebar Panel (Queue or Now Playing) - Smooth Collapse */}
          <div className={`hidden xl:flex h-full flex-col transition-all duration-[700ms] ease-in-out overflow-hidden ${isImmersive ? 'w-0 opacity-0' : 'w-auto opacity-100'}`}>
            {showQueue && currentView !== 'queue' ? <Queue /> : <RightSidebar />}
          </div>
        </div>

        {/* Bottom Section: Player Bar */}
        <div className={`transition-all duration-500 ${isImmersive ? 'px-6 pb-2 immersive-player-blend' : ''}`}>
          <PlayerBar />
        </div>
        {!isImmersive && <MobileNavigation />}

        {/* Modal Overlays */}
        <CreatePlaylistModal />
        <Toast />

      </ErrorBoundary>
    </div>
  );
}

export default App;

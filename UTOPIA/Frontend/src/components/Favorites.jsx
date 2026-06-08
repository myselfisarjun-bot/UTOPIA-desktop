import { useState } from 'react';
import { FiMusic, FiList, FiPlay } from 'react-icons/fi';
import { FaHeart } from 'react-icons/fa';
import useStore from '../store/useStore';
import { useShallow } from 'zustand/react/shallow';
import MediaList from './MediaList';

const Favorites = () => {
  const {
    favorites,
    favoritePlaylists,
    toggleFavoritePlaylist,
    setQueue,
    playTrack: playStoreTrack,
    setCurrentView,
  } = useStore(useShallow(state => ({
    favorites: state.favorites,
    favoritePlaylists: state.favoritePlaylists,
    toggleFavoritePlaylist: state.toggleFavoritePlaylist,
    setQueue: state.setQueue,
    playTrack: state.playTrack,
    setCurrentView: state.setCurrentView,
  })));

  const [activeTab, setActiveTab] = useState('songs');

  const playTrack = (track, index) => {
    setQueue(favorites, index);
    playStoreTrack(track);
  };

  const playPlaylist = (playlist) => {
    // For now, just navigate to it. 
    // Ideally we'd have a 'play all' function but navigation is safer for now.
    setCurrentView(`playlist/${playlist.id}`);
  };

  return (
    <div className="h-full flex flex-col overflow-hidden animate-fade-in">
      {/* Header */}
      <div className="p-5 sm:p-8 flex flex-col sm:flex-row sm:items-center gap-4 sm:gap-6 border-b border-white/10">
        <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-white flex items-center justify-center shadow-[0_0_40px_rgba(255,255,255,0.2)] flex-shrink-0">
          <FaHeart className="text-3xl sm:text-4xl text-black" />
        </div>
        <div>
          <h2 className="text-3xl sm:text-4xl font-black text-white tracking-tight mb-2">
            My Favorites
          </h2>
          <div className="flex flex-wrap items-center gap-3 sm:gap-4 text-sm font-medium text-gray-400">
            <span className="bg-white/10 px-3 py-1 rounded-full border border-white/10">{favorites.length} songs</span>
            <span className="w-1 h-1 bg-white/20 rounded-full"></span>
            <span className="bg-white/10 px-3 py-1 rounded-full border border-white/10">{favoritePlaylists.length} playlists</span>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-8 px-5 sm:px-8 py-5 sm:py-6 border-b border-white/5">
        <button
          type="button"
          aria-current={activeTab === 'songs' ? 'page' : undefined}
          onClick={() => setActiveTab('songs')}
          className={`min-h-11 px-1 text-sm font-bold transition-all relative ${activeTab === 'songs' ? 'text-white' : 'text-gray-400 hover:text-white'}`}
        >
          Songs
          {activeTab === 'songs' && <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-white shadow-[0_0_10px_rgba(255,255,255,0.5)] rounded-full" />}
        </button>
        <button
          type="button"
          aria-current={activeTab === 'playlists' ? 'page' : undefined}
          onClick={() => setActiveTab('playlists')}
          className={`min-h-11 px-1 text-sm font-bold transition-all relative ${activeTab === 'playlists' ? 'text-white' : 'text-gray-400 hover:text-white'}`}
        >
          Playlists
          {activeTab === 'playlists' && <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-white shadow-[0_0_10px_rgba(255,255,255,0.5)] rounded-full" />}
        </button>
      </div>

      <div className="flex-1 overflow-y-auto">
        {activeTab === 'songs' ? (
          <div className="pb-20">
            <MediaList
              tracks={favorites}
              onPlay={playTrack}
              showIndex={true}
            />
          </div>
        ) : (
          /* Playlists Tab */
          favoritePlaylists.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full text-center p-12">
              <div className="w-20 h-20 rounded-full bg-white/5 flex items-center justify-center mb-6">
                <FiList className="text-4xl text-white/20" />
              </div>
              <h3 className="text-xl font-bold text-white mb-2">No Favorite Playlists</h3>
            </div>
          ) : (
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-6 p-8">
              {favoritePlaylists.map((playlist) => (
                <div
                  key={playlist.id}
                  className="group relative p-3 rounded-2xl transition-all duration-[400ms] cubic-bezier(0.16, 1, 0.3, 1) hover:bg-white/5 hover:-translate-y-1"
                >
                  <button
                    type="button"
                    aria-label={`Open playlist ${playlist.title}`}
                    onClick={() => setCurrentView(`playlist/${playlist.id}`)}
                    className="block w-full text-left cursor-pointer"
                  >
                    <div className="aspect-square relative mb-4 rounded-xl overflow-hidden glass-panel border-white/5 bg-white/5 shadow-lg transition-all duration-400">
                      {playlist.thumbnail ? (
                        <img src={playlist.thumbnail} alt={playlist.title} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-700" />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center">
                          <FiMusic className="text-5xl text-white/30 group-hover:text-white/50 transition-colors" />
                        </div>
                      )}
                      <div className="absolute inset-0 bg-black/40 opacity-100 md:opacity-0 md:group-hover:opacity-100 focus-within:opacity-100 md:group-focus-within:opacity-100 transition-opacity flex items-center justify-center backdrop-blur-[2px]">
                        <FiPlay className="text-white text-3xl drop-shadow-md" />
                      </div>
                    </div>

                    <div className="px-1">
                      <h3 className="font-bold text-base truncate text-white mb-1 group-hover:underline transition-all underline-offset-4">{playlist.title}</h3>
                      <p className="text-xs text-gray-400 font-medium truncate">{playlist.artist || 'Unknown'}</p>
                    </div>
                  </button>

                  {/* Remove Button */}
                  <button
                    type="button"
                    aria-label={`Remove ${playlist.title} from favorite playlists`}
                    onClick={() => toggleFavoritePlaylist(playlist)}
                    className="absolute top-2 right-2 w-11 h-11 flex items-center justify-center bg-black/60 hover:bg-red-500/80 rounded-full text-white backdrop-blur-md opacity-100 md:opacity-0 md:group-hover:opacity-100 focus-within:opacity-100 md:group-focus-within:opacity-100 transition-all shadow-lg"
                    title="Remove from favorites"
                  >
                    <FaHeart className="text-sm" />
                  </button>
                </div>
              ))}
            </div>
          )
        )}
      </div>
    </div>
  );
};

export default Favorites;

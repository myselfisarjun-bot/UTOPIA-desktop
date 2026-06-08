import { FiHeart, FiMusic, FiX } from 'react-icons/fi';
import { FaHeart } from 'react-icons/fa';
import useStore from '../store/useStore';
import { useShallow } from 'zustand/react/shallow';
import SongMenu from './SongMenu';

const NowPlaying = () => {
  const { currentTrack, favorites, toggleFavorite, goBack } = useStore(useShallow(state => ({
    currentTrack: state.currentTrack,
    favorites: state.favorites,
    toggleFavorite: state.toggleFavorite,
    goBack: state.goBack,
  })));

  if (!currentTrack) {
    return (
      <div className="flex flex-col items-center justify-center h-full animate-fade-in text-center p-8">
        <div className="w-48 h-48 rounded-full border-4 border-white/5 bg-gradient-to-br from-gray-800 to-black flex items-center justify-center mb-8 shadow-[0_0_50px_rgba(0,0,0,0.5)] relative overflow-hidden group">
          <div className="absolute inset-0 bg-[url('https://grainy-gradients.vercel.app/noise.svg')] opacity-20"></div>
          <FiMusic className="text-8xl text-white/5 group-hover:text-white/20 transition-colors duration-700 transform group-hover:scale-110" />
          <div className="absolute inset-0 rounded-full border-t border-white/10 animate-spin-slow opacity-50"></div>
        </div>
        <h2 className="text-3xl font-black text-white mb-2 tracking-tight">Ready to Play</h2>
        <p className="text-gray-400 font-medium tracking-wide">Select a track from your library or explore new frequencies</p>
      </div>
    );
  }

  const favorite = favorites.some(track => track.id === currentTrack.id);

  return (
    <div className="flex flex-col items-center justify-center min-h-full p-4 sm:p-8 animate-fade-in">
      <div className="w-full max-w-lg glass-panel border border-white/10 p-5 sm:p-8 rounded-3xl shadow-[0_20px_60px_rgba(0,0,0,0.6)] relative overflow-hidden backdrop-blur-xl">
        {/* Close Button */}
        <button
          type="button"
          aria-label="Close now playing"
          onClick={goBack}
          className="absolute top-4 right-4 w-11 h-11 flex items-center justify-center rounded-full bg-white/5 hover:bg-white/10 text-gray-400 hover:text-white transition-all duration-300 z-20"
          title="Close"
        >
          <FiX size={20} />
        </button>

        {/* Ambient Glow */}
        <div className="absolute -top-20 -left-20 w-64 h-64 bg-white/5 rounded-full blur-[80px] pointer-events-none"></div>
        <div className="absolute -bottom-20 -right-20 w-64 h-64 bg-white/5 rounded-full blur-[80px] pointer-events-none"></div>

        {/* Album Art */}
        <div className="mb-8 w-full aspect-square rounded-2xl overflow-hidden shadow-2xl relative group">
          {currentTrack.thumbnailHigh || currentTrack.thumbnail ? (
            !currentTrack.thumbnailHigh?.includes('placeholder') && !currentTrack.thumbnail?.includes('placeholder') ? (
              <img
                src={currentTrack.thumbnailHigh || currentTrack.thumbnail}
                alt={currentTrack.title}
                className="w-full h-full object-cover transform group-hover:scale-105 transition-transform duration-1000 mb-0"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center bg-[#181818] text-white">
                <span className="text-9xl font-black opacity-20">{currentTrack.title?.charAt(0).toUpperCase() || 'M'}</span>
              </div>
            )
          ) : (
            <div className="w-full h-full flex items-center justify-center bg-[#181818] text-white">
              <span className="text-9xl font-black opacity-20">{currentTrack.title?.charAt(0).toUpperCase() || 'M'}</span>
            </div>
          )}

          {/* Shine effect */}
          <div className="absolute inset-0 bg-gradient-to-tr from-white/10 to-transparent opacity-100 md:opacity-0 md:group-hover:opacity-100 focus-within:opacity-100 md:group-focus-within:opacity-100 transition-opacity duration-700 pointer-events-none"></div>
        </div>

        {/* Track Info */}
        <div className="text-center w-full mb-8 space-y-2 relative z-10">
          <h1 className="text-xl sm:text-2xl font-black truncate text-white tracking-tight drop-shadow-lg">
            {currentTrack.title}
          </h1>
          <p className="text-lg text-gray-400 truncate font-medium">
            {currentTrack.artist}
          </p>
        </div>

        {/* Actions */}
        <div className="flex gap-4 w-full relative z-10">
          <button
            type="button"
            aria-pressed={favorite}
            aria-label={favorite ? `Remove ${currentTrack.title} from favorites` : `Add ${currentTrack.title} to favorites`}
            onClick={() => toggleFavorite(currentTrack)}
            className={`flex-1 py-4 rounded-xl font-bold flex items-center justify-center gap-3 transition-all duration-300 transform active:scale-95 ${favorite
              ? 'bg-white text-black shadow-[0_0_20px_rgba(255,255,255,0.3)]'
              : 'bg-white/5 hover:bg-white/10 text-white border border-white/5 hover:border-white/10'
              }`}
          >
            {favorite ? <FaHeart className="text-xl" /> : <FiHeart className="text-xl" />}
            <span className="uppercase tracking-wider text-sm">{favorite ? 'Liked' : 'Like'}</span>
          </button>

          <div className="bg-white/5 rounded-xl border border-white/5 hover:bg-white/10 transition-colors flex items-center justify-center w-16">
            <SongMenu track={currentTrack} variant="now-playing" />
          </div>
        </div>
      </div>
    </div>
  );
};

export default NowPlaying;

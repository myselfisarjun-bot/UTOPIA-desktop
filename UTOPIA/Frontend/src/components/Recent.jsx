import { FiClock } from 'react-icons/fi';
import useStore from '../store/useStore';
import { useShallow } from 'zustand/react/shallow';
import MediaList from './MediaList';

const Recent = () => {
  const {
    recentlyPlayed,
    setQueue,
    playTrack: playStoreTrack,
  } = useStore(useShallow(state => ({
    recentlyPlayed: state.recentlyPlayed,
    setQueue: state.setQueue,
    playTrack: state.playTrack,
  })));

  const playTrack = (track, index) => {
    setQueue(recentlyPlayed, index);
    playStoreTrack(track);
  };

  return (
    <div className="h-full flex flex-col overflow-hidden animate-fade-in">
      {/* Header */}
      <div className="p-5 sm:p-8 flex flex-col sm:flex-row sm:items-center gap-4 sm:gap-6 border-b border-white/10">
        <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl bg-white flex items-center justify-center shadow-[0_0_40px_rgba(255,255,255,0.2)] flex-shrink-0">
          <FiClock className="text-3xl sm:text-4xl text-black" />
        </div>
        <div>
          <h2 className="text-3xl sm:text-4xl font-black text-white tracking-tight mb-1">
            Recently Played
          </h2>
          <p className="text-sm text-gray-400 font-medium tracking-wide uppercase">
            Your journey through the ether
          </p>
        </div>
      </div>

      {recentlyPlayed.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center p-12 text-center">
          <div className="w-24 h-24 rounded-full bg-white/5 flex items-center justify-center mb-6">
            <FiClock className="text-5xl text-white/20" />
          </div>
          <h3 className="text-2xl font-bold text-white mb-2">No History Recorded</h3>
          <p className="text-gray-400 font-medium">Start listening to build your temporal log.</p>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto pb-20">
          <MediaList
            tracks={recentlyPlayed.filter(track => track && track.id && track.title)}
            onPlay={playTrack}
            showIndex={true}
          />
        </div>
      )}
    </div>
  );
};

export default Recent;

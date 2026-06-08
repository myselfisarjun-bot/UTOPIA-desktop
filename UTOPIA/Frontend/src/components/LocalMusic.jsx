import { useState, useRef, useEffect, useMemo } from 'react';
import { FiFolder, FiMusic, FiTrash2, FiPlay, FiPlus, FiAlertTriangle, FiThumbsDown, FiHeart } from 'react-icons/fi';
import { FaHeart, FaThumbsDown } from 'react-icons/fa';
import useStore from '../store/useStore';
import { useShallow } from 'zustand/react/shallow';
import PlaylistSelector from './PlaylistSelector';
import HeartButton from './HeartButton';
import TrashButton from './TrashButton';

const LOCAL_FILE_SESSION_ID = `local-session-${Date.now()}-${Math.random().toString(36).slice(2)}`;

const isLocalTrackUnavailable = (track) => (
  Boolean(track?.isLocal) &&
  (
    !track.url ||
    !track.url.startsWith('blob:') ||
    track.localSessionId !== LOCAL_FILE_SESSION_ID
  )
);

const formatDuration = (seconds) => {
  const duration = Number(seconds);
  if (!Number.isFinite(duration) || duration <= 0) return '0:00';
  const displaySeconds = Math.max(1, Math.round(duration));
  const hours = Math.floor(displaySeconds / 3600);
  const mins = Math.floor((displaySeconds % 3600) / 60);
  const secs = Math.floor(displaySeconds % 60);
  if (hours > 0) {
    return `${hours}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  }
  return `${mins}:${secs.toString().padStart(2, '0')}`;
};

const LocalMusic = () => {
  const {
    localTracks,
    setLocalTracks,
    addLocalTracks,
    removeLocalTrack,
    setQueue,
    playTrack: playStoreTrack,
    currentTrack,
    isPlaying: isPlaybackActive,
    setIsPlaying,
    addToQueue,
    showToast,
    dislikeTrack,
    undislikeTrack,
    isDisliked,
    toggleFavorite,
    favorites,
    settings,
  } = useStore(useShallow(state => ({
    localTracks: state.localTracks,
    setLocalTracks: state.setLocalTracks,
    addLocalTracks: state.addLocalTracks,
    removeLocalTrack: state.removeLocalTrack,
    setQueue: state.setQueue,
    playTrack: state.playTrack,
    currentTrack: state.currentTrack,
    isPlaying: state.isPlaying,
    setIsPlaying: state.setIsPlaying,
    addToQueue: state.addToQueue,
    showToast: state.showToast,
    dislikeTrack: state.dislikeTrack,
    undislikeTrack: state.undislikeTrack,
    isDisliked: state.isDisliked,
    toggleFavorite: state.toggleFavorite,
    favorites: state.favorites,
    settings: state.settings,
  })));

  const fileInputRef = useRef(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [invalidTracks, setInvalidTracks] = useState([]);
  const [selectedTrackForPlaylist, setSelectedTrackForPlaylist] = useState(null);
  const [isConfirmingClear, setIsConfirmingClear] = useState(false);
  const favoriteTrackIds = useMemo(() => new Set(favorites.map(track => track.id)), [favorites]);

  useEffect(() => {
    const invalid = localTracks.filter(isLocalTrackUnavailable);
    setInvalidTracks(invalid);
  }, [localTracks]);

  const handleFileSelect = async (e) => {
    const files = Array.from(e.target.files);
    const audioFiles = files.filter(file =>
      file.type.startsWith('audio/') ||
      file.name.match(/\.(mp3|wav|ogg|m4a|flac)$/i)
    );

    if (audioFiles.length === 0) {
      showToast('No audio files found.');
      return;
    }

    setIsProcessing(true);

    const newTracks = await Promise.all(
      audioFiles.map(async (file) => {
        const url = URL.createObjectURL(file);
        const audio = new Audio();
        audio.src = url;

        return new Promise((resolve) => {
          audio.addEventListener('loadedmetadata', () => {
            const fileName = file.name.replace(/\.[^/.]+$/, '');
            const [artist, title] = fileName.includes(' - ')
              ? fileName.split(' - ')
              : ['Unknown Channel', fileName];

            resolve({
              id: `local-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
              title: title.trim(),
              artist: artist.trim(),
              duration: audio.duration,
              thumbnail: null,
              url: url,
              isLocal: true,
              localSessionId: LOCAL_FILE_SESSION_ID,
              fileName: file.name,
            });
          });

          audio.addEventListener('error', () => {
            resolve(null);
          });
        });
      })
    );

    const validTracks = newTracks.filter(track => track !== null);
    addLocalTracks(validTracks);
    setIsProcessing(false);
    e.target.value = '';
  };

  const playTrack = (track) => {
    if (isLocalTrackUnavailable(track)) {
      showToast('Track unavailable. Re-add file.');
      return;
    }

    const playableTracks = localTracks.filter(item => !isLocalTrackUnavailable(item));
    const playableIndex = playableTracks.findIndex(item => item.id === track.id);
    if (playableIndex === -1) {
      showToast('Track unavailable. Re-add file.');
      return;
    }

    setQueue(playableTracks, playableIndex);
    playStoreTrack(track);
  };

  const handleTrackPlaybackAction = (track) => {
    if (isLocalTrackUnavailable(track)) {
      showToast('Track unavailable. Re-add file.');
      return;
    }

    if (currentTrack?.id === track.id) {
      setIsPlaying(!isPlaybackActive);
      return;
    }

    playTrack(track);
  };

  const getPlaybackActionLabel = (track, isInvalid, isCurrentTrack) => {
    if (isInvalid) return `Unavailable ${track.title}. Re-add file.`;
    if (!isCurrentTrack) return `Play ${track.title}`;
    return isPlaybackActive ? `Pause ${track.title}` : `Resume ${track.title}`;
  };

  const handleClearLocalTracks = () => {
    setLocalTracks([]);
    setIsConfirmingClear(false);
    showToast('Local library cleared', 'info');
  };

  return (
    <div className="h-full flex flex-col overflow-hidden animate-fade-in">
      {/* Header */}
      <div className="p-5 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-5 border-b border-white/10 bg-white/5">
        <div className="flex flex-col sm:flex-row sm:items-center gap-4 sm:gap-6">
          <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl bg-white flex items-center justify-center shadow-[0_0_40px_rgba(255,255,255,0.2)] flex-shrink-0">
            <FiFolder className="text-3xl sm:text-4xl text-black" />
          </div>
          <div>
            <h2 className="text-3xl sm:text-4xl font-black text-white tracking-tight mb-1">
              Local Library
            </h2>
            <p className="text-sm text-gray-400 font-medium tracking-wide">
              {localTracks.length} tracks imported from your device
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-3 sm:gap-4">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={isProcessing}
            className="h-12 px-5 sm:px-6 rounded-full bg-white text-black font-black hover:bg-gray-200 transition-colors shadow-[0_0_20px_rgba(255,255,255,0.2)] flex items-center gap-2 transform active:scale-95"
          >
            <FiPlus size={20} />
            {isProcessing ? 'PROCESSING...' : 'ADD FILES'}
          </button>

          {localTracks.length > 0 && (
            isConfirmingClear ? (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleClearLocalTracks}
                  className="h-12 px-4 rounded-full bg-red-500/25 hover:bg-red-500/35 text-white border border-red-500/30 text-xs font-black transition-all"
                >
                  CLEAR ALL
                </button>
                <button
                  type="button"
                  onClick={() => setIsConfirmingClear(false)}
                  className="h-12 px-4 rounded-full bg-white/10 hover:bg-white/15 text-white/80 hover:text-white border border-white/10 text-xs font-black transition-all"
                >
                  CANCEL
                </button>
              </div>
            ) : (
              <button
                type="button"
                aria-label="Clear local library"
                onClick={() => setIsConfirmingClear(true)}
                className="w-12 h-12 rounded-full bg-white/10 hover:bg-red-500/25 text-white/80 hover:text-white border border-white/10 flex items-center justify-center transition-all"
                title="Clear Library"
              >
                <FiTrash2 size={20} />
              </button>
            )
          )}
        </div>
      </div>

      {invalidTracks.length > 0 && (
        <div className="mx-8 mt-6 p-4 rounded-xl bg-red-500/10 border border-red-500/20 text-red-200 flex items-center gap-3 backdrop-blur-sm animate-enter">
          <FiAlertTriangle className="text-xl" />
          <span className="font-bold">{invalidTracks.length} tracks have broken links. Please re-add them.</span>
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        aria-label="Import local audio files"
        multiple
        accept="audio/*,.mp3,.wav,.ogg,.m4a,.flac"
        onChange={handleFileSelect}
        className="hidden"
      />

      {localTracks.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center p-12 text-center">
          <button
            type="button"
            aria-label="Select local audio files"
            onClick={() => fileInputRef.current?.click()}
            className="w-full max-w-2xl border-2 border-dashed border-white/10 rounded-3xl p-8 sm:p-16 flex flex-col items-center justify-center hover:border-white/30 hover:bg-white/5 transition-all cursor-pointer group"
          >
            <div className="w-24 h-24 rounded-full bg-white/5 flex items-center justify-center mb-6 group-hover:scale-110 transition-transform">
              <FiMusic className="text-5xl text-white/20 group-hover:text-white transition-colors" />
            </div>
            <h3 className="text-2xl font-bold text-white mb-2">Your Library is Empty</h3>
            <p className="text-gray-400 font-medium mb-8">Drop your audio files here or click to browse</p>
            <span className="px-8 py-3 rounded-full bg-white/10 group-hover:bg-white/20 text-white font-bold transition-colors">
              Select Audio Files
            </span>
          </button>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto pt-6 pb-20">
          <div className="md:hidden px-4 space-y-3">
            {localTracks.map((track) => {
              const isCurrentTrack = currentTrack?.id === track.id;
              const isCurrentTrackPlaying = isCurrentTrack && isPlaybackActive;
              const isInvalid = isLocalTrackUnavailable(track);
              const isTrackFavorite = favoriteTrackIds.has(track.id);

              return (
                <div
                  key={`mobile-${track.id}`}
                  className={`rounded-2xl border border-white/10 bg-white/[0.04] p-4 ${isCurrentTrack ? 'bg-white/10' : ''} ${isInvalid ? 'opacity-50 grayscale' : ''}`}
                >
                  <div className="flex items-start gap-3">
                    <button
                      type="button"
                      aria-label={getPlaybackActionLabel(track, isInvalid, isCurrentTrack)}
                      aria-pressed={isCurrentTrackPlaying}
                      onClick={() => handleTrackPlaybackAction(track)}
                      className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-full bg-white/10 text-gray-300 transition-colors hover:bg-white/15 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-2 focus-visible:ring-offset-black"
                    >
                      {isCurrentTrackPlaying ? (
                        <span className="w-4 h-4 relative flex items-center justify-center" aria-hidden="true">
                          <span className="absolute w-full h-full rounded-full bg-white animate-ping opacity-75"></span>
                          <span className="w-1.5 h-1.5 bg-white rounded-full relative z-10"></span>
                        </span>
                      ) : (
                        <FiPlay aria-hidden="true" />
                      )}
                    </button>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-start gap-3">
                        {track.thumbnail ? (
                          <img src={track.thumbnail} alt="" className="h-11 w-11 flex-shrink-0 rounded-lg object-cover shadow-sm" />
                        ) : (
                          <div className="h-11 w-11 flex-shrink-0 rounded-lg bg-[#1a1a1a] flex items-center justify-center">
                            <FiMusic className="text-white/40" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <p className="break-words text-sm font-bold leading-snug text-white">{track.title}</p>
                          <p className="mt-1 truncate text-xs font-medium text-[#b3b3b3]">{track.artist}</p>
                          <p className="mt-1 text-xs font-medium tabular-nums text-[#b3b3b3]">{formatDuration(track.duration)}</p>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="mt-3 flex items-center justify-end gap-2">
                    <button
                      type="button"
                      aria-label={isTrackFavorite ? `Remove ${track.title} from favorites` : `Add ${track.title} to favorites`}
                      aria-pressed={isTrackFavorite}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleFavorite(track);
                      }}
                      className="w-11 h-11 flex items-center justify-center rounded-full text-gray-400 hover:text-red-500 hover:bg-white/10 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-2 focus-visible:ring-offset-black"
                    >
                      {isTrackFavorite ? <FaHeart className="text-red-500" /> : <FiHeart />}
                    </button>

                    <button
                      type="button"
                      aria-label={`Add ${track.title} to playlist`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedTrackForPlaylist(track);
                      }}
                      className="w-11 h-11 flex items-center justify-center rounded-full text-gray-400 hover:text-white hover:bg-white/10 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-2 focus-visible:ring-offset-black"
                    >
                      <FiPlus />
                    </button>

                    <button
                      type="button"
                      aria-label={`Remove ${track.title} from local library`}
                      onClick={(e) => {
                        e.stopPropagation();
                        removeLocalTrack(track.id);
                      }}
                      className="w-11 h-11 flex items-center justify-center rounded-full text-gray-400 hover:text-red-500 hover:bg-white/10 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-2 focus-visible:ring-offset-black"
                    >
                      <FiTrash2 />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="hidden md:block w-full overflow-x-auto hover-scrollbar">
          <table className="w-full min-w-[680px] text-left border-collapse">
            <thead className="sticky top-0 z-10 glass-panel border-b border-white/10">
              <tr>
                <th className="py-3 px-6 font-bold text-xs text-gray-400 uppercase tracking-wider w-16 text-center">#</th>
                <th className="py-3 px-6 font-bold text-xs text-gray-400 uppercase tracking-wider">Title</th>
                <th className="py-3 px-6 font-bold text-xs text-gray-400 uppercase tracking-wider">Artist</th>
                <th className="py-3 px-6 font-bold text-xs text-gray-400 uppercase tracking-wider text-right">Time</th>
                <th className="py-3 px-6 font-bold text-xs text-gray-400 uppercase tracking-wider w-32 text-center">Actions</th>
              </tr>
            </thead>
            <tbody>
              {localTracks.map((track, index) => {
                const isCurrentTrack = currentTrack?.id === track.id;
                const isCurrentTrackPlaying = isCurrentTrack && isPlaybackActive;
                const isInvalid = isLocalTrackUnavailable(track);
                const isTrackFavorite = favoriteTrackIds.has(track.id);

                return (
                  <tr
                    key={track.id}
                    onClick={() => handleTrackPlaybackAction(track)}
                    className={`group border-b border-white/5 hover:bg-white/5 transition-all duration-[300ms] cubic-bezier(0.16, 1, 0.3, 1) cursor-pointer ${isCurrentTrack ? 'bg-white/10' : ''} ${isInvalid ? 'opacity-50 grayscale' : ''}`}
                  >
                    <td className="py-3 px-6 text-center">
                      <button
                        type="button"
                        aria-label={getPlaybackActionLabel(track, isInvalid, isCurrentTrack)}
                        aria-pressed={isCurrentTrackPlaying}
                        onClick={(event) => {
                          event.stopPropagation();
                          handleTrackPlaybackAction(track);
                        }}
                        className="mx-auto flex h-11 w-11 items-center justify-center rounded-full text-gray-400 transition-colors hover:bg-white/10 hover:text-white focus:outline-none focus:ring-2 focus:ring-white/40"
                      >
                        {isCurrentTrackPlaying ? (
                          <span className="w-4 h-4 relative flex items-center justify-center" aria-hidden="true">
                            <span className="absolute w-full h-full rounded-full bg-white animate-ping opacity-75"></span>
                            <span className="w-1.5 h-1.5 bg-white rounded-full relative z-10"></span>
                          </span>
                        ) : (
                          <span className="font-medium text-sm">{index + 1}</span>
                        )}
                      </button>
                    </td>

                    <td className="py-3 px-6">
                      <div className="flex items-center gap-4">
                        {track.thumbnail ? (
                          <img src={track.thumbnail} alt="" className="w-10 h-10 rounded-lg object-cover shadow-sm" />
                        ) : (
                          <div className="w-10 h-10 rounded-lg bg-[#1a1a1a] flex items-center justify-center">
                            <FiMusic className="text-white/40" />
                          </div>
                        )}
                        <span className={`font-bold text-sm ${isCurrentTrack ? 'text-white' : 'text-white'}`}>{track.title}</span>
                      </div>
                    </td>

                    <td className="py-3 px-6 text-sm text-gray-400">{track.artist}</td>

                    <td className="py-3 px-6 text-[13px] font-medium font-['Outfit'] text-[#b3b3b3] tabular-nums text-right">{formatDuration(track.duration)}</td>

                    <td className="py-3 px-6 text-center">
                      <div className="flex items-center justify-center gap-3 opacity-100 md:opacity-0 md:group-hover:opacity-100 focus-within:opacity-100 md:group-focus-within:opacity-100 transition-opacity">
                        <button
                          type="button"
                          aria-label={isTrackFavorite ? `Remove ${track.title} from favorites` : `Add ${track.title} to favorites`}
                          aria-pressed={isTrackFavorite}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleFavorite(track);
                          }}
                          className="w-11 h-11 flex items-center justify-center rounded-full text-gray-400 hover:text-red-500 hover:bg-white/10 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-2 focus-visible:ring-offset-black"
                        >
                          {isTrackFavorite ? <FaHeart className="text-red-500" /> : <FiHeart />}
                        </button>

                        <button
                          type="button"
                          aria-label={`Add ${track.title} to playlist`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedTrackForPlaylist(track);
                          }}
                          className="w-11 h-11 flex items-center justify-center rounded-full text-gray-400 hover:text-white hover:bg-white/10 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-2 focus-visible:ring-offset-black"
                        >
                          <FiPlus />
                        </button>

                        <button
                          type="button"
                          aria-label={`Remove ${track.title} from local library`}
                          onClick={(e) => {
                            e.stopPropagation();
                            removeLocalTrack(track.id);
                          }}
                          className="w-11 h-11 flex items-center justify-center rounded-full text-gray-400 hover:text-red-500 hover:bg-white/10 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-2 focus-visible:ring-offset-black"
                        >
                          <FiTrash2 />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
          {selectedTrackForPlaylist && (
            <PlaylistSelector
              track={selectedTrackForPlaylist}
              onClose={() => setSelectedTrackForPlaylist(null)}
            />
          )}
        </div>
      )}
    </div>
  );
};

export default LocalMusic;

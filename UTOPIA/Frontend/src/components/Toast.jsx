import React from 'react';
import useStore from '../store/useStore';
import { FiCheckCircle, FiInfo, FiAlertCircle, FiX } from 'react-icons/fi';

const getToastIcon = (type) => {
    switch (type) {
        case 'success': return <FiCheckCircle className="text-white" size={20} />;
        case 'error': return <FiAlertCircle className="text-white" size={20} />;
        default: return <FiInfo className="text-white" size={20} />;
    }
};

const dismissToast = () => {
    // Cancel the store's timer when manually dismissing
    if (window._utopiaToastTimer) {
        clearTimeout(window._utopiaToastTimer);
        window._utopiaToastTimer = null;
    }
    useStore.setState({ toast: { visible: false, message: '', type: 'info' } });
};

const Toast = () => {
    const toast = useStore(state => state.toast);

    // Timer is now handled centrally in store's showToast action
    // This prevents race conditions when multiple toasts fire in quick succession

    if (!toast || !toast.visible) return null;

    return (
        <div
            role={toast.type === 'error' ? 'alert' : 'status'}
            aria-live={toast.type === 'error' ? 'assertive' : 'polite'}
            className="fixed left-3 right-3 bottom-[calc(13rem+env(safe-area-inset-bottom))] z-[3000] animate-in slide-in-from-bottom-10 fade-in duration-300 sm:left-1/2 sm:right-auto sm:bottom-24 sm:-translate-x-1/2"
        >
            <div className="flex w-full max-w-[420px] items-center gap-3 bg-[#121212] border border-white/10 px-4 py-3 rounded-2xl shadow-2xl backdrop-blur-md sm:w-auto sm:min-w-[300px] sm:gap-4 sm:px-6 sm:py-4 sm:rounded-full">
                <div className="flex-shrink-0">
                    {getToastIcon(toast.type)}
                </div>
                <div className="flex-1">
                    <p className="text-sm font-bold text-white tracking-tight">
                        {toast.message}
                    </p>
                </div>
                <button
                    type="button"
                    aria-label="Dismiss notification"
                    onClick={dismissToast}
                    className="w-11 h-11 flex-shrink-0 flex items-center justify-center rounded-full text-gray-500 hover:text-white hover:bg-white/10 transition-colors ml-1"
                >
                    <FiX size={18} />
                </button>
            </div>
        </div>
    );
};

export default Toast;

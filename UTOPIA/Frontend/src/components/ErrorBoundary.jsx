import React from 'react';

/**
 * ErrorBoundary - Catches JavaScript errors in child component tree
 * Prevents the entire app from crashing when a component throws
 */
class ErrorBoundary extends React.Component {
    constructor(props) {
        super(props);
        this.state = { hasError: false, error: null, errorInfo: null };
    }

    static getDerivedStateFromError(error) {
        // Update state so the next render shows the fallback UI
        return { hasError: true, error };
    }

    componentDidCatch(error, errorInfo) {
        // Log error details for debugging
        console.error('[ErrorBoundary] Caught error:', error);
        console.error('[ErrorBoundary] Component stack:', errorInfo?.componentStack);
        this.setState({ errorInfo });
    }

    handleReset = () => {
        this.setState({ hasError: false, error: null, errorInfo: null });
    };

    handleReload = () => {
        window.location.reload();
    };

    render() {
        if (this.state.hasError) {
            // Fallback UI when an error is caught
            return (
                <div className="glass-panel p-8 m-4 text-center border border-white/10 rounded-2xl shadow-[0_20px_60px_rgba(0,0,0,0.5)] max-w-lg mx-auto mt-20">
                    <div className="text-4xl mb-4 animate-bounce">⚠️</div>
                    <h2 className="text-2xl font-black text-red-500 mb-2 tracking-tight">System Malfunction</h2>
                    <p className="text-gray-400 mb-8 font-medium">
                        {this.props.componentName
                            ? `The ${this.props.componentName} encountered a critical error.`
                            : 'A component has destabilized.'}
                    </p>
                    <div className="flex gap-4 justify-center">
                        <button
                            onClick={this.handleReset}
                            className="px-6 py-2.5 rounded-full bg-white/10 text-white font-bold hover:bg-white/20 transition-all hover:scale-105 active:scale-95 border border-white/5"
                        >
                            Try Again
                        </button>
                        <button
                            onClick={this.handleReload}
                            className="px-6 py-2.5 rounded-full bg-white text-black font-bold hover:bg-gray-200 transition-all hover:scale-105 active:scale-95 shadow-[0_0_20px_rgba(255,255,255,0.3)]"
                        >
                            Reboot System
                        </button>
                    </div>
                    {process.env.NODE_ENV === 'development' && this.state.error && (
                        <details className="mt-8 text-left text-xs bg-black/40 rounded-xl p-4 border border-white/5">
                            <summary className="cursor-pointer text-red-400 font-mono font-bold uppercase tracking-wider mb-2">Error Log</summary>
                            <pre className="text-red-300 overflow-auto max-h-48 font-mono whitespace-pre-wrap">
                                {this.state.error.toString()}
                                {this.state.errorInfo?.componentStack}
                            </pre>
                        </details>
                    )}
                </div>
            );
        }

        return this.props.children;
    }
}

export default ErrorBoundary;

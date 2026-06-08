/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Outfit', 'sans-serif'],
      },
      colors: {
        flux: {
          void: 'var(--flux-void)', // #030303
          surface: 'var(--flux-surface)', // #0a0a0a
          elevated: 'var(--flux-surface-elevated)', // #141414
          gold: '#ffffff', // Was var(--flux-gold)
          'gold-dim': '#e0e0e0',
          text: 'var(--text-primary)',
          'text-dim': 'var(--text-secondary)',
          glass: 'var(--glass-surface)',
          border: 'var(--glass-border)',
        }
      },
      transformOrigin: {
        'left-center': '0% 50%',
      },
      spacing: {
        'dock-collapsed': 'var(--sidebar-width-collapsed)',
        'dock-expanded': 'var(--sidebar-width-expanded)',
      },
      animation: {
        'enter': 'fadeInScale 0.3s cubic-bezier(0.16, 1, 0.3, 1) forwards',
        'pulse-slow': 'pulse 4s cubic-bezier(0.4, 0, 0.6, 1) infinite',
        'blob': 'blob 10s infinite',
        'breathe': 'breathe 8s ease-in-out infinite',
        'spin-slow': 'spin 3s linear infinite',
      },
      keyframes: {
        blob: {
          '0%': { transform: 'translate(0px, 0px) scale(1)' },
          '33%': { transform: 'translate(30px, -50px) scale(1.1)' },
          '66%': { transform: 'translate(-20px, 20px) scale(0.9)' },
          '100%': { transform: 'translate(0px, 0px) scale(1)' },
        },
        breathe: {
          '0%, 100%': { transform: 'scale(1)' },
          '50%': { transform: 'scale(1.05)' },
        },
      },
      backdropBlur: {
        'xs': '2px',
      },
    },
  },
  plugins: [],
}

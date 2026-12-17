/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        ink: '#0a0812',
        panel: '#141024',
        lavender: '#f0eefa',
        surface: '#f6f4fc',
        obsidian: '#080909',
        plum: '#6a4bd0',
        violet: '#6a4bd0',
        pink: '#d946a8',
        cyan: '#5747a8',
      },
      fontFamily: {
        sans: ['system-ui', '-apple-system', 'BlinkMacSystemFont', 'PingFang SC', 'Microsoft YaHei', 'Noto Sans SC', 'sans-serif'],
        display: ['system-ui', '-apple-system', 'BlinkMacSystemFont', 'PingFang SC', 'Microsoft YaHei', 'Noto Sans SC', 'sans-serif'],
      },
      boxShadow: {
        glow: '0 0 40px -8px rgba(124,92,255,0.6)',
        card: '0 18px 50px -20px rgba(0,0,0,0.8)',
      },
    },
  },
  plugins: [],
}

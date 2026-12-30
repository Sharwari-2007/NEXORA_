/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        gov: {
          navy: '#0B2C5F',
          navyDark: '#071E42',
          saffron: '#D96B27',
          green: '#1E6B3A',
          canvas: '#F4F6F9',
          border: '#D1D9E6',
          ink: '#1A202C',
          muted: '#4A5568',
        },
      },
      fontFamily: {
        sans: ['Inter', '"Noto Sans Devanagari"', 'system-ui', 'sans-serif'],
      },
    },
  },
  plugins: [],
}

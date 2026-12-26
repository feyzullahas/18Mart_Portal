import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Analytics } from '@vercel/analytics/react'
import './index.css'
import App from './App.tsx'

const THEME_PREF_KEY = 'themePreference';

const applyInitialTheme = () => {
  const saved = localStorage.getItem(THEME_PREF_KEY);
  const preference = (saved === 'light' || saved === 'dark' || saved === 'system') ? saved : 'system';
  const theme = preference === 'system'
    ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    : preference;

  document.documentElement.setAttribute('data-theme', theme);
};

applyInitialTheme();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
    <Analytics />
  </StrictMode>,
)

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  // Let updates activate after open tabs close, preserving unsaved edits.
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/service-worker.js').catch(console.error)
  })
}

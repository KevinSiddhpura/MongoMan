import { useSyncExternalStore } from 'react';

/** `sidebar` is how wide the list in Explore is, in rem, and `documents` whether its documents are a list or a table. `connections` is how the Connections page shows its servers, and `closed` are the groups that are folded up there. */
export const DEFAULTS = { theme: 'dark', text: 100, contrast: 'system', motion: 'system', font: 'standard', caps: 'on', spacing: 'normal', targets: 'normal', links: 'plain', sound: 'off', announce: '25', sidebar: 19, documents: 'list', connections: 'rows', closed: [] };
export const PRESETS = {
  'Easier to see': { text: 130, contrast: 'high', targets: 'large', links: 'underline' },
  'Easier to read': { font: 'readable', caps: 'off', spacing: 'wide', text: 115 },
  'Less movement': { motion: 'reduced' },
  'Screen reader': { announce: '10', sound: 'on', caps: 'off', motion: 'reduced' },
};
const KEY = 'mongoman-settings';
const OLD = 'mongomanager-settings'; // What the app was called before.
const media = (q) => window.matchMedia(q);
let settings = { ...DEFAULTS };
try { settings = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? localStorage.getItem(OLD)) }; } catch { /* storage may be off */ }

const system = { dark: media('(prefers-color-scheme: dark)'), reduce: media('(prefers-reduced-motion: reduce)'), contrast: media('(prefers-contrast: more)') };
export const isDark = () => settings.theme === 'dark' || (settings.theme === 'system' && system.dark.matches);
export const isStill = () => settings.motion === 'reduced' || (settings.motion === 'system' && system.reduce.matches);

/** In the Windows app the top bar is also the top of the window, with the buttons of Windows in its corner. */
export const inBar = Boolean(navigator.windowControlsOverlay?.visible);
document.documentElement.toggleAttribute('data-bar', inBar);

const listeners = new Set();
function apply() {
  const el = document.documentElement;
  el.classList.toggle('dark', isDark());
  el.style.setProperty('--scale', settings.text / 100);
  Object.assign(el.dataset, {
    contrast: settings.contrast === 'high' || (settings.contrast === 'system' && system.contrast.matches) ? 'high' : 'normal',
    motion: isStill() ? 'reduced' : 'full', font: settings.font, caps: settings.caps, spacing: settings.spacing, targets: settings.targets, links: settings.links,
  });
  // The Windows app gives the corner with its buttons this colour.
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', getComputedStyle(el).getPropertyValue('--background').trim());
}
export function change(patch) {
  settings = { ...settings, ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* fine */ }
  apply();
  listeners.forEach((f) => f());
}
export const current = () => settings;
export const useSettings = () => useSyncExternalStore((f) => { listeners.add(f); return () => listeners.delete(f); }, current);
for (const m of Object.values(system)) m.addEventListener('change', () => change({}));
apply();

export function chime(good = true) {
  if (settings.sound !== 'on') return;
  try {
    const audio = new AudioContext();
    (good ? [523, 784] : [392, 262]).forEach((pitch, i) => {
      const tone = audio.createOscillator();
      const volume = audio.createGain();
      const at = audio.currentTime + i * 0.18;
      tone.frequency.value = pitch;
      volume.gain.setValueAtTime(0.12, at);
      volume.gain.exponentialRampToValueAtTime(0.001, at + 0.35);
      tone.connect(volume).connect(audio.destination);
      tone.start(at);
      tone.stop(at + 0.36);
    });
    setTimeout(() => audio.close(), 1200);
  } catch { /* no sound available */ }
}

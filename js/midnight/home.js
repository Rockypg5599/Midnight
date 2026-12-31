import { initCountdown } from './countdown.js';
import { createMidnightScene } from './scene.js';
import { initSceneSync } from '../scenesync/app.js';

const $ = (selector) => document.querySelector(selector);
const londonClock = $('#london-clock');
const motionToggle = $('#motion-toggle');
const toast = $('#toast');
let toastTimer = 0;
let destroySceneSync = () => {};

const londonTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
});
function updateLondonTime() {
  if (londonClock) londonClock.textContent = londonTime.format(new Date());
}
updateLondonTime();
window.setInterval(updateLondonTime, 1000);

const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let userPausedMotion = false;
function syncMotionControl() {
  const systemPaused = prefersReducedMotion.matches;
  const paused = systemPaused || userPausedMotion;
  document.body.classList.toggle('reduce-motion', paused);
  if (!motionToggle) return;
  motionToggle.disabled = systemPaused;
  motionToggle.setAttribute('aria-pressed', String(paused));
  motionToggle.setAttribute('aria-label', systemPaused
    ? 'Ambient animation is disabled by your reduced-motion preference'
    : paused ? 'Resume ambient animation' : 'Pause ambient animation');
  const label = motionToggle.querySelector('span');
  if (label) label.textContent = systemPaused ? 'Reduced motion' : paused ? 'Motion off' : 'Motion on';
}
syncMotionControl();
motionToggle?.addEventListener('click', () => {
  if (prefersReducedMotion.matches) return;
  userPausedMotion = !userPausedMotion;
  syncMotionControl();
  window.dispatchEvent(new CustomEvent('midnight:motion', { detail: { reduced: document.body.classList.contains('reduce-motion') } }));
});
prefersReducedMotion.addEventListener?.('change', () => {
  syncMotionControl();
  window.dispatchEvent(new CustomEvent('midnight:motion', { detail: { reduced: document.body.classList.contains('reduce-motion') } }));
});

let scene;
try {
  scene = createMidnightScene($('#midnight-scene'));
} catch (error) {
  console.warn('The Midnight 3D scene could not start; the atmospheric backdrop remains available.', error);
  const canvas = $('#midnight-scene');
  if (canvas) canvas.hidden = true;
}

const destroyCountdown = initCountdown(document);
window.addEventListener('pagehide', (event) => {
  if (event.persisted) return;
  scene?.dispose();
  destroyCountdown?.();
  destroySceneSync();
});

function showToast(message) {
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add('visible');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove('visible'), 2800);
}

destroySceneSync = initSceneSync({ showToast });

$('#share-button')?.addEventListener('click', async () => {
  const data = {
    title: document.title,
    text: 'Midnight — a new year, a new beginning. Join the final moments of 2026.',
    url: window.location.href
  };
  if (navigator.share && window.matchMedia('(pointer: coarse)').matches) {
    try { await navigator.share(data); return; }
    catch (error) { if (error?.name === 'AbortError') return; }
  }
  try {
    await navigator.clipboard.writeText(data.url);
    showToast('Midnight link copied to clipboard.');
    return;
  } catch (_) {
    // A small fallback for local files and browsers without clipboard permission.
  }
  const field = document.createElement('textarea');
  field.value = data.url;
  field.setAttribute('readonly', '');
  field.style.position = 'fixed';
  field.style.left = '-9999px';
  document.body.append(field);
  field.select();
  let copied = false;
  try { copied = document.execCommand('copy'); } catch (_) { copied = false; }
  field.remove();
  showToast(copied ? 'Midnight link copied to clipboard.' : 'Copy the page address to share Midnight.');
});

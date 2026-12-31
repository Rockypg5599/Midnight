// ==UserScript==
// @name         Midnight SceneSync Companion
// @namespace    https://github.com/Rockypg5599/Midnight
// @version      1.2.1
// @description  Read-only, manual scene sync companion for supported streaming pages.
// @author       Midnight
// @homepageURL  https://rockypg5599.github.io/Midnight/scripts/
// @source       https://github.com/Rockypg5599/Midnight/blob/main/public/scripts/midnight-scenesync.user.js
// @supportURL   https://github.com/Rockypg5599/Midnight/issues
// @updateURL    https://rockypg5599.github.io/Midnight/scripts/midnight-scenesync.meta.js
// @downloadURL  https://rockypg5599.github.io/Midnight/scripts/midnight-scenesync.user.js
// @match        https://www.disneyplus.com/*
// @match        https://www.netflix.com/*
// @match        https://www.primevideo.com/*
// @match        https://www.amazon.com/gp/video/*
// @match        https://www.max.com/*
// @match        https://play.max.com/*
// @match        https://www.hulu.com/*
// @run-at       document-idle
// @noframes
// @grant        none
// ==/UserScript==

(() => {
  'use strict';

  const SCRIPT_VERSION = '1.2.1';
  const ROOT_ID = 'midnight-scenesync-companion';
  const CONFIG_TYPE = 'MIDNIGHT_SCENESYNC_CONFIG';
  const STATUS_TYPE = 'MIDNIGHT_SCENESYNC_STATUS';
  const PING_TYPE = 'MIDNIGHT_SCENESYNC_PING';
  const READY_TYPE = 'MIDNIGHT_SCENESYNC_READY';
  const MAX_SECONDS = 24 * 60 * 60;
  const MAX_DRIFT_SECONDS = 120;
  const DRIFT_STEP_SECONDS = 0.5;
  const SERVICE_HOSTS = [
    'disneyplus.com',
    'netflix.com',
    'primevideo.com',
    'amazon.com',
    'max.com',
    'hulu.com',
  ];

  // Customize this list for your Midnight deployment. The pattern allows HTTPS
  // origins whose hostname starts with "midnight."; localhost entries are exact.
  // Replies always target the exact validated event.origin, never a wildcard.
  const MIDNIGHT_ORIGIN_ALLOWLIST = [
    /^https:\/\/midnight\.[a-z0-9.-]+$/i,
    'https://rockypg5599.github.io',
    'http://localhost:3000',
    'http://localhost:4173',
    'http://localhost:5173',
    'http://localhost:8080',
    'http://127.0.0.1:3000',
    'http://127.0.0.1:4173',
    'http://127.0.0.1:5173',
    'http://127.0.0.1:8080',
    'http://[::1]:3000',
    'http://[::1]:4173',
    'http://[::1]:5173',
    'http://[::1]:8080',
  ];

  const state = {
    config: null,
    trustedOrigin: null,
    driftEstimate: 0,
    video: null,
    timer: null,
    observer: null,
    mutationTimer: null,
    resizeHandler: null,
    destroyed: false,
    calculationRequested: false,
    instanceId: `mss-${Date.now().toString(36)}`,
  };

  function isSupportedPage() {
    const host = window.location.hostname.toLowerCase();
    return SERVICE_HOSTS.some((domain) => host === domain || host.endsWith(`.${domain}`));
  }

  function isAllowedOrigin(origin) {
    if (typeof origin !== 'string' || origin === 'null') return false;

    let parsed;
    try {
      parsed = new URL(origin);
    } catch {
      return false;
    }
    if (parsed.origin !== origin || parsed.username || parsed.password) return false;

    return MIDNIGHT_ORIGIN_ALLOWLIST.some((entry) =>
      entry instanceof RegExp ? entry.test(origin) : entry === origin,
    );
  }

  function boundedSeconds(value) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
    return Math.min(value, MAX_SECONDS);
  }

  function safeId(value) {
    return typeof value === 'string' && /^[a-zA-Z0-9._:-]{1,80}$/.test(value) ? value : null;
  }

  function safeLabel(value) {
    if (typeof value !== 'string') return null;
    const label = value.trim();
    if (!label || label.length > 160) return null;
    return label;
  }

  // Incoming config carries display values only; URLs, code, and player commands are never accepted.
  function validateConfig(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data) || data.type !== CONFIG_TYPE) return null;

    const movie = safeLabel(data.movie);
    const scene = safeLabel(data.scene);
    const target = safeLabel(data.target);
    const playbackStart = safeLabel(data.playbackStart);
    const sceneTimestampSeconds = boundedSeconds(data.sceneTimestampSeconds);
    const startEpochMs = data.startEpochMs;
    const id = data.id === undefined ? null : safeId(data.id);

    if (!movie || !scene || !target || !playbackStart || sceneTimestampSeconds === null
      || !Number.isSafeInteger(startEpochMs)
      || (data.id !== undefined && !id)) return null;
    return { id, movie, scene, target, playbackStart, sceneTimestampSeconds, startEpochMs };
  }

  function formatTime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return 'Unavailable';
    const whole = Math.floor(seconds);
    const hours = Math.floor(whole / 3600);
    const minutes = Math.floor((whole % 3600) / 60);
    const remainder = whole % 60;
    const clock = hours > 0
      ? `${hours}:${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`
      : `${minutes}:${String(remainder).padStart(2, '0')}`;
    const fraction = seconds - whole;
    return fraction >= 0.05 ? `${clock}.${String(Math.floor(fraction * 10))}` : clock;
  }

  function makeElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function makeInfoRow(label, value) {
    const row = makeElement('p', 'mss-row');
    const name = makeElement('span', 'mss-label', label);
    const content = makeElement('span', 'mss-value', value);
    row.append(name, content);
    return { row, value: content };
  }

  function installStyles() {
    const style = document.createElement('style');
    style.textContent = `
      #${ROOT_ID} {
        position: fixed; right: 16px; bottom: 16px; z-index: 2147483000;
        width: 310px; max-width: calc(100vw - 24px); box-sizing: border-box;
        color: #f7f5ff; background: #171522; border: 1px solid #51476c;
        border-radius: 12px; box-shadow: 0 10px 34px rgba(0,0,0,.38);
        font: 13px/1.4 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      }
      #${ROOT_ID} * { box-sizing: border-box; }
      #${ROOT_ID} .mss-head {
        display: flex; align-items: center; gap: 6px; padding: 9px 10px;
        border-bottom: 1px solid #393348; cursor: move; touch-action: none;
      }
      #${ROOT_ID} .mss-brand { flex: 1; font-weight: 700; letter-spacing: .02em; }
      #${ROOT_ID} button {
        border: 1px solid #625777; border-radius: 7px; color: inherit;
        background: #292438; padding: 3px 8px; font: inherit; cursor: pointer;
      }
      #${ROOT_ID} button:hover { background: #39314e; }
      #${ROOT_ID} button:focus-visible { outline: 2px solid #c8a7ff; outline-offset: 2px; }
      #${ROOT_ID} .mss-content { padding: 10px 12px 12px; }
      #${ROOT_ID} .mss-row { display: flex; gap: 8px; margin: 0 0 5px; }
      #${ROOT_ID} .mss-label { flex: 0 0 104px; color: #bdb5cc; }
      #${ROOT_ID} .mss-value { flex: 1; min-width: 0; overflow-wrap: anywhere; }
      #${ROOT_ID} .mss-status { margin: 8px 0; color: #d4c8ff; }
      #${ROOT_ID} .mss-actions { display: flex; gap: 7px; margin: 9px 0; }
      #${ROOT_ID} .mss-actions button { flex: 1; min-height: 32px; }
      #${ROOT_ID} .mss-controls { display: flex; align-items: center; gap: 7px; margin-top: 8px; }
      #${ROOT_ID} .mss-drift { flex: 1; text-align: center; font-variant-numeric: tabular-nums; }
      #${ROOT_ID} .mss-privacy { margin: 9px 0 0; color: #aaa3b8; font-size: 11px; }
      #${ROOT_ID}[data-minimized="true"] .mss-content { display: none; }
      @media (max-width: 420px) { #${ROOT_ID} { right: 8px; bottom: 8px; width: 294px; } }
    `;
    document.head.append(style);
    return style;
  }

  function buildOverlay() {
    if (document.getElementById(ROOT_ID)) return null;

    const root = makeElement('section');
    root.id = ROOT_ID;
    root.setAttribute('aria-label', 'Midnight SceneSync Companion');
    root.dataset.minimized = 'false';

    const header = makeElement('div', 'mss-head');
    const brand = makeElement('span', 'mss-brand', 'Midnight SceneSync');
    const minimize = makeElement('button', '', 'Minimize');
    minimize.type = 'button';
    minimize.setAttribute('aria-expanded', 'true');
    minimize.setAttribute('aria-label', 'Minimize SceneSync panel');
    const close = makeElement('button', '', 'Close');
    close.type = 'button';
    close.setAttribute('aria-label', 'Close SceneSync panel');
    header.append(brand, minimize, close);

    const content = makeElement('div', 'mss-content');
    const movie = makeInfoRow('Movie', 'Not selected');
    const scene = makeInfoRow('Scene', 'Not selected');
    const target = makeInfoRow('Target scene', 'Not selected');
    const start = makeInfoRow('Playback starts', 'Not calculated');
    const position = makeInfoRow('Player position', 'Unavailable');
    const seek = makeInfoRow('Test seek position', 'Not tested');
    const countdown = makeInfoRow('Start countdown', 'Press Calculate');
    content.append(movie.row, scene.row, target.row, start.row, position.row, seek.row, countdown.row);

    const status = makeElement('p', 'mss-status', 'Local status: waiting for Midnight config.');
    const actions = makeElement('div', 'mss-actions');
    const test = makeElement('button', '', 'Test · −5 sec');
    test.type = 'button';
    test.setAttribute('aria-label', 'Calculate a manual seek point five seconds before the scene timestamp');
    const calculate = makeElement('button', '', 'Calculate');
    calculate.type = 'button';
    calculate.setAttribute('aria-label', 'Calculate the movie playback start countdown');
    actions.append(test, calculate);
    const controls = makeElement('div', 'mss-controls');
    const minus = makeElement('button', '', '−0.5s');
    minus.type = 'button';
    minus.setAttribute('aria-label', 'Decrease manual drift estimate by half a second');
    const drift = makeElement('span', 'mss-drift', 'Drift estimate: 0.0s');
    const plus = makeElement('button', '', '+0.5s');
    plus.type = 'button';
    plus.setAttribute('aria-label', 'Increase manual drift estimate by half a second');
    controls.append(minus, drift, plus);

    const privacy = makeElement(
      'p',
      'mss-privacy',
      'Privacy: messages stay between this tab and its opener; no backend. Manual only—this panel never seeks or controls playback.',
    );
    content.append(status, actions, controls, privacy);
    root.append(header, content);
    (document.body || document.documentElement).append(root);

    const style = installStyles();
    const ui = { root, style, movie: movie.value, scene: scene.value, target: target.value, start: start.value, position: position.value, seek: seek.value, countdown: countdown.value, status, drift };

    minimize.addEventListener('click', () => {
      const minimized = root.dataset.minimized !== 'true';
      root.dataset.minimized = String(minimized);
      minimize.textContent = minimized ? 'Expand' : 'Minimize';
      minimize.setAttribute('aria-expanded', String(!minimized));
      minimize.setAttribute('aria-label', minimized ? 'Expand SceneSync panel' : 'Minimize SceneSync panel');
    });
    close.addEventListener('click', teardown);
    test.addEventListener('click', showTestSeekPoint);
    calculate.addEventListener('click', calculatePlaybackStart);
    minus.addEventListener('click', () => changeDrift(-DRIFT_STEP_SECONDS));
    plus.addEventListener('click', () => changeDrift(DRIFT_STEP_SECONDS));
    enableDragging(root, header);
    return ui;
  }

  function enableDragging(root, header) {
    let drag = null;
    header.addEventListener('pointerdown', (event) => {
      if (event.target.closest('button') || event.button !== 0) return;
      const rect = root.getBoundingClientRect();
      drag = { pointerId: event.pointerId, x: event.clientX - rect.left, y: event.clientY - rect.top };
      header.setPointerCapture(event.pointerId);
      root.style.left = `${rect.left}px`;
      root.style.top = `${rect.top}px`;
      root.style.right = 'auto';
      root.style.bottom = 'auto';
      event.preventDefault();
    });
    header.addEventListener('pointermove', (event) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      const maxLeft = Math.max(0, window.innerWidth - root.offsetWidth);
      const maxTop = Math.max(0, window.innerHeight - root.offsetHeight);
      const left = Math.min(maxLeft, Math.max(0, event.clientX - drag.x));
      const top = Math.min(maxTop, Math.max(0, event.clientY - drag.y));
      root.style.left = `${left}px`;
      root.style.top = `${top}px`;
    });
    const stopDragging = (event) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      drag = null;
    };
    header.addEventListener('pointerup', stopDragging);
    header.addEventListener('pointercancel', stopDragging);
    state.resizeHandler = () => {
      if (!root.isConnected || !root.style.left) return;
      const maxLeft = Math.max(0, window.innerWidth - root.offsetWidth);
      const maxTop = Math.max(0, window.innerHeight - root.offsetHeight);
      root.style.left = `${Math.min(maxLeft, Math.max(0, parseFloat(root.style.left) || 0))}px`;
      root.style.top = `${Math.min(maxTop, Math.max(0, parseFloat(root.style.top) || 0))}px`;
    };
    window.addEventListener('resize', state.resizeHandler);
  }

  function changeDrift(delta) {
    state.driftEstimate = Math.max(-MAX_DRIFT_SECONDS, Math.min(MAX_DRIFT_SECONDS, state.driftEstimate + delta));
    if (ui) ui.drift.textContent = `Drift estimate: ${state.driftEstimate.toFixed(1)}s`;
    pollVideo();
  }

  let ui = null;

  function updateStartCountdown() {
    if (!ui || !state.config || !state.calculationRequested) return;
    const secondsRemaining = Math.ceil((state.config.startEpochMs - Date.now()) / 1000);
    ui.countdown.textContent = secondsRemaining > 0
      ? `${formatTime(secondsRemaining)} remaining`
      : 'Start now · press Play manually';
  }

  function showTestSeekPoint() {
    if (!state.config) {
      ui.status.textContent = 'Export a SceneSync session first; no playback controls are used.';
      return;
    }
    const seekSeconds = Math.max(0, state.config.sceneTimestampSeconds - 5);
    ui.seek.textContent = formatTime(seekSeconds);
    ui.status.textContent = `Test point ready. Seek manually to ${formatTime(seekSeconds)}; playback is never moved by this panel.`;
  }

  function calculatePlaybackStart() {
    if (!state.config) {
      ui.status.textContent = 'Export a calculated SceneSync session first.';
      return;
    }
    state.calculationRequested = true;
    ui.start.textContent = state.config.playbackStart;
    updateStartCountdown();
    ui.status.textContent = 'Start time calculated. Press Play yourself when the countdown reaches zero.';
  }

  function applyConfig(config, origin) {
    const sameSession = state.config
      && state.config.id === config.id
      && state.config.movie === config.movie
      && state.config.scene === config.scene
      && state.config.target === config.target
      && state.config.playbackStart === config.playbackStart
      && state.config.startEpochMs === config.startEpochMs
      && state.config.sceneTimestampSeconds === config.sceneTimestampSeconds;
    state.config = config;
    state.trustedOrigin = origin;
    if (sameSession) {
      pollVideo();
      return;
    }
    state.calculationRequested = false;
    ui.movie.textContent = config.movie;
    ui.scene.textContent = config.scene;
    ui.target.textContent = config.target;
    ui.start.textContent = 'Press Calculate';
    ui.seek.textContent = 'Press Test';
    ui.countdown.textContent = 'Press Calculate';
    ui.status.textContent = 'Local status: config received; manual sync only.';
    pollVideo();
  }

  function onMessage(event) {
    if (state.destroyed || !window.opener || event.source !== window.opener || !isAllowedOrigin(event.origin)) return;
    const data = event.data;
    if (data && typeof data === 'object' && !Array.isArray(data) && data.type === PING_TYPE) {
      const nonce = safeId(data.nonce);
      if (!nonce) return;
      try {
        window.opener.postMessage({ type: READY_TYPE, nonce, version: SCRIPT_VERSION }, event.origin);
      } catch {
        // A navigation may close the opener relationship while replying.
      }
      return;
    }
    const config = validateConfig(data);
    if (!config) return;
    applyConfig(config, event.origin);
  }

  function accessibleVideoState() {
    try {
      const video = document.querySelector('video');
      if (!video || video.tagName !== 'VIDEO') return null;
      const currentTime = boundedSeconds(video.currentTime);
      const duration = boundedSeconds(video.duration);
      if (currentTime === null || typeof video.paused !== 'boolean') return null;
      state.video = video;
      return { currentTime, duration, paused: video.paused };
    } catch {
      state.video = null;
      return null;
    }
  }

  function sendStatus(videoState) {
    if (!state.config || !state.trustedOrigin || !window.opener || !videoState) return;
    const driftEstimate = Number(state.driftEstimate.toFixed(1));
    if (!Number.isFinite(driftEstimate) || Math.abs(driftEstimate) > MAX_DRIFT_SECONDS) return;

    const payload = {
      id: state.config.id || state.instanceId,
      type: STATUS_TYPE,
      currentTime: videoState.currentTime,
      paused: videoState.paused,
      driftEstimate,
    };
    if (videoState.duration !== null) payload.duration = videoState.duration;
    if (
      !safeId(payload.id)
      || !Number.isFinite(payload.currentTime) || payload.currentTime < 0 || payload.currentTime > MAX_SECONDS
      || (payload.duration !== undefined && (!Number.isFinite(payload.duration) || payload.duration < 0 || payload.duration > MAX_SECONDS))
    ) return;

    try {
      window.opener.postMessage(payload, state.trustedOrigin);
    } catch {
      // Cross-window access can disappear during navigation; stay local.
    }
  }

  function pollVideo() {
    if (state.destroyed || !ui) return;
    if (!ui.root.isConnected && document.body) document.body.append(ui.root);
    const videoState = document.hidden ? null : accessibleVideoState();
    ui.position.textContent = videoState ? formatTime(videoState.currentTime) : 'Unavailable';

    if (state.config) {
      updateStartCountdown();
      ui.status.textContent = state.calculationRequested
        ? `Start calculated; ${videoState ? (videoState.paused ? 'player paused' : 'player playing') : 'player position unavailable'}. Playback remains manual.`
        : videoState
          ? `Local status: ${videoState.paused ? 'paused' : 'playing'}; manual sync only.`
          : 'Local status: config received; no readable video position.';
    } else {
      ui.status.textContent = videoState
        ? `Local status: video position available; waiting for Midnight config.`
        : 'Local status: waiting for Midnight config; video position unavailable.';
    }
    sendStatus(videoState);
  }

  function scheduleMutationPoll() {
    if (state.mutationTimer !== null) clearTimeout(state.mutationTimer);
    state.mutationTimer = setTimeout(() => {
      state.mutationTimer = null;
      pollVideo();
    }, 200);
  }

  function teardown() {
    if (state.destroyed) return;
    state.destroyed = true;
    if (state.timer !== null) clearInterval(state.timer);
    if (state.mutationTimer !== null) clearTimeout(state.mutationTimer);
    if (state.observer) state.observer.disconnect();
    window.removeEventListener('message', onMessage);
    window.removeEventListener('pagehide', onNavigation);
    window.removeEventListener('beforeunload', onNavigation);
    window.removeEventListener('popstate', onRouteChange);
    window.removeEventListener('hashchange', onRouteChange);
    if (state.resizeHandler) window.removeEventListener('resize', state.resizeHandler);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    if (ui) {
      ui.root.remove();
      ui.style.remove();
    }
  }

  function onNavigation() {
    teardown();
  }

  function onRouteChange() {
    state.video = null;
    pollVideo();
  }

  function onVisibilityChange() {
    if (!document.hidden) pollVideo();
  }

  if (!isSupportedPage() || !document.body) return;

  ui = buildOverlay();
  if (!ui) return;
  window.addEventListener('message', onMessage);
  window.addEventListener('pagehide', onNavigation);
  window.addEventListener('beforeunload', onNavigation);
  window.addEventListener('popstate', onRouteChange);
  window.addEventListener('hashchange', onRouteChange);
  document.addEventListener('visibilitychange', onVisibilityChange);

  state.observer = new MutationObserver((records) => {
    if (state.destroyed || !records.some((record) => !ui.root.contains(record.target))) return;
    scheduleMutationPoll();
  });
  state.observer.observe(document.documentElement, { childList: true, subtree: true });
  state.timer = setInterval(pollVideo, 1000);
  pollVideo();
})();

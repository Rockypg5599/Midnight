import presetData from './presets.json';
import {
  calculateStartTime,
  calculateTestTimestamp,
  createSchedule,
  formatTimestamp,
  parseTimestamp,
  zonedDateTimeToEpoch,
} from './timing.js';

const STORAGE = {
  scenes: 'midnight.scenesync.scenes.v1',
  favorites: 'midnight.scenesync.favorites.v1',
  recent: 'midnight.scenesync.recent.v1',
};
const CATEGORIES = {
  'epic-moments': 'Epic moments',
  'time-space': 'Time & space',
  'cinema-classics': 'Cinema classics',
  custom: 'Custom',
  Marvel: 'Marvel',
  'Star Wars': 'Star Wars',
  'The Lord of the Rings': 'The Lord of the Rings',
  Adventure: 'Adventure',
  Animation: 'Animation',
  Comedy: 'Comedy',
  Drama: 'Drama',
  Fantasy: 'Fantasy',
  Musical: 'Musical',
  Romance: 'Romance',
  'Science fiction': 'Science fiction',
};
const STREAMING_PROVIDERS = {
  disneyplus: { name: 'Disney+', url: 'https://www.disneyplus.com/', origin: 'https://www.disneyplus.com' },
  netflix: { name: 'Netflix', url: 'https://www.netflix.com/', origin: 'https://www.netflix.com' },
  primevideo: { name: 'Prime Video', url: 'https://www.primevideo.com/', origin: 'https://www.primevideo.com' },
  max: { name: 'Max', url: 'https://www.max.com/', origin: 'https://www.max.com' },
  hulu: { name: 'Hulu', url: 'https://www.hulu.com/', origin: 'https://www.hulu.com' },
  amazonvideo: { name: 'Amazon Video', url: 'https://www.amazon.com/gp/video/', origin: 'https://www.amazon.com' },
};
const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
const MAX_SCENES = 200;
const MAX_MANUAL_ADJUSTMENT_MS = 120_000;

const safeRead = (key, fallback) => {
  try {
    const value = localStorage.getItem(key);
    return value === null ? fallback : JSON.parse(value);
  } catch {
    return fallback;
  }
};
const safeWrite = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
};
const text = (value, maximum = 160) => (
  typeof value === 'string' ? value.trim().slice(0, maximum) : ''
);
const safeId = (value) => typeof value === 'string' && /^[a-zA-Z0-9._:-]{1,80}$/.test(value);
const makeId = () => globalThis.crypto?.randomUUID?.() ?? `scene-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

function normalizeCustomScene(raw, { preserveId = true } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const scene = text(raw.scene ?? raw.sceneName ?? raw.title, 100);
  const movie = text(raw.movie ?? raw.filmName, 120);
  if (!scene || !movie) return null;
  const rawTimestamp = text(raw.timestamp, 32);
  let timestamp = null;
  if (rawTimestamp) {
    try {
      timestamp = formatTimestamp(parseTimestamp(rawTimestamp), { includeMilliseconds: rawTimestamp.includes('.') });
    } catch {
      return null;
    }
  }
  const year = raw.year === '' || raw.year === null || raw.year === undefined ? null : Number(raw.year);
  if (year !== null && (!Number.isInteger(year) || year < 1888 || year > 2200)) return null;
  const category = Object.hasOwn(CATEGORIES, raw.category) ? raw.category : 'custom';
  return {
    id: preserveId && safeId(raw.id) ? raw.id : makeId(),
    movie,
    year,
    scene,
    category,
    description: text(raw.description, 1000),
    timestampSource: text(raw.timestampSource, 240) || 'User supplied; not independently verified.',
    genre: text(raw.genre, 60) || 'Custom',
    spoiler: raw.spoiler === true,
    editions: [{
      id: `${preserveId && safeId(raw.id) ? raw.id : 'custom'}-edition`,
      name: text(raw.edition, 80) || 'Standard / unknown',
      timestamp,
      timestampSource: text(raw.timestampSource, 240) || (timestamp ? 'User supplied; not independently verified.' : 'No source supplied; verify against the selected release.'),
      verificationStatus: timestamp ? 'Community submitted' : 'Needs verification',
      timestampStatus: 'unverified',
    }],
    source: 'custom',
    updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : Date.now(),
  };
}

function normalizePreset(raw) {
  if (!raw || !safeId(raw.id) || !Array.isArray(raw.editions)) return null;
  const editions = raw.editions
    .filter((edition) => edition && safeId(edition.id))
    .map((edition) => {
      let timestamp = null;
      if (typeof edition.timestamp === 'string') {
        try { timestamp = formatTimestamp(parseTimestamp(edition.timestamp), { includeMilliseconds: edition.timestamp.includes('.') }); }
        catch { timestamp = null; }
      }
      return {
        id: edition.id,
        name: text(edition.name, 80) || 'Unknown edition',
        timestamp,
        timestampStatus: edition.timestampStatus === 'verified' && timestamp ? 'verified' : 'unverified',
        timestampSource: text(edition.timestampSource ?? raw.timestampSource, 240) || (timestamp ? 'User supplied; not independently verified.' : 'No source supplied; verify against the selected release.'),
        verificationStatus: edition.timestampStatus === 'verified' && timestamp ? 'Verified' : (timestamp ? 'Community submitted' : 'Needs verification'),
      };
    });
  if (!editions.length) return null;
  return {
    id: raw.id,
    movie: text(raw.movie, 120),
    year: Number.isInteger(raw.year) ? raw.year : null,
    scene: text(raw.scene, 100),
    category: Object.hasOwn(CATEGORIES, raw.category) ? raw.category : 'custom',
    description: text(raw.description, 1000),
    genre: text(raw.genre, 60) || 'Custom',
    featured: raw.featured === true,
    badge: text(raw.badge, 40),
    spoiler: raw.spoiler === true,
    editions,
    timestampSource: text(raw.timestampSource, 240) || editions[0].timestampSource,
    verificationStatus: text(raw.verificationStatus, 40) || editions[0].verificationStatus,
    source: 'preset',
  };
}

export function initSceneSync({ showToast = () => {} } = {}) {
  const root = document.querySelector('[data-scenesync-view]');
  const home = document.querySelector('[data-scenesync-home-view]');
  if (!root || !home) return () => {};

  const $ = (selector) => root.querySelector(selector);
  const byId = (id) => document.getElementById(id);
  const nodes = {
    tabs: [...root.querySelectorAll('[data-scenesync-tab]')],
    panels: [...root.querySelectorAll('[role="tabpanel"]')],
    library: $('#scenesync-library-grid'),
    personal: $('#scenesync-my-scenes-grid'),
    template: byId('scenesync-scene-card-template'),
    search: $('#scenesync-search'),
    category: $('#scenesync-category'),
    filterButtons: [...root.querySelectorAll('[data-scenesync-filter]')],
    libraryCount: $('#scenesync-library-count'),
    form: $('#scenesync-timing-form'),
    timestamp: $('#scenesync-timestamp-input'),
    timestampConfirm: $('#scenesync-confirm-timestamp'),
    edition: $('#scenesync-edition'),
    playbackOffset: $('#scenesync-playback-offset'),
    targetDate: $('#scenesync-target-date'),
    targetTime: $('#scenesync-target-time'),
    timezone: $('#scenesync-timezone'),
    remaining: $('#scenesync-remaining'),
    sceneCountdown: $('#scenesync-scene-countdown'),
    startTime: $('#scenesync-start-time'),
    status: $('#scenesync-status-message'),
    state: $('#scenesync-state'),
    selectedTitle: $('#scenesync-selected-title'),
    selectedScene: $('#scenesync-selected-scene'),
    selectedStatus: root.querySelector('.scenesync-selected__status'),
    manualOffset: $('#scenesync-manual-offset'),
    playbackPosition: $('#scenesync-playback-position'),
    companionStatus: $('#scenesync-companion-status'),
    provider: $('#scenesync-provider'),
    companionExport: $('#scenesync-export-companion'),
    drift: $('#scenesync-drift'),
    currentEpoch: $('#scenesync-current-epoch'),
    targetEpoch: $('#scenesync-target-epoch'),
    startEpoch: $('#scenesync-start-epoch'),
    dialog: byId('scenesync-dialog'),
    customForm: byId('scenesync-form'),
    testDialog: byId('scenesync-test-dialog'),
    toast: byId('scenesync-toast'),
    notifications: $('#scenesync-notifications'),
    reminderInputs: [...root.querySelectorAll('[data-reminder-seconds]')],
    sceneReminder: $('#scenesync-scene-reminder'),
  };
  if (!nodes.library || !nodes.personal || !nodes.template || !nodes.form) return () => {};

  const state = {
    presets: (Array.isArray(presetData.presets) ? presetData.presets : []).map(normalizePreset).filter(Boolean),
    custom: [],
    favorites: new Set(),
    recent: [],
    selectedId: null,
    activeFilter: 'all',
    calculated: null,
    schedule: null,
    scheduleSerial: 0,
    manualAdjustmentMs: 0,
    targetReachedNotified: false,
    companionWindow: null,
    companionOrigin: null,
    companionId: null,
    companionRetryTimer: 0,
    companionRetryCount: 0,
    toastTimer: 0,
    destroyed: false,
  };
  const events = new AbortController();
  const eventOptions = { signal: events.signal };

  const stored = safeRead(STORAGE.scenes, []);
  if (Array.isArray(stored)) state.custom = stored.slice(0, MAX_SCENES).map((entry) => normalizeCustomScene(entry)).filter(Boolean);
  const storedFavorites = safeRead(STORAGE.favorites, []);
  if (Array.isArray(storedFavorites)) state.favorites = new Set(storedFavorites.filter(safeId));
  const storedRecent = safeRead(STORAGE.recent, []);
  if (Array.isArray(storedRecent)) state.recent = storedRecent.filter(safeId).slice(0, MAX_SCENES);

  function allScenes() { return [...state.presets, ...state.custom]; }
  function getScene(id) { return allScenes().find((scene) => scene.id === id) ?? null; }
  function getSelected() { return getScene(state.selectedId); }
  function getEdition(scene, editionId = nodes.edition.value) {
    return scene?.editions.find((edition) => edition.id === editionId) ?? scene?.editions[0] ?? null;
  }
  function persistCustom() {
    if (!safeWrite(STORAGE.scenes, state.custom.map((scene) => ({
      id: scene.id, movie: scene.movie, year: scene.year, scene: scene.scene, category: scene.category, genre: scene.genre,
      description: scene.description, spoiler: scene.spoiler, edition: scene.editions[0]?.name,
      timestamp: scene.editions[0]?.timestamp, timestampSource: scene.editions[0]?.timestampSource,
      timestampStatus: scene.editions[0]?.timestampStatus, verificationStatus: scene.editions[0]?.verificationStatus,
      updatedAt: scene.updatedAt,
    })))) showToast('Browser storage is unavailable; this collection may not persist.');
  }
  function persistFavorites() { safeWrite(STORAGE.favorites, [...state.favorites]); }
  function persistRecent() { safeWrite(STORAGE.recent, state.recent); }
  function setStatus(message, phase = 'STANDBY') {
    nodes.status.textContent = message;
    nodes.state.textContent = phase;
  }
  function notifyToast(message) {
    if (root.hidden) {
      showToast(message);
      return;
    }
    if (nodes.toast) {
      nodes.toast.textContent = message;
      nodes.toast.classList.add('visible');
      window.clearTimeout(state.toastTimer);
      state.toastTimer = window.setTimeout(() => nodes.toast.classList.remove('visible'), 3200);
    } else showToast(message);
  }
  function setView(sceneSyncVisible) {
    root.hidden = !sceneSyncVisible;
    home.hidden = sceneSyncVisible;
    window.dispatchEvent(new CustomEvent('midnight:scene-active', { detail: { active: !sceneSyncVisible } }));
    if (sceneSyncVisible) root.focus({ preventScroll: true });
  }
  function syncViewFromHash() { setView(window.location.hash === '#scenesync-view'); }

  function setTab(tabName, focus = false) {
    for (const tab of nodes.tabs) {
      const selected = tab.dataset.scenesyncTab === tabName;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      if (focus && selected) tab.focus();
    }
    for (const panel of nodes.panels) panel.hidden = panel.id !== `scenesync-${tabName}-panel`;
  }

  function categoryName(category) { return CATEGORIES[category] ?? 'Custom'; }
  function linkedMovieHref(movie) { return `https://www.google.com/search?q=${encodeURIComponent(`watch ${movie} online streaming`)}`; }
  function timestampLabel(scene) {
    const edition = scene.editions[0];
    if (!edition?.timestamp) return 'Needs verification · no elapsed timestamp';
    const status = edition.timestampStatus === 'verified' ? 'Verified' : 'Community submitted · unverified';
    return `${edition.timestamp} elapsed · ${status}`;
  }
  function testMovie(id) {
    const scene = getScene(id);
    if (!scene) return notifyToast('Select a movie before starting its test preview.');
    const edition = scene.id === state.selectedId ? getEdition(scene) : scene.editions[0];
    if (!nodes.testDialog?.showModal) return notifyToast('This browser cannot open the Test Movie instructions.');
    const status = byId('scenesync-test-status');
    const seek = byId('scenesync-test-seek');
    const sceneTime = byId('scenesync-test-scene');
    const link = byId('scenesync-test-link');
    const source = byId('scenesync-test-source');
    status.className = 'scenesync-test-status is-loading';
    status.textContent = 'Preparing manual playback preview…';
    seek.textContent = '—';
    sceneTime.textContent = '—';
    source.textContent = '';
    link.href = linkedMovieHref(scene.movie);
    link.textContent = 'Search streaming options ↗';
    let playerWindow = null;
    try {
      playerWindow = window.open(link.href, '_blank');
      if (playerWindow) playerWindow.opener = null;
    } catch { playerWindow = null; }
    nodes.testDialog.showModal();
    window.setTimeout(() => {
      try {
        const selectedEdition = edition;
        const rawTimestamp = selectedEdition?.timestamp;
        if (!rawTimestamp) throw new Error('This edition has no saved scene timestamp yet. Verify and save one before testing.');
        const sceneTimestampMs = parseTimestamp(rawTimestamp);
        const previewMs = calculateTestTimestamp(sceneTimestampMs);
        const prettyPreview = formatTimestamp(previewMs);
        const prettyScene = formatTimestamp(sceneTimestampMs);
        status.className = playerWindow ? 'scenesync-test-status is-ready' : 'scenesync-test-status is-error';
        status.textContent = playerWindow
          ? 'Test ready — your scene starts in 5 seconds.'
          : 'The movie tab was blocked. Open the playback link below; your scene starts in 5 seconds once you seek and press Play.';
        seek.textContent = prettyPreview;
        sceneTime.textContent = prettyScene;
        source.textContent = `Saved edition: ${selectedEdition?.name ?? 'Standard / unknown'} · ${selectedEdition?.timestampSource ?? 'Timestamp source unknown'} · ${selectedEdition?.verificationStatus ?? 'Needs verification'}. Seek to ${prettyPreview}, pause, and press Play yourself.`;
      } catch (error) {
        status.className = 'scenesync-test-status is-error';
        status.textContent = error.message || 'Could not prepare the test preview.';
        seek.textContent = 'Timestamp required';
        sceneTime.textContent = 'Needs verification';
        link.textContent = 'Search streaming options ↗';
        source.textContent = 'Seeking and pausing are not automated. Never use an unverified timestamp for scheduling.';
      }
    }, 0);
  }
  function displayScenes(filter) {
    const term = nodes.search.value.trim().toLocaleLowerCase();
    const category = nodes.category.value;
    let scenes = allScenes().filter((scene) => {
      const textMatch = !term || `${scene.movie} ${scene.scene} ${scene.description} ${scene.genre} ${scene.editions.map((item) => `${item.timestamp ?? ''} ${item.timestampSource ?? ''} ${item.verificationStatus ?? ''}`).join(' ')}`.toLocaleLowerCase().includes(term);
      const categoryMatch = category === 'all' || scene.genre === category || scene.category === category || (category === 'Custom' && scene.source === 'custom');
      const filterMatch = filter === 'favorites' ? state.favorites.has(scene.id)
        : filter === 'recent' ? state.recent.includes(scene.id) : true;
      return textMatch && categoryMatch && filterMatch;
    });
      if (filter === 'recent') scenes = [...scenes].sort((a, b) => state.recent.indexOf(a.id) - state.recent.indexOf(b.id));
    else scenes = [...scenes].sort((a, b) => Number(b.featured) - Number(a.featured));
    return scenes;
  }
  function addCardAction(container, label, className, handler) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    button.textContent = label;
    button.addEventListener('click', handler, eventOptions);
    container.append(button);
    return button;
  }
  function createCard(scene) {
    const card = nodes.template.content.firstElementChild.cloneNode(true);
    const select = card.querySelector('.scenesync-scene-card__select');
    const favorite = card.querySelector('.scenesync-scene-card__favorite');
    card.dataset.sceneId = scene.id;
    select.dataset.sceneId = scene.id;
    select.setAttribute('aria-label', `Select ${scene.scene} from ${scene.movie}${scene.spoiler ? ', spoiler' : ''}`);
    select.setAttribute('aria-pressed', String(scene.id === state.selectedId));
    card.querySelector('.scenesync-scene-card__title').textContent = scene.scene;
    card.querySelector('.scenesync-scene-card__film').textContent = `${scene.movie}${scene.year ? ` · ${scene.year}` : ''}`;
    card.querySelector('.scenesync-scene-card__category').textContent = `${scene.featured ? 'Featured · ' : ''}${scene.genre || categoryName(scene.category)}${scene.spoiler ? ' · Spoiler' : ''}${scene.badge ? ` · ${scene.badge}` : ''}`;
    const artTitle = card.querySelector('.scenesync-scene-card__poster-title');
    if (artTitle) artTitle.textContent = scene.movie;
    const artYear = card.querySelector('.scenesync-scene-card__poster-year');
    if (artYear) artYear.textContent = scene.year ? String(scene.year) : '';
    const description = card.querySelector('.scenesync-scene-card__description');
    if (description) description.textContent = scene.description;
    card.querySelector('.scenesync-scene-card__timestamp').textContent = timestampLabel(scene);
    favorite.dataset.sceneId = scene.id;
    favorite.setAttribute('aria-pressed', String(state.favorites.has(scene.id)));
    favorite.setAttribute('aria-label', `${state.favorites.has(scene.id) ? 'Remove' : 'Add'} ${scene.scene} ${state.favorites.has(scene.id) ? 'from' : 'to'} favourites`);
    favorite.textContent = state.favorites.has(scene.id) ? '★' : '☆';
    select.addEventListener('click', () => selectScene(scene.id), eventOptions);
    favorite.addEventListener('click', () => toggleFavorite(scene.id), eventOptions);
    const actions = card.querySelector('.scenesync-scene-card__actions');
    const test = addCardAction(actions, '▶ Test Movie', 'scenesync-card-action scenesync-card-action--test', () => testMovie(scene.id));
    test.setAttribute('aria-label', `Test ${scene.movie} at ${scene.scene}`);
    const schedule = addCardAction(actions, 'Schedule Scene', 'scenesync-card-action scenesync-card-action--schedule', () => selectScene(scene.id));
    schedule.setAttribute('aria-label', `Schedule ${scene.scene} from ${scene.movie}`);
    const open = addCardAction(actions, 'Open movie ↗', 'scenesync-card-action scenesync-card-action--open', () => {
      const popup = window.open(linkedMovieHref(scene.movie), '_blank');
      if (popup) popup.opener = null;
      else notifyToast('The search tab was blocked. Allow pop-ups or open it from the Test Movie panel.');
    });
    open.setAttribute('aria-label', `Open ${scene.movie} externally`);
    if (scene.source === 'preset') {
      const save = addCardAction(actions, 'Save as custom', 'scenesync-card-action scenesync-card-action--save', () => saveAsCustom(scene));
      save.setAttribute('aria-label', `Save ${scene.scene} from ${scene.movie} as a custom scene`);
    }
    if (scene.source === 'custom') {
      const edit = addCardAction(actions, 'Edit', 'scenesync-card-action', () => openEditor(scene));
      edit.setAttribute('aria-label', `Edit ${scene.scene} from ${scene.movie}`);
      const remove = addCardAction(actions, 'Delete', 'scenesync-card-action scenesync-card-action--delete', () => deleteScene(scene.id));
      remove.setAttribute('aria-label', `Delete ${scene.scene} from ${scene.movie}`);
    }
    return card;
  }
  function renderCards() {
    const scenes = displayScenes(state.activeFilter);
    nodes.library.replaceChildren();
    nodes.personal.replaceChildren();
    for (const scene of scenes) {
      nodes.library.append(createCard(scene));
      if (scene.source === 'custom') nodes.personal.append(createCard(scene));
    }
    nodes.libraryCount.textContent = `${scenes.length} ${scenes.length === 1 ? 'MOMENT' : 'MOMENTS'} · ${state.presets.length} CURATED`;
    const selected = getSelected();
    root.querySelector('[data-scenesync-edit-selected]')?.toggleAttribute('disabled', !selected || selected.source !== 'custom');
    const emptyTitle = root.querySelector('[data-scenesync-library-empty] h3');
    if (emptyTitle) emptyTitle.textContent = scenes.length ? 'Your next favourite moment awaits.' : 'No scenes match this search.';
    const emptyCopy = root.querySelector('[data-scenesync-library-empty] p');
    if (emptyCopy) emptyCopy.textContent = scenes.length ? 'Scenes will appear here as the library is connected.' : 'Try another title, scene, timestamp, or genre.';
  }

  function populateEditionSelect(scene, preferredId) {
    const editions = scene?.editions ?? [];
    nodes.edition.replaceChildren();
    for (const edition of editions) {
      const option = document.createElement('option');
      option.value = edition.id;
      option.textContent = edition.name;
      nodes.edition.append(option);
    }
    if (!editions.length) {
      const option = document.createElement('option');
      option.value = 'unknown';
      option.textContent = 'Standard / unknown';
      nodes.edition.append(option);
    }
    const preferred = editions.find((edition) => edition.id === preferredId);
    nodes.edition.value = preferred?.id ?? editions[0]?.id ?? 'unknown';
  }

  function updateSelectedSummary() {
    const scene = getSelected();
    if (!scene) {
      nodes.selectedTitle.textContent = 'No scene selected';
      nodes.selectedScene.textContent = 'Choose a scene from the library or your collection.';
      nodes.selectedStatus.textContent = 'UNVERIFIED';
      nodes.selectedStatus.setAttribute('aria-label', 'Timestamp unverified');
      nodes.timestamp.value = '';
      nodes.timestampConfirm.checked = false;
      populateEditionSelect(null);
      return;
    }
    const edition = getEdition(scene);
    nodes.selectedTitle.textContent = scene.movie;
    nodes.selectedScene.textContent = `${scene.scene}${edition ? ` · ${edition.name}` : ''}`;
    const confirmed = nodes.timestampConfirm.checked && Boolean(nodes.timestamp.value.trim());
    const isCommunitySubmitted = edition?.verificationStatus === 'Community submitted';
    const isVerified = edition?.timestampStatus === 'verified';
    nodes.selectedStatus.textContent = confirmed
      ? (isCommunitySubmitted ? 'USER CONFIRMED · COMMUNITY' : 'USER CONFIRMED')
      : isVerified ? 'VERIFIED' : edition?.timestamp ? 'COMMUNITY · UNVERIFIED' : 'NEEDS VERIFICATION';
    nodes.selectedStatus.setAttribute('aria-label', confirmed
      ? `Timestamp confirmed by user; source status ${edition?.verificationStatus ?? 'Needs verification'}`
      : isVerified ? 'Edition-specific timestamp verified' : edition?.timestamp ? 'Community-submitted timestamp, not independently verified' : 'Timestamp needs verification');
  }

  function selectScene(id) {
    const scene = getScene(id);
    if (!scene) return;
    const priorEdition = getSelected() ? getEdition(getSelected())?.id : null;
    state.selectedId = scene.id;
    state.companionId = null;
    const edition = scene.editions.find((item) => item.id === priorEdition) ?? scene.editions[0];
    populateEditionSelect(scene, edition?.id);
    nodes.timestamp.value = edition?.timestamp ?? '';
    nodes.timestampConfirm.checked = edition?.timestampStatus === 'verified' && Boolean(edition.timestamp);
    nodes.manualOffset.textContent = '0s';
    state.manualAdjustmentMs = 0;
    state.calculated = null;
    stopSchedule();
    updateSelectedSummary();
    state.recent = [scene.id, ...state.recent.filter((recentId) => recentId !== scene.id)].slice(0, MAX_SCENES);
    persistRecent();
    renderCards();
    setTab('console');
    if (window.location.hash !== '#scenesync-view') window.location.hash = 'scenesync-view';
    setStatus('Confirm an edition-specific timestamp and set the target instant.', 'SETUP');
  }

  function toggleFavorite(id) {
    if (state.favorites.has(id)) state.favorites.delete(id);
    else state.favorites.add(id);
    persistFavorites();
    renderCards();
  }

  function openEditor(scene = null) {
    if (!nodes.dialog?.showModal) return notifyToast('This browser does not support the scene editor dialog.');
    const form = nodes.customForm;
    form.dataset.editId = scene?.id ?? '';
    form.elements.sceneName.value = scene?.scene ?? '';
    form.elements.filmName.value = scene?.movie ?? '';
    form.elements.timestamp.value = scene?.editions[0]?.timestamp ?? '';
    form.elements.edition.value = scene?.editions[0]?.name ?? '';
    form.elements.year.value = scene?.year ?? '';
    form.elements.description.value = scene?.description ?? '';
    form.elements.category.value = scene?.category ?? 'custom';
    form.elements.genre.value = scene?.genre ?? (scene ? categoryName(scene.category) : 'Custom');
    form.elements.timestampSource.value = scene?.editions[0]?.timestampSource ?? '';
    form.elements.spoiler.checked = scene?.spoiler ?? false;
    byId('scenesync-dialog-title').textContent = scene ? 'Edit your scene' : 'Create a scene';
    nodes.dialog.querySelector('[type="submit"]').textContent = scene ? 'Save changes' : 'Save scene';
    nodes.dialog.showModal();
    form.elements.sceneName.focus();
  }

  function saveAsCustom(scene) {
    openEditor(scene);
    if (!nodes.dialog?.open) return;
    nodes.customForm.dataset.editId = '';
    nodes.customForm.elements.sceneName.value = scene.scene;
    nodes.customForm.elements.filmName.value = scene.movie;
    nodes.customForm.elements.timestamp.value = scene.editions[0]?.timestamp ?? '';
    nodes.customForm.elements.edition.value = scene.editions[0]?.name ?? '';
    nodes.customForm.elements.year.value = scene.year ?? '';
    nodes.customForm.elements.description.value = scene.description;
    nodes.customForm.elements.category.value = scene.category;
    nodes.customForm.elements.genre.value = scene.genre || categoryName(scene.category);
    nodes.customForm.elements.timestampSource.value = scene.editions[0]?.timestampSource ?? '';
    byId('scenesync-dialog-title').textContent = 'Save your scene';
    nodes.dialog.querySelector('[type="submit"]').textContent = 'Save scene';
  }

  function saveCustomScene(event) {
    event.preventDefault();
    const form = nodes.customForm;
    const data = new FormData(form);
    const raw = {
      id: form.dataset.editId || makeId(),
      scene: data.get('sceneName'), movie: data.get('filmName'), timestamp: data.get('timestamp'),
      edition: data.get('edition'), year: data.get('year'), description: data.get('description'),
      category: data.get('category'), genre: data.get('genre'), timestampSource: data.get('timestampSource'),
      spoiler: data.has('spoiler'), updatedAt: Date.now(),
    };
    const candidate = normalizeCustomScene(raw);
    if (!candidate) {
      notifyToast('Check the scene details. A timestamp must use HH:MM:SS and a valid film year.');
      return;
    }
    if (candidate.editions[0].timestamp) {
      candidate.editions[0].timestampStatus = 'unverified';
      candidate.editions[0].verificationStatus = 'Community submitted';
    }
    const index = state.custom.findIndex((entry) => entry.id === form.dataset.editId);
    if (index >= 0) state.custom.splice(index, 1, candidate);
    else state.custom.unshift(candidate);
    persistCustom();
    nodes.dialog.close();
    state.selectedId = candidate.id;
    state.companionId = null;
    populateEditionSelect(candidate);
    nodes.timestamp.value = candidate.editions[0].timestamp ?? '';
    nodes.timestampConfirm.checked = false;
    state.calculated = null;
    stopSchedule();
    updateSelectedSummary();
    renderCards();
    setTab('console');
    setStatus('Scene saved locally. Confirm its timestamp before calculating.', 'SETUP');
    notifyToast(index >= 0 ? 'Scene updated in your local collection.' : 'Scene added to your local collection.');
  }

  function deleteScene(id) {
    const scene = state.custom.find((entry) => entry.id === id);
    if (!scene || !window.confirm(`Delete “${scene.scene}” from your local scenes?`)) return;
    state.custom = state.custom.filter((entry) => entry.id !== id);
    state.favorites.delete(id);
    state.recent = state.recent.filter((recentId) => recentId !== id);
    if (state.selectedId === id) {
      state.companionId = null;
      state.selectedId = null;
      state.calculated = null;
      stopSchedule();
      updateSelectedSummary();
      setStatus('Select a scene and set your target time.', 'STANDBY');
    }
    persistCustom(); persistFavorites(); persistRecent(); renderCards();
    notifyToast('Scene deleted from your local collection.');
  }

  function getSessionValues() {
    const scene = getSelected();
    if (!scene) throw new Error('Select a scene first.');
    if (!nodes.timestampConfirm.checked) throw new Error('Confirm that this timestamp matches the selected edition.');
    const timestampInput = nodes.timestamp.value.trim();
    if (!timestampInput) throw new Error('Enter a confirmed scene timestamp.');
    const sceneTimestampMs = parseTimestamp(timestampInput);
    if (!nodes.targetDate.value || !nodes.targetTime.value) throw new Error('Set a target date and time.');
    const { epochMs: targetEpochMs, ambiguous } = zonedDateTimeToEpoch(
      nodes.targetDate.value,
      nodes.targetTime.value.length === 5 ? `${nodes.targetTime.value}:00` : nodes.targetTime.value,
      nodes.timezone.value,
    );
    const playbackOffsetSeconds = Number(nodes.playbackOffset.value || 0);
    if (!Number.isFinite(playbackOffsetSeconds) || Math.abs(playbackOffsetSeconds) > 86_400) {
      throw new Error('Playback offset must be between −86,400 and 86,400 seconds.');
    }
    const playbackOffsetMs = Math.round(playbackOffsetSeconds * 1000);
    if (!Number.isSafeInteger(playbackOffsetMs)) throw new Error('Playback offset is too large.');
    const startEpochMs = calculateStartTime(targetEpochMs, sceneTimestampMs, playbackOffsetMs);
    return { scene, edition: getEdition(scene), sceneTimestampMs, targetEpochMs, startEpochMs, playbackOffsetMs, ambiguous };
  }

  function formatDateTime(epoch, timezone) {
    if (!Number.isFinite(epoch)) return 'Not scheduled';
    return new Intl.DateTimeFormat(undefined, {
      timeZone: timezone,
      year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    }).format(new Date(epoch));
  }
  function formatCountdown(milliseconds) {
    const totalSeconds = Math.ceil(Math.max(0, milliseconds) / 1000);
    const days = Math.floor(totalSeconds / 86_400);
    const hours = Math.floor((totalSeconds % 86_400) / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    return days ? `${days}d ${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}` : `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  function updateCountdown(now = Date.now()) {
    if (!state.calculated) return;
    const targetEpochMs = state.calculated.targetEpochMs + state.manualAdjustmentMs;
    const startEpochMs = state.calculated.startEpochMs + state.manualAdjustmentMs;
    nodes.remaining.textContent = formatCountdown(targetEpochMs - now);
    if (targetEpochMs <= now) {
      nodes.sceneCountdown.textContent = 'The moment is here';
    } else {
      const target = formatDateTime(targetEpochMs, nodes.timezone.value);
      nodes.sceneCountdown.textContent = `Scene cue · ${target}`;
    }
    nodes.startTime.textContent = formatDateTime(startEpochMs, nodes.timezone.value);
    nodes.currentEpoch.textContent = String(Math.floor(now));
    nodes.targetEpoch.textContent = String(Math.floor(targetEpochMs));
    nodes.startEpoch.textContent = String(Math.floor(startEpochMs));
  }

  function calculate({ announce = true } = {}) {
    try {
      state.scheduleSerial += 1;
      stopSchedule();
      state.calculated = getSessionValues();
      state.manualAdjustmentMs = 0;
      nodes.manualOffset.textContent = '0s';
      updateCountdown();
      const scene = state.calculated.scene;
      setStatus(state.calculated.ambiguous
        ? 'Target time occurs twice in this time zone; the earlier occurrence is used.'
        : `Timing calculated for ${scene.movie}. Activate the local countdown when ready.`, 'CALCULATED');
      if (announce) notifyToast(state.calculated.ambiguous ? 'DST overlap detected; using the earlier occurrence.' : 'Scene timing calculated locally.');
      renderCards();
      sendCompanionConfig();
      return true;
    } catch (error) {
      setStatus(error.message, 'CHECK INPUT');
      if (announce) notifyToast(error.message);
      return false;
    }
  }

  function notificationPermission() { return typeof Notification !== 'undefined' && Notification.permission === 'granted'; }
  function sendNotification(title, body) {
    if (!nodes.notifications.checked || !notificationPermission()) return;
    try { new Notification(title, { body, tag: `midnight-scenesync-${state.scheduleSerial}` }); }
    catch { notifyToast(body); }
  }
  function reminderMessage(type) {
    const scene = getSelected();
    if (!scene) return;
    if (type === 'READY') {
      if (nodes.reminderInputs.some((input) => input.dataset.reminderSeconds === '60' && input.checked)) sendNotification('SceneSync · one minute', `Get ready for ${scene.scene}.`);
    } else if (type.startsWith('T_MINUS_')) {
      const seconds = Number(type.match(/^T_MINUS_(\d+)_SECONDS$/)?.[1]);
      if (seconds !== 60 && nodes.reminderInputs.some((input) => Number(input.dataset.reminderSeconds) === seconds && input.checked)) sendNotification(`SceneSync · ${seconds} seconds`, `Prepare to start ${scene.movie}.`);
    } else if (type === 'START_PLAYING_NOW') {
      sendNotification('SceneSync · press play', `Start ${scene.movie} now. Playback remains manual.`);
    } else if (type === 'SCENE_TIMESTAMP_REACHED' && nodes.sceneReminder.checked) {
      sendNotification('SceneSync · scene cue', `${scene.scene} should be here now.`);
    }
  }

  function stopSchedule() {
    state.schedule?.stop();
    state.schedule = null;
    nodes.remaining.textContent = '--:--:--';
    nodes.sceneCountdown.textContent = 'Awaiting timing';
    nodes.startTime.textContent = 'Not scheduled';
    nodes.currentEpoch.textContent = '—';
    nodes.targetEpoch.textContent = '—';
    nodes.startEpoch.textContent = '—';
  }
  function activate() {
    if (!state.calculated && !calculate({ announce: false })) return;
    stopSchedule();
    state.scheduleSerial += 1;
    state.targetReachedNotified = false;
    const scheduleStart = state.calculated.startEpochMs + state.manualAdjustmentMs;
    const offsetSceneMs = state.calculated.sceneTimestampMs + state.calculated.playbackOffsetMs;
    const sceneCueMs = offsetSceneMs >= 0 ? offsetSceneMs : undefined;
    const reminders = nodes.reminderInputs.filter((input) => input.checked).map((input) => Number(input.dataset.reminderSeconds));
    const serial = state.scheduleSerial;
    state.schedule = createSchedule({
      startEpochMs: scheduleStart,
      sceneTimestampMs: sceneCueMs,
      reminderSeconds: reminders,
      onReminder: (type) => reminderMessage(type),
      onTick: (snapshot) => {
        if (state.destroyed || serial !== state.scheduleSerial) return;
        updateCountdown(snapshot.nowEpochMs);
        if (nodes.sceneReminder.checked && !state.targetReachedNotified
          && snapshot.nowEpochMs >= state.calculated.targetEpochMs + state.manualAdjustmentMs) {
          state.targetReachedNotified = true;
          if (sceneCueMs === undefined) reminderMessage('SCENE_TIMESTAMP_REACHED');
        }
        if (snapshot.nowEpochMs > state.calculated.targetEpochMs + state.manualAdjustmentMs + 10_000) {
          state.schedule?.stop();
          state.schedule = null;
        }
        if (snapshot.phase === 'COUNTDOWN') setStatus('Countdown active · start playback manually at the cue.', 'COUNTDOWN');
        else if (snapshot.phase === 'PLAYING') setStatus('Playback window · manual playback only.', 'PLAYING');
        else setStatus('Scene cue reached · playback is not controlled by Midnight.', 'CUE REACHED');
      },
    });
    setTab('console');
    updateCountdown();
  }

  async function enableNotifications() {
    if (!nodes.notifications.checked) return;
    if (typeof Notification === 'undefined') {
      nodes.notifications.checked = false;
      notifyToast('Browser notifications are unavailable; the on-page countdown still works.');
      return;
    }
    if (Notification.permission === 'default') {
      try { await Notification.requestPermission(); }
      catch { /* Permission APIs can be restricted by browser settings. */ }
    }
    if (Notification.permission !== 'granted') {
      nodes.notifications.checked = false;
      notifyToast('Notification permission was not granted. The countdown remains on screen.');
    } else notifyToast('Best-effort browser reminders enabled for this session.');
  }

  function companionPayload() {
    if (!state.calculated) return null;
    const session = state.calculated;
    return {
      id: state.companionId ?? `mss-${makeId()}`,
      type: 'MIDNIGHT_SCENESYNC_CONFIG',
      movie: session.scene.movie,
      scene: session.scene.scene,
      target: formatDateTime(session.targetEpochMs + state.manualAdjustmentMs, nodes.timezone.value),
      playbackStart: formatDateTime(session.startEpochMs + state.manualAdjustmentMs, nodes.timezone.value),
      startEpochMs: session.startEpochMs + state.manualAdjustmentMs,
      sceneTimestampSeconds: session.sceneTimestampMs / 1000,
    };
  }
  function sendCompanionConfig() {
    if (!state.companionWindow || state.companionWindow.closed || !state.companionOrigin) return;
    const payload = companionPayload();
    if (!payload) return;
    state.companionId = payload.id;
    try {
      state.companionWindow.postMessage(payload, state.companionOrigin);
      nodes.companionStatus.textContent = 'CONFIG SENT · MANUAL';
      if (nodes.companionExport) nodes.companionExport.textContent = 'Update SceneSync Companion';
    } catch {
      nodes.companionStatus.textContent = 'MANUAL MODE';
    }
  }
  function onCompanionMessage(event) {
    if (event.source !== state.companionWindow || event.origin !== state.companionOrigin) return;
    const data = event.data;
    if (!data || typeof data !== 'object' || Array.isArray(data) || data.type !== 'MIDNIGHT_SCENESYNC_STATUS') return;
    if (!safeId(data.id) || !state.companionId || data.id !== state.companionId) return;
    if (typeof data.currentTime !== 'number' || !Number.isFinite(data.currentTime) || data.currentTime < 0 || data.currentTime > 86_400) return;
    if (typeof data.paused !== 'boolean') return;
    if (typeof data.driftEstimate !== 'number' || !Number.isFinite(data.driftEstimate) || Math.abs(data.driftEstimate) > 120) return;
    nodes.playbackPosition.textContent = `${formatTimestamp(Math.floor(data.currentTime * 1000))}${data.paused ? ' · paused' : ' · playing'}`;
    nodes.companionStatus.textContent = 'READ-ONLY · MANUAL';
    if (nodes.companionExport) nodes.companionExport.textContent = 'Update SceneSync Companion';
    nodes.drift.textContent = `${data.driftEstimate.toFixed(1)}s`;
    window.clearInterval(state.companionRetryTimer);
    state.companionRetryTimer = 0;
  }

  function exportToCompanion() {
    if (!state.calculated && !calculate({ announce: false })) return;
    const provider = STREAMING_PROVIDERS[nodes.provider?.value] ?? STREAMING_PROVIDERS.disneyplus;
    if (state.companionWindow && !state.companionWindow.closed && state.companionOrigin === provider.origin) {
      state.companionId = `mss-${makeId()}`;
      sendCompanionConfig();
      state.companionWindow.focus?.();
      notifyToast(`${provider.name} companion updated with the current calculated session.`);
      return;
    }
    const popup = window.open(provider.url, '_blank');
    if (!popup) {
      notifyToast(`The new ${provider.name} tab was blocked. Allow pop-ups; playback remains manual.`);
      return;
    }
    state.companionWindow = popup;
    state.companionOrigin = provider.origin;
    state.companionId = `mss-${makeId()}`;
    nodes.playbackPosition.textContent = 'Awaiting readable player position';
    nodes.companionStatus.textContent = 'OPENED · AWAITING SCRIPT';
    state.companionRetryCount = 0;
    sendCompanionConfig();
    window.clearInterval(state.companionRetryTimer);
    state.companionRetryTimer = window.setInterval(() => {
      if (state.destroyed || !state.companionWindow || state.companionWindow.closed || state.companionRetryCount >= 60) {
        window.clearInterval(state.companionRetryTimer);
        state.companionRetryTimer = 0;
        return;
      }
      state.companionRetryCount += 1;
      sendCompanionConfig();
    }, 500);
    notifyToast(`${provider.name} opened with the SceneSync session. Test and Calculate are manual helpers; no playback controls are sent.`);
  }

  function createSharedUrl() {
    if (!state.calculated && !calculate({ announce: false })) return null;
    const session = state.calculated;
    const url = new URL(window.location.href);
    url.hash = 'scenesync-view';
    const query = new URLSearchParams();
    query.set('ss', '1');
    query.set('scene', session.scene.scene);
    query.set('movie', session.scene.movie);
    query.set('edition', session.edition?.name ?? 'Standard / unknown');
    query.set('timestamp', nodes.timestamp.value.trim());
    query.set('date', nodes.targetDate.value);
    query.set('time', nodes.targetTime.value);
    query.set('zone', nodes.timezone.value);
    query.set('offset', nodes.playbackOffset.value || '0');
    if (session.scene.year) query.set('year', String(session.scene.year));
    if (session.scene.genre) query.set('genre', session.scene.genre);
    if (session.edition?.timestampSource) query.set('timestampSource', session.edition.timestampSource);
    query.set('category', session.scene.category);
    query.set('description', session.scene.description);
    if (session.scene.spoiler) query.set('spoiler', '1');
    url.search = query.toString();
    return url;
  }
  async function shareSetup() {
    const url = createSharedUrl();
    if (!url) return;
    const data = { title: 'SceneSync setup', text: 'A SceneSync movie moment and target time.', url: url.href };
    if (navigator.share) {
      try { await navigator.share(data); return; }
      catch (error) { if (error?.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(url.href); notifyToast('Share link copied. The recipient must confirm the timestamp for their edition.'); }
    catch { notifyToast(`Copy this share link: ${url.href}`); }
  }
  function loadSharedSetup() {
    const query = new URLSearchParams(window.location.search);
    if (query.get('ss') !== '1') return;
    const scene = normalizeCustomScene({
      id: makeId(), scene: query.get('scene'), movie: query.get('movie'), edition: query.get('edition'),
      timestamp: query.get('timestamp'), year: query.get('year'), category: query.get('category'),
      description: query.get('description'), genre: query.get('genre'), timestampSource: query.get('timestampSource'),
      spoiler: query.get('spoiler') === '1',
    }, { preserveId: false });
    if (!scene) { notifyToast('This shared SceneSync setup is incomplete or invalid.'); return; }
    const existing = state.custom.findIndex((entry) => entry.movie === scene.movie && entry.scene === scene.scene);
    if (existing >= 0) {
      const existingId = state.custom[existing].id;
      state.custom[existing] = { ...state.custom[existing], ...scene, id: existingId };
      scene.id = existingId;
    } else state.custom.unshift(scene);
    persistCustom();
    state.selectedId = scene.id;
    populateEditionSelect(scene);
    nodes.timestamp.value = scene.editions[0].timestamp ?? '';
    nodes.timestampConfirm.checked = false;
    updateSelectedSummary();
    if (query.get('date')) nodes.targetDate.value = query.get('date');
    if (query.get('time')) nodes.targetTime.value = query.get('time');
    if (query.get('zone') && [...nodes.timezone.options].some((option) => option.value === query.get('zone'))) nodes.timezone.value = query.get('zone');
    if (query.get('offset') && Number.isFinite(Number(query.get('offset')))) nodes.playbackOffset.value = query.get('offset');
    renderCards();
    setTab('console');
    setView(true);
    if (window.location.hash !== '#scenesync-view') window.location.hash = 'scenesync-view';
    setStatus('Shared setup loaded. Confirm its timestamp against your edition before calculating.', 'SETUP');
    notifyToast('Shared setup loaded. Confirm its timestamp against your edition before calculating.');
  }

  async function exportScenes() {
    const file = new Blob([JSON.stringify({ schemaVersion: 1, scenes: state.custom.map((scene) => ({
      id: scene.id, movie: scene.movie, year: scene.year, scene: scene.scene, category: scene.category, genre: scene.genre,
      description: scene.description, spoiler: scene.spoiler, edition: scene.editions[0]?.name,
      timestamp: scene.editions[0]?.timestamp, timestampSource: scene.editions[0]?.timestampSource, updatedAt: scene.updatedAt,
    })) }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'midnight-scenesync-scenes.json';
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
    notifyToast('Your local scenes were exported as JSON.');
  }
  async function importScenes(file) {
    if (!file) return;
    try {
      if (file.size > MAX_IMPORT_BYTES) throw new Error('Import file is larger than 2 MB.');
      const data = JSON.parse(await file.text());
      const rows = Array.isArray(data) ? data : data?.schemaVersion === 1 && Array.isArray(data.scenes) ? data.scenes : null;
      if (!rows) throw new Error('Choose a SceneSync JSON export (schema version 1).');
      const incoming = rows.slice(0, MAX_SCENES).map((entry) => normalizeCustomScene(entry)).filter(Boolean);
      if (!incoming.length) throw new Error('No valid scenes were found in that file.');
      const ids = new Set(state.custom.map((scene) => scene.id));
      for (const scene of incoming) {
        if (ids.has(scene.id)) scene.id = makeId();
        ids.add(scene.id);
      }
      state.custom = [...incoming, ...state.custom].slice(0, MAX_SCENES);
      persistCustom(); renderCards();
      notifyToast(`${incoming.length} scene${incoming.length === 1 ? '' : 's'} imported locally.`);
    } catch (error) {
      notifyToast(error instanceof SyntaxError ? 'That file is not valid JSON.' : error.message || 'Import could not be read.');
    } finally {
      byId('scenesync-import').value = '';
    }
  }
  async function reportCorrection() {
    const scene = getSelected();
    if (!scene) return notifyToast('Select a scene before preparing timestamp correction details.');
    const report = [
      'Midnight SceneSync timestamp correction', `Film: ${scene.movie}${scene.year ? ` (${scene.year})` : ''}`,
      `Scene: ${scene.scene}`, `Edition: ${getEdition(scene)?.name ?? 'Unknown'}`,
      `Current elapsed timestamp: ${getEdition(scene)?.timestamp ?? 'Needs verification / not listed'}`,
      `Timestamp source: ${getEdition(scene)?.timestampSource ?? 'Not supplied'}`,
      `Verification status: ${getEdition(scene)?.verificationStatus ?? 'Needs verification'}`,
      'Suggested elapsed timestamp (HH:MM:SS): ', 'Source / streaming edition: ',
    ].join('\n');
    try { await navigator.clipboard.writeText(report); notifyToast('Correction details copied. Paste them into your preferred reporting channel.'); }
    catch { notifyToast(report); }
  }

  function applySharedForm() { loadSharedSetup(); }
  nodes.tabs.forEach((tab) => tab.addEventListener('click', () => setTab(tab.dataset.scenesyncTab), eventOptions));
  $('#scenesync-tabs')?.addEventListener('keydown', (event) => {
    const current = nodes.tabs.indexOf(document.activeElement);
    if (current < 0 || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? nodes.tabs.length - 1
      : (current + (event.key === 'ArrowRight' ? 1 : nodes.tabs.length - 1)) % nodes.tabs.length;
    setTab(nodes.tabs[next].dataset.scenesyncTab, true);
  }, eventOptions);
  nodes.filterButtons.forEach((button) => button.addEventListener('click', () => {
    state.activeFilter = button.dataset.scenesyncFilter;
    for (const item of nodes.filterButtons) {
      const selected = item.dataset.scenesyncFilter === state.activeFilter;
      item.classList.toggle('is-active', selected);
      item.setAttribute('aria-pressed', String(selected));
    }
    renderCards();
  }, eventOptions));
  nodes.search.addEventListener('input', renderCards, eventOptions);
  document.addEventListener('keydown', (event) => {
    if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k') return;
    event.preventDefault();
    setView(true);
    setTab('library');
    if (window.location.hash !== '#scenesync-view') window.location.hash = 'scenesync-view';
    window.setTimeout(() => nodes.search.focus(), 0);
  }, eventOptions);
  nodes.category.addEventListener('change', renderCards, eventOptions);
  nodes.timestamp.addEventListener('input', () => {
    state.companionId = null;
    nodes.timestampConfirm.checked = false;
    state.calculated = null;
    state.scheduleSerial += 1;
    stopSchedule();
    updateSelectedSummary();
    const scene = getSelected();
    if (scene?.source === 'custom') {
      const edition = getEdition(scene);
      if (!nodes.timestamp.value.trim()) {
        if (edition) {
          edition.timestamp = null;
          edition.timestampStatus = 'unverified';
          edition.verificationStatus = 'Needs verification';
          edition.timestampSource = 'No timestamp saved; verify against the selected release.';
          scene.timestampSource = edition.timestampSource;
          scene.updatedAt = Date.now();
          persistCustom();
          renderCards();
        }
        setStatus('Timestamp cleared from your custom scene. Confirm an edition-specific timestamp before calculating.', 'SETUP CHANGED');
      } else {
        try {
          const formatted = formatTimestamp(parseTimestamp(nodes.timestamp.value.trim()));
          if (edition) {
            edition.timestamp = formatted;
            edition.timestampStatus = 'unverified';
            edition.verificationStatus = 'Community submitted';
            edition.timestampSource = 'User corrected; source not independently verified.';
            scene.timestampSource = edition.timestampSource;
            scene.updatedAt = Date.now();
            persistCustom();
            renderCards();
          }
          setStatus('Timestamp saved to your custom copy as community submitted. Confirm its edition before calculating.', 'SETUP CHANGED');
        } catch {
          setStatus('Timestamp entry is incomplete or invalid. Enter HH:MM:SS or clear it before calculating.', 'SETUP CHANGED');
        }
      }
    } else {
      setStatus('Timestamp changed for this session only; it is not saved to the curated catalogue. Confirm your edition before calculating.', 'SETUP CHANGED');
    }
  }, eventOptions);
  nodes.timestampConfirm.addEventListener('change', () => {
    state.companionId = null;
    state.calculated = null;
    state.scheduleSerial += 1;
    stopSchedule();
    updateSelectedSummary();
    setStatus(nodes.timestampConfirm.checked ? 'Timestamp confirmed. Calculate the target timing.' : 'Timestamp confirmation removed; timing is inactive.', 'SETUP');
  }, eventOptions);
  nodes.edition.addEventListener('change', () => {
    state.companionId = null;
    state.scheduleSerial += 1;
    const edition = getEdition(getSelected());
    nodes.timestamp.value = edition?.timestamp ?? '';
    nodes.timestampConfirm.checked = edition?.timestampStatus === 'verified' && Boolean(edition.timestamp);
    state.calculated = null;
    stopSchedule();
    updateSelectedSummary();
    setStatus(nodes.timestampConfirm.checked
      ? 'Edition changed. Recalculate timing for this edition.'
      : 'Edition changed. Confirm its timestamp before recalculating.', 'SETUP CHANGED');
  }, eventOptions);
  nodes.form.addEventListener('input', (event) => {
    if (event.target !== nodes.timestamp && state.calculated) {
      state.companionId = null;
      state.calculated = null;
      stopSchedule();
      setStatus('Session details changed. Calculate timing again.', 'SETUP CHANGED');
    }
  }, eventOptions);
  $('#scenesync-calculate')?.addEventListener('click', () => calculate(), eventOptions);
  $('#scenesync-activate')?.addEventListener('click', activate, eventOptions);
  $('#scenesync-cancel')?.addEventListener('click', () => {
    state.companionId = null;
    state.scheduleSerial += 1;
    stopSchedule();
    state.calculated = null;
    state.manualAdjustmentMs = 0;
    nodes.manualOffset.textContent = '0s';
    setStatus('Session cancelled. Your saved scenes remain unchanged.', 'STANDBY');
  }, eventOptions);
  root.querySelectorAll('[data-scenesync-adjust]').forEach((button) => button.addEventListener('click', () => {
    if (!state.calculated) return notifyToast('Calculate a session before adjusting its timing.');
    const amount = Number(button.dataset.scenesyncAdjust) * 1000;
    state.manualAdjustmentMs = Math.max(-MAX_MANUAL_ADJUSTMENT_MS, Math.min(MAX_MANUAL_ADJUSTMENT_MS, state.manualAdjustmentMs + amount));
    nodes.manualOffset.textContent = `${state.manualAdjustmentMs / 1000}s`;
    updateCountdown();
    sendCompanionConfig();
    if (state.schedule) activate();
  }, eventOptions));
  $('#scenesync-create')?.addEventListener('click', () => openEditor(), eventOptions);
  root.querySelectorAll('[data-scenesync-create-open]').forEach((button) => button.addEventListener('click', () => openEditor(), eventOptions));
  root.querySelector('[data-scenesync-edit-selected]')?.addEventListener('click', () => {
    const scene = getSelected();
    if (scene?.source === 'custom') openEditor(scene);
  }, eventOptions);
  nodes.customForm?.addEventListener('submit', saveCustomScene, eventOptions);
  nodes.dialog?.querySelectorAll('[data-scenesync-dialog-close]').forEach((button) => button.addEventListener('click', () => nodes.dialog.close(), eventOptions));
  nodes.dialog?.addEventListener('click', (event) => { if (event.target === nodes.dialog) nodes.dialog.close(); }, eventOptions);
  $('#scenesync-export')?.addEventListener('click', exportScenes, eventOptions);
  byId('scenesync-import')?.addEventListener('change', (event) => importScenes(event.target.files?.[0]), eventOptions);
  $('#scenesync-export-companion')?.addEventListener('click', exportToCompanion, eventOptions);
  $('#scenesync-share')?.addEventListener('click', shareSetup, eventOptions);
  $('#scenesync-report')?.addEventListener('click', reportCorrection, eventOptions);
  nodes.testDialog?.querySelectorAll('[data-scenesync-test-close]').forEach((button) => button.addEventListener('click', () => nodes.testDialog.close(), eventOptions));
  nodes.testDialog?.addEventListener('click', (event) => { if (event.target === nodes.testDialog) nodes.testDialog.close(); }, eventOptions);
  nodes.notifications.addEventListener('change', enableNotifications, eventOptions);
  window.addEventListener('message', onCompanionMessage, eventOptions);
  window.addEventListener('hashchange', syncViewFromHash, eventOptions);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && state.calculated) updateCountdown(); }, eventOptions);
  document.querySelectorAll('[data-scenesync-open]').forEach((link) => link.addEventListener('click', () => {
    window.setTimeout(syncViewFromHash, 0);
  }, eventOptions));
  document.querySelectorAll('[data-scenesync-home]').forEach((link) => link.addEventListener('click', () => {
    window.setTimeout(syncViewFromHash, 0);
  }, eventOptions));

  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if ([...nodes.timezone.options].some((option) => option.value === zone)) nodes.timezone.value = zone;
  renderCards();
  setTab('library');
  syncViewFromHash();
  applySharedForm();

  return () => {
    if (state.destroyed) return;
    state.destroyed = true;
    state.scheduleSerial += 1;
    stopSchedule();
    window.clearInterval(state.companionRetryTimer);
    events.abort();
    window.clearTimeout(state.toastTimer);
    if (nodes.toast) nodes.toast.classList.remove('visible');
  };
}

const TIME_ZONE = 'Europe/London';
const TARGET_COMPONENTS = Object.freeze({
  year: 2027,
  month: 1,
  day: 1,
  hour: 0,
  minute: 0,
  second: 0
});

const londonDateTimeFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23'
});

function londonWallTimeToEpoch(components) {
  const desiredAsUTC = Date.UTC(
    components.year,
    components.month - 1,
    components.day,
    components.hour,
    components.minute,
    components.second
  );
  let epoch = desiredAsUTC;

  // Correct the UTC guess until it formats as the requested London wall time.
  // This applies the zone's offset for the target date (including DST rules).
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const parts = Object.fromEntries(
      londonDateTimeFormatter.formatToParts(new Date(epoch))
        .filter(({ type }) => type !== 'literal')
        .map(({ type, value }) => [type, Number(value)])
    );
    const formattedAsUTC = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second
    );
    const correction = desiredAsUTC - formattedAsUTC;
    epoch += correction;
    if (correction === 0) break;
  }

  return epoch;
}

const TARGET_EPOCH = londonWallTimeToEpoch(TARGET_COMPONENTS);
const UNIT_WIDTHS = Object.freeze({ days: 3, hours: 2, minutes: 2, seconds: 2 });
const BEFORE_CAPTION = 'until New Year 2027';
const AFTER_CAPTION = 'Happy New Year!';
const BEFORE_STATUS = 'Counting down to New Year 2027.';
const AFTER_STATUS = 'Happy New Year 2027!';

function getWithinRoot(root, selector) {
  const matches = Array.from(root.querySelectorAll(selector));
  if (root.nodeType === 1 && root.matches(selector)) matches.unshift(root);
  return matches;
}

function setTextIfChanged(element, text) {
  if (element && element.textContent !== text) element.textContent = text;
}

export function initCountdown(root = document) {
  const ownerDocument = root.nodeType === 9 ? root : root.ownerDocument;
  const view = ownerDocument.defaultView || window;
  const unitElements = Object.fromEntries(
    Object.keys(UNIT_WIDTHS).map((unit) => [
      unit,
      getWithinRoot(root, `.time-value[data-unit="${unit}"]`)
    ])
  );
  const captionElements = getWithinRoot(root, '#countdown-caption');
  const statusElements = getWithinRoot(root, '#countdown-status');
  const celebrationElements = getWithinRoot(root, '#celebration');
  const reducedMotion = view.matchMedia?.('(prefers-reduced-motion: reduce)');
  const previousValues = new WeakMap();
  const effectTimers = new Map();

  let timer = null;
  let paused = false;
  let destroyed = false;
  let celebrationDispatched = false;

  function clearEffects() {
    for (const [element, effectTimer] of effectTimers) {
      view.clearTimeout(effectTimer);
      element.classList.remove('changing');
    }
    effectTimers.clear();
  }

  function updateUnit(unit, value) {
    const next = String(value).padStart(UNIT_WIDTHS[unit], '0');
    for (const element of unitElements[unit]) {
      const previous = previousValues.get(element);
      if (previous === next) continue;

      const existingTimer = effectTimers.get(element);
      if (existingTimer !== undefined) view.clearTimeout(existingTimer);
      effectTimers.delete(element);

      if (previous !== undefined && !reducedMotion?.matches) {
        element.classList.add('changing');
        element.textContent = next;
        effectTimers.set(element, view.setTimeout(() => {
          element.classList.remove('changing');
          effectTimers.delete(element);
        }, 180));
      } else {
        element.classList.remove('changing');
        element.textContent = next;
      }
      previousValues.set(element, next);
    }
  }

  function updateCelebration() {
    for (const element of celebrationElements) {
      element.hidden = false;
      element.setAttribute('aria-hidden', 'false');
    }
    if (ownerDocument.body) ownerDocument.body.classList.add('is-new-year');
  }

  function tick() {
    if (destroyed) return;

    const now = new Date(Date.now());
    const remaining = Math.max(0, TARGET_EPOCH - now.getTime());
    const totalSeconds = Math.ceil(remaining / 1000);
    updateUnit('days', Math.floor(totalSeconds / 86400));
    updateUnit('hours', Math.floor((totalSeconds % 86400) / 3600));
    updateUnit('minutes', Math.floor((totalSeconds % 3600) / 60));
    updateUnit('seconds', totalSeconds % 60);

    const complete = remaining === 0;
    for (const caption of captionElements) {
      setTextIfChanged(caption, complete ? AFTER_CAPTION : BEFORE_CAPTION);
    }
    for (const status of statusElements) {
      setTextIfChanged(status, complete ? AFTER_STATUS : BEFORE_STATUS);
    }

    const detail = {
      now,
      target: new Date(TARGET_EPOCH),
      remaining,
      complete
    };
    view.dispatchEvent(new view.CustomEvent('midnight:countdown', { detail }));

    if (complete && !celebrationDispatched) {
      celebrationDispatched = true;
      updateCelebration();
      view.dispatchEvent(new view.CustomEvent('midnight:celebration', { detail }));
    }
  }

  function scheduleNextTick() {
    if (destroyed || paused || timer !== null) return;
    const millisecondsToNextSecond = 1000 - (Date.now() % 1000);
    timer = view.setTimeout(() => {
      timer = null;
      tick();
      scheduleNextTick();
    }, millisecondsToNextSecond);
  }

  function pause() {
    paused = true;
    if (timer !== null) {
      view.clearTimeout(timer);
      timer = null;
    }
    clearEffects();
  }

  function resume() {
    if (destroyed || ownerDocument.hidden || ownerDocument.visibilityState === 'hidden') {
      pause();
      return;
    }
    paused = false;
    tick();
    scheduleNextTick();
  }

  function handleVisibilityChange() {
    if (ownerDocument.hidden || ownerDocument.visibilityState === 'hidden') pause();
    else resume();
  }

  function handlePageShow() {
    resume();
  }

  function handlePageHide() {
    pause();
  }

  ownerDocument.addEventListener('visibilitychange', handleVisibilityChange);
  view.addEventListener('pageshow', handlePageShow);
  view.addEventListener('pagehide', handlePageHide);

  // Always perform an initial update, including celebration for a late visit.
  tick();
  if (ownerDocument.hidden || ownerDocument.visibilityState === 'hidden') pause();
  else scheduleNextTick();

  return function destroyCountdown() {
    if (destroyed) return;
    destroyed = true;
    pause();
    ownerDocument.removeEventListener('visibilitychange', handleVisibilityChange);
    view.removeEventListener('pageshow', handlePageShow);
    view.removeEventListener('pagehide', handlePageHide);
  };
}

/**
 * Parse a strict 24-hour scene timestamp into integer milliseconds.
 *
 * Accepted syntax is `HH:MM:SS` with an optional `.f`, `.ff`, or `.fff`
 * fraction. Hours must be 00–23 and minutes/seconds 00–59. Fractions are
 * right-padded to milliseconds (`.4` is 400 ms). Invalid input throws
 * `TypeError` or `RangeError`.
 *
 * @param {string} value Timestamp to parse.
 * @returns {number} Milliseconds since the start of the day.
 */
export function parseTimestamp(value) {
  if (typeof value !== 'string') {
    throw new TypeError('Timestamp must be a string');
  }
  const match = /^(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?$/.exec(value);
  if (!match) {
    throw new TypeError('Timestamp must use HH:MM:SS with an optional 1–3 digit fraction');
  }

  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  if (hours > 23 || minutes > 59 || seconds > 59) {
    throw new RangeError('Timestamp fields are outside their valid ranges');
  }

  const milliseconds = match[4] ? Number(match[4].padEnd(3, '0')) : 0;
  return ((hours * 60 + minutes) * 60 + seconds) * 1000 + milliseconds;
}

/**
 * Format a non-negative millisecond timestamp as `HH:MM:SS`.
 *
 * Hours are not wrapped at 24, so durations longer than one day are retained.
 * Set `options.includeMilliseconds` to append a fixed three-digit fraction.
 * Invalid, negative, fractional, or unsafe integer input throws `TypeError`
 * or `RangeError`.
 *
 * @param {number} milliseconds Milliseconds to format.
 * @param {{includeMilliseconds?: boolean}} [options] Formatting options.
 * @returns {string} Formatted timestamp.
 */
export function formatTimestamp(milliseconds, options = {}) {
  assertNonNegativeSafeInteger(milliseconds, 'milliseconds');
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('options must be an object');
  }
  if (options.includeMilliseconds !== undefined && typeof options.includeMilliseconds !== 'boolean') {
    throw new TypeError('options.includeMilliseconds must be a boolean');
  }

  const totalSeconds = Math.floor(milliseconds / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const base = `${String(hours).padStart(2, '0')}:${pad2(minutes)}:${pad2(seconds)}`;
  return options.includeMilliseconds
    ? `${base}.${pad3(milliseconds % 1000)}`
    : base;
}

/**
 * Parse a signed playback offset into integer milliseconds.
 *
 * Syntax is `[+|-]HH:MM:SS` with an optional 1–3 digit fraction. Hours may
 * contain more than two digits for long offsets; minutes and seconds must be
 * 00–59. An omitted sign means positive. Invalid input throws `TypeError` or
 * `RangeError`.
 *
 * @param {string} value Signed playback offset.
 * @returns {number} Signed offset in milliseconds.
 */
export function parsePlaybackOffset(value) {
  if (typeof value !== 'string') {
    throw new TypeError('Playback offset must be a string');
  }
  const match = /^([+-]?)(\d{2,}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?$/.exec(value);
  if (!match) {
    throw new TypeError('Playback offset must use [+|-]HH:MM:SS with an optional 1–3 digit fraction');
  }

  const hours = Number(match[2]);
  const minutes = Number(match[3]);
  const seconds = Number(match[4]);
  const fraction = match[5] ? Number(match[5].padEnd(3, '0')) : 0;
  if (!Number.isSafeInteger(hours) || minutes > 59 || seconds > 59) {
    throw new RangeError('Playback offset fields are outside their valid ranges');
  }

  const magnitude = ((hours * 60 + minutes) * 60 + seconds) * 1000 + fraction;
  if (!Number.isSafeInteger(magnitude)) {
    throw new RangeError('Playback offset is too large to represent safely');
  }
  return match[1] === '-' ? -magnitude : magnitude;
}

/**
 * Convert a local Gregorian date and 24-hour wall time in an IANA timezone to
 * an absolute epoch millisecond value.
 *
 * `date` must be `YYYY-MM-DD`; `time` uses the same syntax as
 * {@link parseTimestamp}. A nonexistent wall time (for example, a spring DST
 * gap) throws `RangeError`. If the wall time occurs twice during a fall DST
 * transition, the earlier absolute instant is selected and `ambiguous` is
 * returned as `true`.
 *
 * @param {string} date Local date in `YYYY-MM-DD` form.
 * @param {string} time Local time in strict `HH:MM:SS[.f|.ff|.fff]` form.
 * @param {string} timeZone IANA timezone identifier.
 * @returns {{epochMs: number, ambiguous: boolean}} Resolved instant and ambiguity marker.
 */
export function zonedDateTimeToEpoch(date, time, timeZone) {
  if (typeof date !== 'string') throw new TypeError('date must be a string');
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!dateMatch) throw new TypeError('date must use YYYY-MM-DD');
  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    throw new RangeError('date is not a valid Gregorian calendar date');
  }
  if (typeof timeZone !== 'string' || timeZone.trim() === '') {
    throw new TypeError('timeZone must be a non-empty IANA timezone identifier');
  }

  const timeOfDayMs = parseTimestamp(time);
  const hour = Math.floor(timeOfDayMs / 3_600_000);
  const minute = Math.floor((timeOfDayMs % 3_600_000) / 60_000);
  const second = Math.floor((timeOfDayMs % 60_000) / 1000);
  const millisecond = timeOfDayMs % 1000;
  const wallEpochMs = utcEpochFromParts(year, month, day, hour, minute, second, millisecond);
  let formatter;
  try {
    formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      calendar: 'gregory',
      numberingSystem: 'latn',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
  } catch (error) {
    throw new RangeError(`Invalid IANA timezone: ${timeZone}`, { cause: error });
  }

  // Discover the offsets on both sides of nearby transitions, then verify each
  // candidate by formatting it back into the requested timezone. This avoids
  // relying on the host machine's local timezone or DST disambiguation rules.
  const offsets = new Set();
  for (let hoursFromWall = -36; hoursFromWall <= 36; hoursFromWall += 3) {
    const sampleEpoch = wallEpochMs + hoursFromWall * 3_600_000;
    offsets.add(getZoneOffsetMs(formatter, sampleEpoch));
  }

  const candidates = [];
  for (const offsetMs of offsets) {
    const candidate = wallEpochMs - offsetMs;
    if (matchesWallTime(formatter, candidate, year, month, day, hour, minute, second, millisecond)) {
      candidates.push(candidate);
    }
  }
  candidates.sort((a, b) => a - b);
  const uniqueCandidates = [...new Set(candidates)];
  if (uniqueCandidates.length === 0) {
    throw new RangeError(`Local date/time does not exist in ${timeZone} because of a timezone transition`);
  }

  return { epochMs: uniqueCandidates[0], ambiguous: uniqueCandidates.length > 1 };
}

/**
 * Calculate when playback must start so a chosen scene timestamp plus signed
 * playback offset lines up with an absolute target instant.
 *
 * @param {number} targetEpochMs Desired absolute epoch time in milliseconds.
 * @param {number} sceneTimestampMs Timestamp within the scene in milliseconds.
 * @param {number} playbackOffsetMs Signed playback offset in milliseconds.
 * @returns {number} Absolute playback start epoch in milliseconds.
 */
export function calculateStartTime(targetEpochMs, sceneTimestampMs, playbackOffsetMs) {
  assertSafeInteger(targetEpochMs, 'targetEpochMs');
  assertNonNegativeSafeInteger(sceneTimestampMs, 'sceneTimestampMs');
  assertSafeInteger(playbackOffsetMs, 'playbackOffsetMs');
  const startEpochMs = targetEpochMs - sceneTimestampMs - playbackOffsetMs;
  assertSafeInteger(startEpochMs, 'calculated playback start');
  return startEpochMs;
}

/**
 * Return the non-negative elapsed position five seconds before a scene cue.
 * This is only for a manual Test Movie preview; it never affects scheduling.
 *
 * @param {number} sceneTimestampMs Elapsed movie timestamp in milliseconds.
 * @returns {number} Preview seek timestamp in milliseconds.
 */
export function calculateTestTimestamp(sceneTimestampMs) {
  assertNonNegativeSafeInteger(sceneTimestampMs, 'sceneTimestampMs');
  return Math.max(0, sceneTimestampMs - 5_000);
}

/**
 * Derive a countdown/playback snapshot from absolute epoch time.
 *
 * `remainingMs` and `timeToSceneMs` are signed, which lets consumers identify
 * a passed boundary without losing its magnitude. `playbackElapsedMs` is null
 * before playback start. When a scene timestamp is supplied,
 * `sceneTimestampReached`/`complete` become true at or after that point.
 *
 * @param {number} startEpochMs Absolute scheduled playback start.
 * @param {number} [nowEpochMs=Date.now()] Absolute current time.
 * @param {number} [sceneTimestampMs] Optional timestamp within the scene.
 * @returns {{nowEpochMs:number,startEpochMs:number,remainingMs:number,remainingSeconds:number,phase:'COUNTDOWN'|'PLAYING'|'COMPLETE',playbackElapsedMs:number|null,sceneTimestampMs:number|null,timeToSceneMs:number|null,sceneTimestampReached:boolean,complete:boolean}} Snapshot for the requested instant.
 */
export function getCountdownSnapshot(startEpochMs, nowEpochMs = Date.now(), sceneTimestampMs) {
  assertSafeInteger(startEpochMs, 'startEpochMs');
  assertFiniteNumber(nowEpochMs, 'nowEpochMs');
  if (sceneTimestampMs !== undefined && sceneTimestampMs !== null) {
    assertNonNegativeSafeInteger(sceneTimestampMs, 'sceneTimestampMs');
    assertSafeInteger(startEpochMs + sceneTimestampMs, 'scene timestamp epoch');
  } else {
    sceneTimestampMs = null;
  }

  const remainingMs = startEpochMs - nowEpochMs;
  const hasStarted = remainingMs <= 0;
  const playbackElapsedMs = hasStarted ? nowEpochMs - startEpochMs : null;
  const timeToSceneMs = sceneTimestampMs === null
    ? null
    : startEpochMs + sceneTimestampMs - nowEpochMs;
  const sceneTimestampReached = timeToSceneMs !== null && timeToSceneMs <= 0;
  return {
    nowEpochMs,
    startEpochMs,
    remainingMs,
    remainingSeconds: Math.ceil(Math.max(0, remainingMs) / 1000),
    phase: !hasStarted ? 'COUNTDOWN' : sceneTimestampReached ? 'COMPLETE' : 'PLAYING',
    playbackElapsedMs,
    sceneTimestampMs,
    timeToSceneMs,
    sceneTimestampReached,
    complete: sceneTimestampReached,
  };
}

/**
 * Start an absolute-time countdown/playback scheduler.
 *
 * Options:
 * - `startEpochMs` (required): absolute playback start epoch in milliseconds.
 * - `sceneTimestampMs` (optional): timestamp within the scene to report as a
 *   completion/cue boundary. At this instant snapshots become `COMPLETE` and
 *   the scheduler automatically cleans up after its final tick.
 * - `onTick(snapshot)`: called immediately and then about every 100 ms while
 *   active. Snapshots are always derived from an absolute epoch, not by
 *   subtracting elapsed intervals.
 * - `onReminder(type, snapshot)`: called once per reminder ID when its absolute
 *   boundary is reached or caught up after suspension. IDs are `READY`,
 *   `START_PLAYING_NOW`, `T_MINUS_<seconds>_SECONDS`, and (when applicable)
 *   `SCENE_TIMESTAMP_REACHED`. `READY` fires on entering the final 60 seconds.
 * - `reminderSeconds` (optional): positive integer seconds before start; by
 *   default `[60, 30, 10, 5, 3, 2, 1]`. Duplicate entries are deduplicated.
 * - `clock` (optional): test clock with `now()`, `performanceNow()`,
 *   `setTimeout(fn, ms)`, `clearTimeout(id)`, and optionally `document`.
 *   Missing clock methods use the corresponding platform APIs.
 *
 * The return value is `{stop, cleanup}`; either method is idempotent and
 * removes the timer and visibility listener. This scheduler makes no guarantee
 * that a callback or notification will run at an exact wall-clock instant;
 * browser suspension and platform scheduling can delay delivery. On resume it
 * re-anchors to wall time and emits every crossed reminder that has not fired.
 * Callback exceptions are not swallowed.
 *
 * @param {{startEpochMs:number,sceneTimestampMs?:number,onTick?:(snapshot:object)=>void,onReminder?:(type:string,snapshot:object)=>void,reminderSeconds?:number[],clock?:object}} options Scheduler configuration.
 * @returns {{stop:()=>void,cleanup:()=>void}} Cleanup controls.
 */
export function createSchedule(options) {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('options must be an object');
  }
  const {
    startEpochMs,
    sceneTimestampMs,
    onTick = () => {},
    onReminder = () => {},
    reminderSeconds = [60, 30, 10, 5, 3, 2, 1],
  } = options;
  assertSafeInteger(startEpochMs, 'startEpochMs');
  if (sceneTimestampMs !== undefined && sceneTimestampMs !== null) {
    assertNonNegativeSafeInteger(sceneTimestampMs, 'sceneTimestampMs');
    assertSafeInteger(startEpochMs + sceneTimestampMs, 'scene timestamp epoch');
  }
  if (typeof onTick !== 'function') throw new TypeError('onTick must be a function');
  if (typeof onReminder !== 'function') throw new TypeError('onReminder must be a function');
  if (!Array.isArray(reminderSeconds)) throw new TypeError('reminderSeconds must be an array');

  const uniqueSeconds = [...new Set(reminderSeconds)];
  for (const seconds of uniqueSeconds) {
    if (!Number.isSafeInteger(seconds) || seconds <= 0) {
      throw new RangeError('Each reminder second must be a positive safe integer');
    }
  }

  const clock = createClock(options.clock);
  const doc = clock.document;
  let active = true;
  let timeoutId = null;
  let anchorWallMs = clock.now();
  let anchorPerformanceMs = clock.performanceNow();
  if (!Number.isFinite(anchorWallMs) || !Number.isFinite(anchorPerformanceMs)) {
    throw new TypeError('clock now() and performanceNow() must return finite numbers');
  }
  const emitted = new Set();
  const events = [
    { id: 'READY', type: 'READY', epochMs: startEpochMs - 60_000 },
    ...uniqueSeconds.map((seconds) => ({
      id: `T_MINUS_${seconds}_SECONDS`,
      type: `T_MINUS_${seconds}_SECONDS`,
      epochMs: startEpochMs - seconds * 1000,
    })),
    { id: 'START_PLAYING_NOW', type: 'START_PLAYING_NOW', epochMs: startEpochMs },
  ];
  if (sceneTimestampMs !== undefined && sceneTimestampMs !== null) {
    events.push({
      id: 'SCENE_TIMESTAMP_REACHED',
      type: 'SCENE_TIMESTAMP_REACHED',
      epochMs: startEpochMs + sceneTimestampMs,
    });
  }
  events.sort((a, b) => a.epochMs - b.epochMs);

  const estimatedNow = () => {
    const performanceMs = clock.performanceNow();
    if (!Number.isFinite(performanceMs)) return clock.now();
    let estimate = anchorWallMs + (performanceMs - anchorPerformanceMs);
    if (performanceMs - anchorPerformanceMs >= 1000) {
      const wallNowMs = clock.now();
      if (Number.isFinite(wallNowMs)) estimate = wallNowMs;
      anchorWallMs = estimate;
      anchorPerformanceMs = performanceMs;
    }
    return estimate;
  };

  const removeVisibilityListener = () => {
    if (doc && typeof doc.removeEventListener === 'function') {
      doc.removeEventListener('visibilitychange', handleVisibilityChange);
    }
  };
  const stop = () => {
    if (!active) return;
    active = false;
    if (timeoutId !== null) {
      clock.clearTimeout(timeoutId);
      timeoutId = null;
    }
    removeVisibilityListener();
  };
  const tick = (nowEpochMs = estimatedNow()) => {
    if (!active) return;
    const snapshot = getCountdownSnapshot(startEpochMs, nowEpochMs, sceneTimestampMs);
    for (const event of events) {
      if (event.epochMs <= nowEpochMs && !emitted.has(event.id)) {
        emitted.add(event.id);
        onReminder(event.type, snapshot);
      }
    }
    onTick(snapshot);
    if (snapshot.complete) {
      stop();
      return;
    }
    timeoutId = clock.setTimeout(() => {
      timeoutId = null;
      tick();
    }, 100);
  };
  function handleVisibilityChange() {
    if (!active || (doc && doc.visibilityState === 'hidden')) return;
    anchorWallMs = clock.now();
    anchorPerformanceMs = clock.performanceNow();
    tick(anchorWallMs);
  }

  if (doc && typeof doc.addEventListener === 'function') {
    doc.addEventListener('visibilitychange', handleVisibilityChange);
  }
  tick(clock.now());
  return { stop, cleanup: stop };
}

function assertFiniteNumber(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${name} must be a finite number`);
  }
}

function assertSafeInteger(value, name) {
  if (typeof value !== 'number') throw new TypeError(`${name} must be a number`);
  if (!Number.isSafeInteger(value)) throw new RangeError(`${name} must be a safe integer`);
}

function assertNonNegativeSafeInteger(value, name) {
  assertSafeInteger(value, name);
  if (value < 0) throw new RangeError(`${name} must be a non-negative safe integer`);
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

function pad3(value) {
  return String(value).padStart(3, '0');
}

function daysInMonth(year, month) {
  const date = new Date(0);
  date.setUTCFullYear(year, month, 0);
  return date.getUTCDate();
}

function utcEpochFromParts(year, month, day, hour, minute, second, millisecond) {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, millisecond);
  return date.getTime();
}

function getZoneParts(formatter, epochMs) {
  const values = Object.create(null);
  for (const part of formatter.formatToParts(new Date(epochMs))) {
    if (part.type !== 'literal') values[part.type] = Number(part.value);
  }
  return values;
}

function getZoneOffsetMs(formatter, epochMs) {
  const parts = getZoneParts(formatter, epochMs);
  const representedAsUtc = utcEpochFromParts(
    parts.year,
    parts.month,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
    new Date(epochMs).getUTCMilliseconds(),
  );
  return representedAsUtc - epochMs;
}

function matchesWallTime(formatter, epochMs, year, month, day, hour, minute, second, millisecond) {
  const parts = getZoneParts(formatter, epochMs);
  return parts.year === year
    && parts.month === month
    && parts.day === day
    && parts.hour === hour
    && parts.minute === minute
    && parts.second === second
    && new Date(epochMs).getUTCMilliseconds() === millisecond;
}

function createClock(injected) {
  const source = injected ?? {};
  if (injected !== undefined && (injected === null || typeof injected !== 'object')) {
    throw new TypeError('clock must be an object');
  }
  const platformPerformanceNow = () => (
    globalThis.performance && typeof globalThis.performance.now === 'function'
      ? globalThis.performance.now()
      : Date.now()
  );
  const clock = {
    now: source.now ?? (() => Date.now()),
    performanceNow: source.performanceNow ?? platformPerformanceNow,
    setTimeout: source.setTimeout ?? ((callback, delay) => globalThis.setTimeout(callback, delay)),
    clearTimeout: source.clearTimeout ?? ((id) => globalThis.clearTimeout(id)),
    document: source.document ?? (typeof document === 'undefined' ? undefined : document),
  };
  for (const name of ['now', 'performanceNow', 'setTimeout', 'clearTimeout']) {
    if (typeof clock[name] !== 'function') throw new TypeError(`clock.${name} must be a function`);
  }
  return clock;
}

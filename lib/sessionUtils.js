// Shared session-timing helpers.
//
// F1 doesn't publish session end times in advance, so these approximate one
// from each session's typical maximum duration. Used for calendar-event
// lengths, and as the fallback for the schedule's "Live"/"Completed" badge
// when no real chequered-flag signal is available.

export function getSessionDurationMs(name) {
  const lowerName = (name || '').toLowerCase();
  if (lowerName.includes('qualifying') || lowerName.includes('sprint')) {
    return 1.5 * 60 * 60 * 1000; // Qualifying, Sprint, Sprint Qualifying
  }
  if (lowerName === 'race') {
    return 3 * 60 * 60 * 1000; // Main race maximum absolute limit
  }
  return 1 * 60 * 60 * 1000; // Free Practice default
}

// startTime may be a Date, or anything Date() can parse (ISO string, etc).
export function getSessionEndTime(startTime, name) {
  if (!startTime) return null;
  const start = startTime instanceof Date ? startTime : new Date(startTime);
  if (Number.isNaN(start.getTime())) return null;
  return new Date(start.getTime() + getSessionDurationMs(name));
}

// How long past its estimated end a session that OpenF1 reports as
// started but not finished stays "live". Covers red-flag overruns and
// OpenF1 publishing the flag a few minutes late. A session that never gets
// a chequered flag (cancelled, or the feed is down) shows completed after this.
const OVERRUN_GRACE_MS = 2 * 60 * 60 * 1000;

// `real` is this session's entry from /api/session-status, if there is one:
// { checked, endedAt }. With a real signal the badge follows what actually
// happened on track. Without one, it falls back to start + typical duration.
export function getSessionState(name, startTime, now = new Date(), real = null) {
  if (!startTime) return 'future';
  const start = startTime instanceof Date ? startTime : new Date(startTime);
  if (Number.isNaN(start.getTime())) return 'future';
  if (real?.endedAt) return 'completed';
  if (now < start) return 'future';

  const end = getSessionEndTime(start, name);
  if (real?.checked) {
    return now.getTime() > end.getTime() + OVERRUN_GRACE_MS ? 'completed' : 'live';
  }
  return now > end ? 'completed' : 'live';
}

const ergastStart = (s) => (s?.date ? new Date(`${s.date}T${s.time || '00:00:00Z'}`) : null);

// Start of an Ergast-shaped race's first session (null if none has a date).
export function getWeekendStart(race) {
  const starts = [race.FirstPractice, race.SprintQualifying, race.Qualifying, race]
    .map(ergastStart)
    .filter(Boolean);
  return starts.length ? new Date(Math.min(...starts.map(d => d.getTime()))) : null;
}

// Whether a race weekend is over. `realRace` is the Race entry from
// /api/session-status, so the weekend ends at the real chequered flag;
// without it, this falls back to the duration estimate.
export function isRaceOver(race, now = new Date(), realRace = null) {
  return getSessionState('Race', ergastStart(race), now, realRace) === 'completed';
}

// Note: this file intentionally no longer has a "which session/round is
// visible" helper. That decision now lives in /api/results/route.js and is
// driven by actual published data (Ergast qualifying.json/sprint.json/
// results.json, or an OpenF1 chequered-flag check for Sprint Qualifying -
// see lib/openf1.js) rather than a guessed session duration, since red
// flags and rain delays routinely push a session past its scheduled slot.
// The schedule page's "Live" badge uses the same idea through
// /api/session-status; the duration estimate above is only its fallback
// (and the event length used for calendar exports).

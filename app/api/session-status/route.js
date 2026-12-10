import { apiFetch } from '@/lib/apiFetch';
import { cachedRoute, okJson, HttpError, DAY } from '@/lib/cachedRoute';
import { fetchOpenF1SessionsForYear, matchOpenF1Session, fetchChequeredFlagEnd } from '@/lib/openf1';

// Real per-session status for one race weekend, for the schedule's
// "Live"/"Completed" badges. A session is reported as ended only when
// OpenF1 has its CHEQUERED flag, so a session that finishes early (a race
// that ends well inside its 3-hour cap) or runs late (red flags, rain)
// changes state when it actually ends, not on a fixed timer.
//
// Response: { sessions: { [displayName]: { checked: boolean, endedAt: ISO | null } } }
//  - checked: false -> OpenF1 couldn't be asked (no matching session or an
//    error); the client falls back to its duration estimate.
//  - checked: true, endedAt: null -> started but no chequered flag yet.

// Ergast field -> the display name RaceCard uses, plus the label lib/openf1
// matches OpenF1 session names against.
const SESSIONS = [
  ['FirstPractice', 'Free Practice 1', 'First Practice'],
  ['SecondPractice', 'Free Practice 2', 'Second Practice'],
  ['ThirdPractice', 'Free Practice 3', 'Third Practice'],
  ['SprintQualifying', 'Sprint Qualifying', 'Sprint Qualifying'],
  ['Sprint', 'Sprint', 'Sprint'],
  ['Qualifying', 'Qualifying', 'Qualifying'],
];

export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const year = searchParams.get('year');
  const round = searchParams.get('round');
  if (!/^\d{4}$/.test(year || '') || !/^\d{1,2}$/.test(round || '')) {
    return Response.json({ error: 'year and round are required' }, { status: 400 });
  }

  // A session can end any minute, so keep the CDN copy short.
  return cachedRoute(`session-status:${year}:${round}`, { sMaxAge: 30, swr: 60, browser: 15 }, async () => {
    const data = await okJson(
      await apiFetch(`https://api.jolpi.ca/ergast/f1/${year}/${round}.json`, { next: { revalidate: DAY } }),
      'race'
    );
    const race = data.MRData.RaceTable.Races?.[0];
    if (!race) throw new HttpError(404, 'Race not found');

    const now = Date.now();
    const started = [...SESSIONS, [null, 'Race', 'Race']]
      .map(([field, name, label]) => {
        const s = field ? race[field] : { date: race.date, time: race.time };
        return s?.date ? { name, label, date: s.date, time: s.time } : null;
      })
      .filter(s => s && new Date(`${s.date}T${s.time || '00:00:00Z'}`).getTime() <= now);

    const sessions = {};
    // Nothing has started yet: no need to call OpenF1 at all.
    if (started.length === 0) return { sessions };

    const openf1Sessions = await fetchOpenF1SessionsForYear(year, 3600);
    // Sequential on purpose: OpenF1 rate-limits bursts (see lib/openf1.js).
    for (const s of started) {
      const match = matchOpenF1Session(openf1Sessions, s.date, s.time, s.label);
      if (!match) {
        sessions[s.name] = { checked: false, endedAt: null };
        continue;
      }
      const endedAt = await fetchChequeredFlagEnd(match.session_key, 30);
      sessions[s.name] = { checked: true, endedAt: endedAt ? endedAt.toISOString() : null };
    }
    return { sessions };
  });
}

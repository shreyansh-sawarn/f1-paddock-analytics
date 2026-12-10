import { NextResponse } from 'next/server';
import { apiFetch } from '@/lib/apiFetch';
import { fetchOpenF1RaceResults, fetchOpenF1QualifyingResults } from '@/lib/openf1';

export const dynamic = 'force-dynamic';

// revalidateSecs === 0 means "don't cache at all" - used while a weekend is
// still in progress, where a cached empty response would hide a session that
// has since finished.
const cacheOptions = (revalidateSecs) =>
  revalidateSecs === 0 ? { cache: 'no-store' } : { next: { revalidate: revalidateSecs } };

async function fetchWithRetry(url, revalidateSecs, retries = 3, delay = 1000) {
  for (let i = 0; i < retries; i++) {
    try {
      const res = await apiFetch(url, cacheOptions(revalidateSecs));
      
      if (res.status === 429) {
        console.warn(`Rate limited (429) on ${url}. Retrying in ${delay}ms... (Attempt ${i + 1}/${retries})`);
        await new Promise(resolve => setTimeout(resolve, delay));
        delay *= 2; // Exponential backoff
        continue;
      }
      
      return res;
    } catch (err) {
      if (i === retries - 1) throw err;
      await new Promise(resolve => setTimeout(resolve, delay));
      delay *= 2;
    }
  }
}

export async function GET(request, { params }) {
  const { year, round } = await params;
  const currentYear = new Date().getFullYear();
  const isPastYear = parseInt(year, 10) < currentYear;
  // Current-season session results are only cached for a minute. They used
  // to be cached for a day, so opening a card on Friday (before Qualifying /
  // the Sprint had run) cached an empty qualifying.json / sprint.json, and
  // after those sessions finished the card still came back empty until the
  // cache expired or a later request picked up the background revalidation.
  // Once the race itself is classified the weekend is final and the
  // remaining (OpenF1) lookups below go back to long caching.
  const ergastRevalidateSecs = isPastYear ? 31536000 : 60; // 1 year for past seasons, 1 minute for current season

  try {
    // A jolpica 429 has a plain-text body, so never call .json() on a
    // non-OK response - that threw and failed the whole request.
    const readJson = async (res) => (res?.ok ? res.json() : null);
    const [resultsJson, qualJson, sprintJson] = await Promise.all([
      fetchWithRetry(`https://api.jolpi.ca/ergast/f1/${year}/${round}/results.json`, ergastRevalidateSecs).then(readJson),
      fetchWithRetry(`https://api.jolpi.ca/ergast/f1/${year}/${round}/qualifying.json`, ergastRevalidateSecs).then(readJson),
      fetchWithRetry(`https://api.jolpi.ca/ergast/f1/${year}/${round}/sprint.json`, ergastRevalidateSecs).then(readJson)
    ]);
    
    let race = resultsJson?.MRData?.RaceTable?.Races?.[0];
    const weekendComplete = (race?.Results?.length || 0) > 0;
    // OpenF1 Sprint Qualifying laps/drivers would otherwise get cached empty
    // (or partial) for a day if fetched before that session finished.
    const revalidateSecs = isPastYear ? 31536000 : weekendComplete ? 86400 : 0;
    
    // Fallback: If race hasn't happened, fetch schedule to get the exact date
    if (!race) {
      const schedJson = await fetchWithRetry(`https://api.jolpi.ca/ergast/f1/${year}/${round}.json`, 86400).then(readJson);
      race = schedJson?.MRData?.RaceTable?.Races?.[0];
    }

    let results = race?.Results || [];
    let qualifying = qualJson?.MRData?.RaceTable?.Races?.[0]?.QualifyingResults || [];
    let sprint = sprintJson?.MRData?.RaceTable?.Races?.[0]?.SprintResults || [];

    const openf1Revalidate = revalidateSecs === 0 ? 60 : revalidateSecs;
    // Ergast Driver/Constructor objects for naming OpenF1 results: this
    // round's qualifying if published, else the season's latest race.
    // Fetched at most once, and only if an OpenF1 lookup needs it.
    let ergastEntries = qualifying.length ? qualifying : null;
    const getErgastEntries = async () => {
      if (!ergastEntries) {
        const lastJson = await fetchWithRetry(`https://api.jolpi.ca/ergast/f1/${year}/last/results.json`, 3600).then(readJson);
        ergastEntries = lastJson?.MRData?.RaceTable?.Races?.[0]?.Results || [];
      }
      return ergastEntries;
    };

    // --- OpenF1 Sprint Qualifying Integration ---
    // Ergast never publishes Sprint Qualifying, so OpenF1 is the only
    // source. Prefer its official classification (correct knockout order,
    // SQ1/SQ2/SQ3 times); only if that isn't available, fall back to
    // ranking each driver's single best lap.
    let sprintQualifying = [];
    if (race && race.date) {
      const raceDate = new Date(race.date);
      
      const openF1SessionsRes = await fetchWithRetry(
        `https://api.openf1.org/v1/sessions?year=${year}&session_name=Sprint%20Qualifying`,
        revalidateSecs
      );
      
      if (openF1SessionsRes && openF1SessionsRes.ok) {
        const openF1Sessions = await openF1SessionsRes.json();
        
        // Find a Sprint Quali session that happened within 5 days of the main race
        const targetSession = openF1Sessions.find(s => {
           const sDate = new Date(s.date_start);
           const diffTime = Math.abs(raceDate - sDate);
           const diffDays = diffTime / (1000 * 60 * 60 * 24);
           return diffDays <= 5;
        });

        if (targetSession) {
          sprintQualifying = await fetchOpenF1QualifyingResults(
            targetSession.session_key,
            await getErgastEntries(),
            openf1Revalidate,
            { provisional: false }
          );
        }

        if (targetSession && !sprintQualifying.length) {
          const [driversRes, lapsRes] = await Promise.all([
            fetchWithRetry(`https://api.openf1.org/v1/drivers?session_key=${targetSession.session_key}`, revalidateSecs),
            fetchWithRetry(`https://api.openf1.org/v1/laps?session_key=${targetSession.session_key}`, revalidateSecs)
          ]);

          if (driversRes && lapsRes && driversRes.ok && lapsRes.ok) {
            const driversData = await driversRes.json();
            const lapsData = await lapsRes.json();

            const bestLaps = {};
            lapsData.forEach(lap => {
              if (lap.lap_duration) {
                if (!bestLaps[lap.driver_number] || lap.lap_duration < bestLaps[lap.driver_number]) {
                  bestLaps[lap.driver_number] = lap.lap_duration;
                }
              }
            });

            const formatLapTime = (seconds) => {
              if (!seconds) return '-';
              const m = Math.floor(seconds / 60);
              const s = (seconds % 60).toFixed(3).padStart(6, '0');
              return `${m}:${s}`;
            };

            const driversWithLaps = driversData.map(driver => ({
                 driverObj: driver,
                 bestLap: bestLaps[driver.driver_number] || 99999,
                 formattedLap: formatLapTime(bestLaps[driver.driver_number])
            }));

            driversWithLaps.sort((a, b) => a.bestLap - b.bestLap);

            sprintQualifying = driversWithLaps.map((d, index) => {
               const pos = d.bestLap === 99999 ? "NC" : index + 1;
               return {
                 position: pos === "NC" ? 99 : pos,
                 positionText: pos.toString(),
                 Driver: {
                   givenName: d.driverObj.first_name,
                   familyName: d.driverObj.last_name
                 },
                 Constructor: {
                   name: d.driverObj.team_name
                 },
                 status: pos === "NC" ? "No Time" : "Finished",
                 Q1: d.formattedLap
               };
            });
          }
        }
      }
    }

    let openf1Sessions = [];
    let openf1SessionKey = null;
    if (race && race.date) {
      const raceDate = new Date(race.date);
      try {
        const openF1SessionsRes = await fetchWithRetry(
          `https://api.openf1.org/v1/sessions?year=${year}`,
          revalidateSecs
        );
        if (openF1SessionsRes && openF1SessionsRes.ok) {
          const allSessions = await openF1SessionsRes.json();
          const weekendSessions = allSessions.filter(s => {
             const sDate = new Date(s.date_start);
             const diffTime = Math.abs(raceDate - sDate);
             const diffDays = diffTime / (1000 * 60 * 60 * 24);
             return diffDays <= 4;
          });
          
          openf1Sessions = weekendSessions.map(s => ({
            name: s.session_name,
            key: s.session_key
          }));

          const qualifyingSession = weekendSessions.find(s => s.session_name === 'Qualifying');
          const mainRace = weekendSessions.find(s => s.session_name === 'Race');

          // Sessions that have finished but that jolpica hasn't published
          // yet (it often lags a day or more) - fall back to OpenF1's
          // provisional classification, same as /api/results does.
          const sprintSession = weekendSessions.find(s => s.session_name === 'Sprint');
          const needsFallback = (!results.length && mainRace) || (!qualifying.length && qualifyingSession) || (!sprint.length && sprintSession);
          if (needsFallback) {
            const ergastEntries = await getErgastEntries();
            // One session at a time to stay under OpenF1's rate limit.
            if (!sprint.length && sprintSession) {
              sprint = await fetchOpenF1RaceResults(sprintSession.session_key, ergastEntries, openf1Revalidate);
            }
            if (!qualifying.length && qualifyingSession) {
              qualifying = await fetchOpenF1QualifyingResults(qualifyingSession.session_key, ergastEntries, openf1Revalidate);
            }
            if (!results.length && mainRace) {
              results = await fetchOpenF1RaceResults(mainRace.session_key, ergastEntries, openf1Revalidate);
            }
          }
          if (qualifyingSession) {
            openf1SessionKey = qualifyingSession.session_key;
          } else if (mainRace) {
            openf1SessionKey = mainRace.session_key;
          } else if (weekendSessions.length > 0) {
            openf1SessionKey = weekendSessions[0].session_key;
          }
        }
      } catch (err) {
        console.error('Failed to resolve OpenF1 weekend sessions:', err);
      }
    }

    // Only let the CDN hold a finished weekend (past season, or classified
    // race): a live weekend must stay fresh, and a partial response must
    // never be pinned in front of everyone.
    const settled = (isPastYear || weekendComplete) && results.length > 0;
    return NextResponse.json({
      results,
      qualifying,
      sprint,
      sprintQualifying,
      openf1SessionKey,
      openf1Sessions
    }, {
      headers: {
        'Cache-Control': settled
          ? `public, max-age=60, s-maxage=${isPastYear ? 604800 : 86400}, stale-while-revalidate=2592000`
          : 'no-store',
      },
    });

  } catch (error) {
    console.error(`Error fetching sessions for season ${year} round ${round}:`, error);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500, headers: { 'Cache-Control': 'no-store' } });
  }
}

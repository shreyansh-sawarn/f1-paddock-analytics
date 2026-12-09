import { apiFetch } from '@/lib/apiFetch';
import { cachedRoute, okJson, HttpError, DAY, WEEK } from '@/lib/cachedRoute';

export async function GET() {
  return cachedRoute('schedule', { sMaxAge: DAY, swr: WEEK }, async () => {
    // 1. Fetch current season's schedule
    const data = await okJson(
      await apiFetch('https://api.jolpi.ca/ergast/f1/current.json', { next: { revalidate: DAY } }),
      'schedule'
    );

    const races = data.MRData.RaceTable.Races;
    if (!races || races.length === 0) throw new HttpError(404, 'No schedule found');

    // 2. Check if the season is completely over
    const lastRace = races[races.length - 1];
    const lastRaceDate = new Date(`${lastRace.date}T${lastRace.time || '00:00:00Z'}`);

    // 3. If the current date is past the last race, attempt to fetch the next season
    if (new Date() > lastRaceDate) {
      const nextYear = parseInt(data.MRData.RaceTable.season, 10) + 1;
      const nextRes = await apiFetch(`https://api.jolpi.ca/ergast/f1/${nextYear}.json`, { next: { revalidate: DAY } });
      if (nextRes.ok) {
        const nextRaces = (await nextRes.json()).MRData.RaceTable.Races;
        if (nextRaces && nextRaces.length > 0) return nextRaces;
      }
    }

    // 4. Otherwise, return current season
    return races;
  });
}

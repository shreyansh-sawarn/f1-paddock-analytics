import { apiFetch } from '@/lib/apiFetch';
import { cachedRoute, okJson, DAY, WEEK } from '@/lib/cachedRoute';

export async function GET(request, { params }) {
  const { year } = await params;
  const currentYear = new Date().getFullYear();
  const isPastYear = parseInt(year, 10) < currentYear;
  const revalidateSecs = isPastYear ? 31536000 : 86400; // 1 year for past seasons, 1 day for current season

  return cachedRoute(`archive:${year}`, isPastYear ? { sMaxAge: WEEK, swr: 30 * DAY } : { sMaxAge: 3600, swr: DAY }, async () => {
    async function fetchAllResults(year) {
      const firstRes = await apiFetch(`https://api.jolpi.ca/ergast/f1/${year}/results.json?limit=100&offset=0`, { next: { revalidate: revalidateSecs } });
      const firstData = await okJson(firstRes, 'results');
      const total = parseInt(firstData.MRData.total) || 0;
      
      let allRaces = [...(firstData.MRData.RaceTable.Races || [])];
      
      if (total > 100) {
        const fetches = [];
        for (let offset = 100; offset < total; offset += 100) {
          fetches.push(apiFetch(`https://api.jolpi.ca/ergast/f1/${year}/results.json?limit=100&offset=${offset}`, { next: { revalidate: revalidateSecs } }).then(r => okJson(r, 'results')));
        }
        const restData = await Promise.all(fetches);
        
        restData.forEach(data => {
          const races = data.MRData?.RaceTable?.Races || [];
          races.forEach(race => {
            const existingRace = allRaces.find(r => r.round === race.round);
            if (existingRace) {
              existingRace.Results.push(...race.Results);
            } else {
              allRaces.push(race);
            }
          });
        });
      }
      return allRaces;
    }

    const [wdcRes, wccRes, resultsData] = await Promise.all([
      apiFetch(`https://api.jolpi.ca/ergast/f1/${year}/driverStandings/1.json`, { next: { revalidate: revalidateSecs } }),
      apiFetch(`https://api.jolpi.ca/ergast/f1/${year}/constructorStandings/1.json`, { next: { revalidate: revalidateSecs } }),
      fetchAllResults(year)
    ]);

    const wdcData = await okJson(wdcRes, 'driverStandings');
    const wccData = await okJson(wccRes, 'constructorStandings');

    const driverStandings = wdcData?.MRData?.StandingsTable?.StandingsLists?.[0]?.DriverStandings?.[0];
    const constructorStandings = wccData?.MRData?.StandingsTable?.StandingsLists?.[0]?.ConstructorStandings?.[0];
    
    let wdc = null;
    if (driverStandings) {
      wdc = {
        driver: `${driverStandings.Driver.givenName} ${driverStandings.Driver.familyName}`,
        points: driverStandings.points,
        constructor: driverStandings.Constructors[0]?.name,
        constructorId: driverStandings.Constructors[0]?.constructorId || null
      };
    }

    let wcc = null;
    if (constructorStandings) {
      wcc = {
        name: constructorStandings.Constructor.name,
        constructorId: constructorStandings.Constructor.constructorId || null,
        points: constructorStandings.points
      };
    }

    let races = resultsData || [];
    
    // If results are missing (future races or incomplete data), fallback to schedule
    if (races.length === 0) {
      const fallbackRes = await apiFetch(`https://api.jolpi.ca/ergast/f1/${year}.json?limit=100`, { next: { revalidate: revalidateSecs } });
      if (fallbackRes.ok) {
        const fallbackData = await fallbackRes.json();
        races = fallbackData?.MRData?.RaceTable?.Races || [];
      }
    }

    return { year, wdc, wcc, races };
  });
}

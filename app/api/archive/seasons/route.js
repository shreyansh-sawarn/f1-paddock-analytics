import { apiFetch } from '@/lib/apiFetch';
import { cachedRoute, okJson, HttpError, DAY, WEEK } from '@/lib/cachedRoute';

export async function GET() {
  return cachedRoute('archive-seasons', { sMaxAge: DAY, swr: WEEK }, async () => {
    const data = await okJson(
      await apiFetch('https://api.jolpi.ca/ergast/f1/seasons.json?limit=100', { next: { revalidate: DAY } }),
      'seasons'
    );
    if (!data.MRData?.SeasonTable) throw new HttpError(502, 'Failed to fetch seasons');

    // Newest first, without the current year
    const currentYear = new Date().getFullYear().toString();
    return data.MRData.SeasonTable.Seasons.map(s => s.season).reverse().filter(s => s !== currentYear);
  });
}

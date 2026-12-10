import { apiFetch } from '@/lib/apiFetch';

// Jolpica publishes a new season's calendar late, sometimes weeks after F1
// announces it. OpenF1 usually has it sooner, so build an Ergast-shaped
// schedule from its meetings + sessions as a fallback. Only used when Jolpica
// has no races for the season yet.

// OpenF1 `circuit_short_name` -> Ergast `circuitId` (keys of lib/circuitData.js).
const CIRCUIT_IDS = {
  'Sakhir': 'bahrain',
  'Jeddah': 'jeddah',
  'Melbourne': 'albert_park',
  'Suzuka': 'suzuka',
  'Shanghai': 'shanghai',
  'Miami': 'miami',
  'Imola': 'imola',
  'Monte Carlo': 'monaco',
  'Montreal': 'villeneuve',
  'Catalunya': 'catalunya',
  'Spielberg': 'red_bull_ring',
  'Silverstone': 'silverstone',
  'Hungaroring': 'hungaroring',
  'Spa-Francorchamps': 'spa',
  'Zandvoort': 'zandvoort',
  'Monza': 'monza',
  'Madring': 'madring',
  'Baku': 'baku',
  'Singapore': 'marina_bay',
  'Austin': 'americas',
  'Mexico City': 'rodriguez',
  'Interlagos': 'interlagos',
  'Las Vegas': 'vegas',
  'Lusail': 'losail',
  'Yas Marina Circuit': 'yas_marina',
  'Istanbul': 'istanbul',
  'Algarve International Circuit': 'portimao',
};

const SESSION_KEYS = {
  'Practice 1': 'FirstPractice',
  'Practice 2': 'SecondPractice',
  'Practice 3': 'ThirdPractice',
  'Sprint Qualifying': 'SprintQualifying',
  'Sprint': 'Sprint',
  'Qualifying': 'Qualifying',
  'Race': 'Race',
};

const toErgastTime = (iso) => {
  const d = new Date(iso);
  return { date: d.toISOString().slice(0, 10), time: `${d.toISOString().slice(11, 19)}Z` };
};

async function getJson(url, revalidate) {
  const res = await apiFetch(url, { next: { revalidate } });
  if (!res.ok) throw new Error(`${url} responded ${res.status}`);
  return res.json();
}

export async function fetchOpenF1Schedule(year, revalidate = 21600) {
  const [meetings, sessions, circuitsData] = await Promise.all([
    getJson(`https://api.openf1.org/v1/meetings?year=${year}`, revalidate),
    getJson(`https://api.openf1.org/v1/sessions?year=${year}`, revalidate),
    getJson('https://api.jolpi.ca/ergast/f1/circuits.json?limit=100', 86400),
  ]);
  const circuits = Object.fromEntries(
    (circuitsData.MRData?.CircuitTable?.Circuits || []).map(c => [c.circuitId, c])
  );

  const weekends = meetings
    .filter(m => !m.is_cancelled && !/testing/i.test(m.meeting_name))
    .sort((a, b) => new Date(a.date_start) - new Date(b.date_start));

  const races = [];
  for (const meeting of weekends) {
    const circuitId = CIRCUIT_IDS[meeting.circuit_short_name];
    const circuit = circuits[circuitId];
    if (!circuitId || !circuit) {
      console.warn(`[schedule] No circuit mapping for OpenF1 "${meeting.circuit_short_name}", skipping ${meeting.meeting_name}`);
      continue;
    }

    const byName = {};
    sessions
      .filter(s => s.meeting_key === meeting.meeting_key && SESSION_KEYS[s.session_name])
      .forEach(s => { byName[SESSION_KEYS[s.session_name]] = toErgastTime(s.date_start); });
    if (!byName.Race) continue; // can't place a race weekend without its race time

    const { Race, ...rest } = byName;
    races.push({
      season: String(year),
      round: String(races.length + 1),
      url: '',
      raceName: meeting.meeting_name,
      Circuit: {
        circuitId,
        url: circuit.url,
        circuitName: circuit.circuitName,
        Location: circuit.Location,
      },
      ...Race,
      ...rest,
    });
  }
  return races;
}

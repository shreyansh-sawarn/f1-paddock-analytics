"use client";
import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import RaceCard from '@/components/RaceCard';
import WorldClock from '@/components/WorldClock';
import { circuitData } from '@/lib/circuitData';
import styles from './page.module.css';
import { fetchJson } from '@/lib/clientCache';
import { getWeekendStart, isRaceOver } from '@/lib/sessionUtils';

export default function Home() {
  const [schedule, setSchedule] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [now, setNow] = useState(() => new Date());
  // Real session status for the next race's weekend (see /api/session-status).
  const [status, setStatus] = useState({ round: null, sessions: {} });

  useEffect(() => {
    async function fetchSchedule() {
      try {
        const data = await fetchJson('/api/schedule', 60 * 60 * 1000);
        setSchedule(data);
      } catch (err) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    }
    fetchSchedule();
  }, []);

  // Re-evaluate once a minute so a finished race drops off without a reload.
  useEffect(() => {
    const interval = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(interval);
  }, []);

  const statusFor = (race) => (status.round === race.round ? status.sessions : {});
  const upcomingRaces = schedule.filter(race => !isRaceOver(race, now, statusFor(race).Race));
  const nextRace = upcomingRaces[0] || null;

  // While the next race's weekend is under way, poll for each session's real
  // status. Once its race gets the chequered flag it leaves upcomingRaces,
  // nextRace becomes the following round, and this effect moves on with it.
  useEffect(() => {
    if (!nextRace?.season || !nextRace.round) return;
    const weekendStart = getWeekendStart(nextRace);
    let cancelled = false;
    const poll = async () => {
      if (!weekendStart || Date.now() < weekendStart.getTime()) return;
      try {
        const res = await fetch(`/api/session-status?year=${nextRace.season}&round=${nextRace.round}`);
        if (!res.ok) return;
        const { sessions } = await res.json();
        if (!cancelled && sessions) setStatus({ round: nextRace.round, sessions });
      } catch {} // keep the last status; the duration estimate covers gaps
    };
    poll();
    const interval = setInterval(poll, 60000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [nextRace]);

  if (loading) {
    return <div className={styles.loading}>Loading F1 Schedule...</div>;
  }

  if (error) {
    return <div className={styles.error}>Error: {error}</div>;
  }

  const nextRaceIndex = upcomingRaces.length > 0 ? 0 : -1;
  const nextRaceTimezone = nextRace ? (circuitData[nextRace.Circuit.circuitId]?.timezone || 'UTC') : null;
  const nextRaceName = nextRace ? nextRace.Circuit.circuitName : null;

  return (
    <div className={styles.container}>
      <header className={styles.header}>
        <div className={styles.headerText}>
          <h1 className={styles.title}>Formula 1 Schedule</h1>
          <p className={styles.subtitle}>Real-time updates dynamically converted to your timezone.</p>
        </div>
        
        {/* World Clock Widget */}
        {nextRaceTimezone && (
          <WorldClock 
            trackTimezone={nextRaceTimezone} 
            trackName={nextRaceName} 
          />
        )}
      </header>
      
      <div className="race-list">
        {upcomingRaces.length === 0 ? (
          <div className={styles.noRaces}>No upcoming races found.</div>
        ) : (
          upcomingRaces.map((race, idx) => (
            <RaceCard 
              key={race.round} 
              race={race} 
              isNext={idx === nextRaceIndex} 
              realStatus={statusFor(race)}
            />
          ))
        )}
      </div>
    </div>
  );
}

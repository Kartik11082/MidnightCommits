import { useState } from 'react';
import { useStats } from './api';
import { useLiveEvents } from './live';
import { Activity } from './questions/Activity';
import { Fixes } from './questions/Fixes';
import { Lateness } from './questions/Lateness';
import { LiveGlobe } from './questions/LiveGlobe';
import { NightShare } from './questions/NightShare';
import { Places } from './questions/Places';
import { WorkingHours } from './questions/WorkingHours';
import * as sampleData from './sampleData';
import './App.css';

const WINDOWS = [
  { hours: 24, label: '24 hours', phrase: 'the last 24 hours' },
  { hours: 168, label: '7 days', phrase: 'the last 7 days' },
];

// Open the page with ?sample to see it with made-up data, without the
// pipeline running.
const SAMPLE = new URLSearchParams(window.location.search).has('sample');
const SAMPLE_STATS = {
  status: 'ready',
  data: { ...sampleData, leaderboard: sampleData.cities.slice(0, 5), places: sampleData.cities },
};

export default function App() {
  const [windowHours, setWindowHours] = useState(24);
  const windowLabel = WINDOWS.find((w) => w.hours === windowHours).phrase;

  const liveStats = useStats(SAMPLE ? null : windowHours);
  const { status, data } = SAMPLE ? SAMPLE_STATS : liveStats;
  const live = useLiveEvents({
    sample: SAMPLE,
    sampleHours: sampleData.localHours,
    sampleCities: sampleData.cities,
  });

  return (
    <>
      <header className="masthead">
        <div className="page masthead-inner">
          <p className="wordmark">Midnight Commits</p>
          <p className="sample-note">{SAMPLE ? 'Sample data, not live' : ''}</p>
          <fieldset className="window-switch">
            <legend className="visually-hidden">Time window</legend>
            {WINDOWS.map((w) => (
              <label key={w.hours}>
                <input
                  type="radio"
                  name="window"
                  value={w.hours}
                  checked={windowHours === w.hours}
                  onChange={() => setWindowHours(w.hours)}
                />
                <span>{w.label}</span>
              </label>
            ))}
          </fieldset>
        </div>
      </header>

      {/* The board: wide panels on their own, smaller ones paired in a row. */}
      <main className="page board">
        <LiveGlobe
          status={status}
          places={data?.places}
          types={data?.eventTypes}
          leaderboard={data?.leaderboard}
          live={live}
          windowLabel={windowLabel}
        />
        <WorkingHours status={status} hours={data?.localHours} ticks={live.ticks} windowLabel={windowLabel} />
        <div className="board-row">
          <NightShare status={status} types={data?.eventTypes} windowLabel={windowLabel} />
          <Fixes status={status} byDaylight={data?.fixesByDaylight} windowLabel={windowLabel} />
        </div>
        <div className="board-row">
          <Places status={status} leaderboard={data?.leaderboard} windowLabel={windowLabel} />
          <Activity status={status} types={data?.eventTypes} windowLabel={windowLabel} />
        </div>
        <Lateness status={status} freshness={data?.freshness} />
      </main>

      <footer className="page footer">
        <p>
          Midnight Commits streams GitHub’s public events through Kafka, works out each
          developer’s local time and whether the sun was up, and stores the history in
          TimescaleDB. It sees a sample of public activity, not all of GitHub.
        </p>
        <a href="https://github.com/Kartik11082/MidnightCommits">Source on GitHub</a>
      </footer>
    </>
  );
}

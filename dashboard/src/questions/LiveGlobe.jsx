import { formatNumber, formatPercent, plainEventName } from '../format';
import { Globe } from '../Globe';
import { Method } from './Question';

const FEED_LENGTH = 6;
// /stats/places returns at most this many places (LIMIT in api.py), so a
// full answer means "at least this many".
const PLACES_LIMIT = 500;

// The first viewport: where developers are active, on a turning globe, with
// the live count, a few window totals and the latest events beside it.
export function LiveGlobe({ status, places, types, leaderboard, live, windowLabel }) {
  const ready = status === 'ready';
  const total = types?.reduce((sum, t) => sum + t.events, 0) ?? 0;
  const located = types?.reduce((sum, t) => sum + t.located, 0) ?? 0;
  const feed = live.located.slice(-FEED_LENGTH).reverse();

  const label = ready && places?.length
    ? `Globe of ${formatNumber(places.length)} places with developer activity in ${windowLabel}, busiest ${
        leaderboard?.[0]?.city ?? places[0].city
      }. The shaded side is where it is night now.`
    : 'Globe with the night side shaded.';

  return (
    <section className="question hero" aria-labelledby="live-globe">
      <div className="live-head">
        <h1 id="live-globe">Who’s coding right now?</h1>
        <LiveCount live={live} />
      </div>

      <div className="hero-layout">
        <Globe places={ready ? places : null} located={live.located} label={label} />

        <div className="hero-side">
          <dl className="hero-stats">
            <div>
              <dt>Events in {windowLabel}</dt>
              <dd>{ready ? formatNumber(total) : '–'}</dd>
            </div>
            <div>
              <dt>With a known place</dt>
              <dd>{ready ? formatPercent(located, total) : '–'}</dd>
            </div>
            <div>
              <dt>Places on the globe</dt>
              <dd>{ready ? formatPlaceCount(places?.length ?? 0) : '–'}</dd>
            </div>
            <div>
              <dt>Busiest city</dt>
              <dd>{ready ? (leaderboard?.[0]?.city ?? '–') : '–'}</dd>
            </div>
          </dl>

          <h2 className="feed-title">Latest events</h2>
          {feed.length ? (
            <ol className="feed">
              {feed.map((e) => (
                <li key={e.id}>
                  <span className="feed-what">{plainEventName(e.type)}</span>
                  <span className="feed-where">
                    {e.place}
                    {e.hour !== null && <>, {formatClock(e.hour)} local</>}
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="feed-empty">Waiting for events with a known place…</p>
          )}
        </div>
      </div>

      <p className="note">
        Dots are places where developers were active in {windowLabel}; a dot’s area grows with
        its event count, and a hollow ring means only the country is known. The shaded half is
        where it is night now. Coral pulses are new events that happened within the last 15 minutes (GitHub’s feed runs about 5 minutes behind).
        Only events whose author’s location could be matched appear.
      </p>
      <Method
        text="Every minute a poller reads GitHub’s public event feed into Kafka. A stream processor looks up each author’s profile, matches its free-text location against an offline list of world cities, and passes the event on to this page over a WebSocket. Dots count the stored events per place in the window; pulses are streamed events that happened less than 15 minutes ago."
        source="GitHub feed → Kafka → enricher → /ws (pulses) · events table → GROUP BY place (dots)"
      />
    </section>
  );
}

// The count of events that happened in the last minute, or the stream's
// state when it isn't connected. The coral dot shows only while live.
function LiveCount({ live }) {
  if (live.status === 'connecting' || live.status === 'offline') {
    return (
      <p className="live-count">
        {live.status === 'connecting' ? 'Connecting to the live stream…' : 'Live stream offline, retrying…'}
      </p>
    );
  }
  return (
    <p className="live-count">
      <span className="live-dot" aria-hidden="true" />
      <strong>{formatNumber(live.perMinute)}</strong> new events in the last minute
    </p>
  );
}

const formatPlaceCount = (n) => (n >= PLACES_LIMIT ? `${formatNumber(n)}+` : formatNumber(n));

// 14.5 -> "14:30"
function formatClock(hour) {
  const h = Math.floor(hour) % 24;
  const m = Math.floor((hour % 1) * 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

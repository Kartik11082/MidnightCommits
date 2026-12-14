import { formatHour, formatNumber, formatPercent } from '../format';
import { pendingReason } from '../pending';
import { Pending, Question } from './Question';

const QUESTION = 'What time do developers actually work?';

// Activity per local hour, split into day and night, beside a table of the
// high and low points. Each live event lands as a coral mark on the bar of
// its author's local hour, at the minute it happened.
export function WorkingHours({ status, hours, ticks, windowLabel }) {
  const reason = pendingReason(status, !hours?.length);
  if (reason) return <Pending id="working-hours" question={QUESTION} reason={reason} />;

  const max = Math.max(...hours.map((h) => h.count));
  const total = hours.reduce((sum, h) => sum + h.count, 0);
  const afterSix = hours.filter((h) => h.hour >= 18).reduce((sum, h) => sum + h.count, 0);
  const high = hours.reduce((a, b) => (b.count > a.count ? b : a));
  const low = hours.reduce((a, b) => (b.count < a.count ? b : a));

  return (
    <Question
      id="working-hours"
      question={QUESTION}
      answer={
        <>
          Busiest at <strong>{formatHour(high.hour)}</strong> local time, quietest at{' '}
          <strong>{formatHour(low.hour)}</strong>.
        </>
      }
      note={`Events with a known location, in ${windowLabel}. Coral marks are new events landing at their author’s local time.`}
      method={{
        text: 'Each event’s UTC timestamp is converted to the time zone of the matched place, so 14:00 means 2 pm where the developer is. The bars add up hourly counts that TimescaleDB keeps pre-computed, split by whether the sun was up.',
        source: 'events → activity_hourly (continuous aggregate) → SUM(events) by local_hour, day_night',
      }}
    >
      <div className="hours-layout">
        <div className="hour-bars" role="img" aria-label={`Events per local hour, highest at ${formatHour(high.hour)}.`}>
          {hours.map((h) => (
            <div key={h.hour} className="hour-col">
              <div className="hour-stack" style={{ height: `${(h.count / max) * 100}%` }}>
                <div className="hour-day" style={{ flexGrow: h.count - h.night }} />
                <div className="hour-night" style={{ flexGrow: h.night }} />
                {ticks
                  .filter((t) => Math.floor(t.hour) === h.hour)
                  .map((t) => (
                    <span key={t.id} className="hour-tick" style={{ left: `${(t.hour % 1) * 100}%` }} />
                  ))}
              </div>
              <span className="hour-label" aria-hidden="true">
                {h.hour % 6 === 0 ? formatHour(h.hour) : ''}
              </span>
            </div>
          ))}
        </div>

        <dl className="tide-table">
          <div>
            <dt>High</dt>
            <dd>
              {formatHour(high.hour)} <span>{formatNumber(high.count)} events</span>
            </dd>
          </div>
          <div>
            <dt>Low</dt>
            <dd>
              {formatHour(low.hour)} <span>{formatNumber(low.count)} events</span>
            </dd>
          </div>
          <div>
            <dt>After 18:00</dt>
            <dd>
              {formatPercent(afterSix, total)} <span>of the day’s activity</span>
            </dd>
          </div>
          <div className="legend">
            <span className="swatch day" /> Day <span className="swatch night" /> Night
          </div>
        </dl>
      </div>
    </Question>
  );
}

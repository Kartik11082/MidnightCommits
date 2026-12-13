import { formatHour, formatNumber, formatPercent } from '../format';
import { pendingReason } from '../pending';
import { Pending, Question } from './Question';

const QUESTION = 'What time do developers actually work?';

// Question 3: activity per local hour, split into day and night, beside a
// tide table of the high and low points.
export function WorkingHours({ status, hours, windowLabel }) {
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
      note={`Local hour of each event with a known location, in ${windowLabel}.`}
    >
      <div className="hours-layout">
        <div className="hour-bars" role="img" aria-label={`Events per local hour, highest at ${formatHour(high.hour)}.`}>
          {hours.map((h) => (
            <div key={h.hour} className="hour-col">
              <div className="hour-stack" style={{ height: `${(h.count / max) * 100}%` }}>
                <div className="hour-day" style={{ flexGrow: h.count - h.night }} />
                <div className="hour-night" style={{ flexGrow: h.night }} />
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

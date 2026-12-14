import { formatNumber, formatPercent } from '../format';
import { pendingReason } from '../pending';
import { Pending, Question } from './Question';

const QUESTION = 'Does the world code after dark?';

// Question 2: what share of located activity happened at night.
export function NightShare({ status, types, windowLabel }) {
  const located = types?.reduce((sum, t) => sum + t.located, 0) ?? 0;
  const night = types?.reduce((sum, t) => sum + t.night, 0) ?? 0;

  const reason = pendingReason(status, located === 0);
  if (reason) return <Pending id="night-share" question={QUESTION} reason={reason} />;

  const nightShare = night / located;
  return (
    <Question
      id="night-share"
      question={QUESTION}
      answer={
        <>
          <strong>{formatPercent(night, located)}</strong> of activity happened after sunset where
          the developer lives.
        </>
      }
      note={`Based on ${formatNumber(located)} events with a known location in ${windowLabel}.`}
      method={{
        text: 'For every event, the sun’s height above the horizon is calculated for that moment at the developer’s location; below the horizon is night. The share is night events divided by all events with a known place.',
        source: 'sun elevation at enrich time → day_night → activity_hourly → SUM(night) / SUM(located)',
      }}
    >
      <div className="split-bar">
        <div className="split-day" style={{ flexGrow: 1 - nightShare }}>
          Day <span>{formatPercent(located - night, located)}</span>
        </div>
        <div className="split-night" style={{ flexGrow: nightShare }}>
          Night <span>{formatPercent(night, located)}</span>
        </div>
      </div>
    </Question>
  );
}

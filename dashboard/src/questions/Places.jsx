import { formatNumber } from '../format';
import { pendingReason } from '../pending';
import { Pending, Question } from './Question';

const QUESTION = 'Which cities are busiest?';

// The top five cities in the window (/stats/leaderboard). The globe at the
// top of the page maps every place.
export function Places({ status, leaderboard, windowLabel }) {
  const reason = pendingReason(status, !leaderboard?.length);
  if (reason) return <Pending id="places" question={QUESTION} reason={reason} />;

  const top = leaderboard.slice(0, 5);
  const others = top.slice(1, 3).map((c) => c.city);

  return (
    <Question
      id="places"
      question={QUESTION}
      answer={
        <>
          Most active: <strong>{top[0].city}</strong>
          {others.length ? `, then ${others.join(' and ')}.` : '.'}
        </>
      }
      note={`Events in ${windowLabel}; developers whose location matched only a country aren’t ranked.`}
      method={{
        text: 'A profile location like “Seattle, WA” is split into phrases and looked up in GeoNames, an offline list of world cities; when a name fits several cities, the most populous one wins. Cities are then ranked by their event count.',
        source: 'profile location → GeoNames match → activity_hourly → GROUP BY city ORDER BY count DESC LIMIT 5',
      }}
    >
      <ol className="ranking">
        {top.map((c) => (
          <li key={c.city}>
            <span className="ranking-name">{c.city}</span>
            <span className="ranking-bar" style={{ width: `${(c.count / top[0].count) * 100}%` }} />
            <span className="ranking-count">{formatNumber(c.count)}</span>
          </li>
        ))}
      </ol>
    </Question>
  );
}

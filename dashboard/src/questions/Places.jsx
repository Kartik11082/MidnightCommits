import { formatNumber } from '../format';
import { terminator } from '../geometry';
import { useWidth } from '../useWidth';
import { pendingReason } from '../pending';
import { Pending, Question } from './Question';

const QUESTION = 'Where is it happening?';

// The map shows latitudes 75°N to 60°S, where nearly all developers live.
const NORTH = 75;
const SOUTH = -60;

// Question 4: where activity comes from. The ranking is the top five cities
// in the window (/stats/leaderboard); the map plots located events seen
// since the page opened, because the leaderboard has no coordinates.
export function Places({ status, leaderboard, places, windowLabel }) {
  const reason = pendingReason(status, !leaderboard?.length);
  if (reason) return <Pending id="places" question={QUESTION} reason={reason} />;

  const top = leaderboard.slice(0, 5);
  const others = top.slice(1, 3).map((c) => c.city);
  const points = [...places].sort((a, b) => b.count - a.count);
  const labelled = top.map((c) => points.find((p) => p.city === c.city)).filter(Boolean);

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
      note={`Ranking: cities matched from developers’ public profile locations, in ${windowLabel}. Map: events seen since you opened this page. The shaded area is where it is night right now.`}
    >
      <div className="places-layout">
        <PlottingSheet cities={points} labelled={labelled} />
        <ol className="ranking">
          {top.map((c) => (
            <li key={c.city}>
              <span className="ranking-name">{c.city}</span>
              <span className="ranking-bar" style={{ width: `${(c.count / top[0].count) * 100}%` }} />
              <span className="ranking-count">{formatNumber(c.count)}</span>
            </li>
          ))}
        </ol>
      </div>
    </Question>
  );
}

// Put each city's label to the right of its point, or to the left if that
// would overlap a label already placed; skip it if both sides overlap (the
// ranking beside the map still names it).
function placeLabels(cities, x, y, radius) {
  const placed = [];
  const overlaps = (box) =>
    placed.some((p) => box.left < p.right && box.right > p.left && Math.abs(box.y - p.y) < 14);

  for (const c of cities) {
    const width = c.city.length * 7;
    const gap = radius(c.count) + 4;
    const right = { left: x(c.lon) + gap, right: x(c.lon) + gap + width, y: y(c.lat) };
    const left = { left: x(c.lon) - gap - width, right: x(c.lon) - gap, y: y(c.lat) };
    const box = !overlaps(right) ? right : !overlaps(left) ? left : null;
    if (box) {
      placed.push({
        ...box,
        city: c.city,
        x: box === right ? box.left : box.right,
        y: box.y + 4,
        anchor: box === right ? 'start' : 'end',
      });
    }
  }
  return placed;
}

function PlottingSheet({ cities, labelled }) {
  const [ref, width] = useWidth();
  const height = (width * (NORTH - SOUTH)) / 360;
  const x = (lon) => ((lon + 180) / 360) * width;
  const y = (lat) => ((NORTH - lat) / (NORTH - SOUTH)) * height;

  const max = cities[0]?.count ?? 1;
  const radius = (count) => 2 + Math.sqrt(count / max) * 9;

  const { points, darkPole } = terminator();
  const edge = darkPole === 'north' ? 0 : height;
  const night =
    points.map(([lon, lat], i) => `${i ? 'L' : 'M'}${x(lon)},${y(lat)}`).join(' ') +
    ` L${width},${edge} L0,${edge} Z`;

  return (
    <div ref={ref} className="sheet">
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label="Map of active cities with the night side shaded.">
          <rect width={width} height={height} className="sheet-ground" />
          <path d={night} className="sheet-night" />
          {[-150, -120, -90, -60, -30, 0, 30, 60, 90, 120, 150].map((lon) => (
            <line key={lon} x1={x(lon)} x2={x(lon)} y1={0} y2={height} className="graticule" />
          ))}
          {[60, 30, 0, -30].map((lat) => (
            <line key={lat} x1={0} x2={width} y1={y(lat)} y2={y(lat)} className={lat === 0 ? 'graticule equator' : 'graticule'} />
          ))}
          {cities.map((c) => (
            <circle key={c.city} cx={x(c.lon)} cy={y(c.lat)} r={radius(c.count)} className="sheet-city" />
          ))}
          {placeLabels(labelled, x, y, radius).map((label) => (
            <text key={label.city} x={label.x} y={label.y} textAnchor={label.anchor} className="sheet-label">
              {label.city}
            </text>
          ))}
        </svg>
      )}
    </div>
  );
}

// A smooth SVG path through [x, y] points (Catmull-Rom turned into Bezier
// curves), so the tide curve bends through every hour instead of zigzagging.
export function smoothPath(points) {
  let d = `M${points[0][0]},${points[0][1]}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] ?? points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] ?? p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${c1[0]},${c1[1]} ${c2[0]},${c2[1]} ${p2[0]},${p2[1]}`;
  }
  return d;
}

const toRadians = (deg) => (deg * Math.PI) / 180;
const toDegrees = (rad) => (rad * 180) / Math.PI;

// Where the sun is overhead right now (approximate, good to about a degree).
export function subsolarPoint(date = new Date()) {
  const utcHours = date.getUTCHours() + date.getUTCMinutes() / 60;
  const startOfYear = Date.UTC(date.getUTCFullYear(), 0, 0);
  const dayOfYear = Math.floor((date.getTime() - startOfYear) / 86400000);
  return {
    lat: 23.44 * Math.sin((2 * Math.PI * (dayOfYear - 81)) / 365),
    lon: 180 - utcHours * 15,
  };
}

// Points along the day/night line, one per degree of longitude, plus which
// pole is in darkness. Night is on that side of the line.
export function terminator(date = new Date()) {
  const sun = subsolarPoint(date);
  // Near an equinox the formula divides by ~0; nudge it off zero.
  const declination = Math.abs(sun.lat) < 0.1 ? 0.1 : sun.lat;
  const points = [];
  for (let lon = -180; lon <= 180; lon++) {
    const lat = toDegrees(
      Math.atan(-Math.cos(toRadians(lon - sun.lon)) / Math.tan(toRadians(declination))),
    );
    points.push([lon, lat]);
  }
  return { points, darkPole: declination > 0 ? 'south' : 'north' };
}

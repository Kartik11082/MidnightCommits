import { useEffect, useRef } from 'react';
import { geoCircle, geoDistance, geoGraticule10, geoOrthographic, geoPath } from 'd3-geo';
import { feature } from 'topojson-client';
import land110m from 'world-atlas/land-110m.json';
import { subsolarPoint } from './geometry';
import { useWidth } from './useWidth';

// Land outlines at 1:110m scale (world-atlas), decoded from TopoJSON once.
const LAND = feature(land110m, land110m.objects.land);
const GRATICULE = geoGraticule10();
const SPHERE = { type: 'Sphere' };

const MAX_SIZE = 560;
const DEGREES_PER_SECOND = 4; // one turn every 90 seconds
const TILT = 20; // centre the view on 20°N, where most developers live
const PULSE_MS = 3000;

// A slowly turning globe, drawn on a canvas:
//   - land, with the half of the Earth where it is night right now shaded
//   - one dot per place in the window, area by event count; a hollow ring
//     for country-only matches, which sit on the country's biggest city
//   - a coral pulse for each live event as it arrives
// The frame loop runs outside React: the angle lives in a variable, and the
// latest props are read from a ref, so React re-renders only when data changes.
export function Globe({ places, located, label }) {
  const [boxRef, width] = useWidth();
  const canvasRef = useRef(null);
  const dataRef = useRef({ places, located });
  const size = Math.min(width, MAX_SIZE);

  useEffect(() => {
    dataRef.current = { places, located };
  }, [places, located]);

  useEffect(() => {
    if (size === 0) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');

    // Draw at the screen's real pixel density so lines stay sharp.
    const dpr = window.devicePixelRatio || 1;
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    ctx.scale(dpr, dpr);

    const colors = readColors(canvas);
    const projection = geoOrthographic().fitExtent([[2, 2], [size - 2, size - 2]], SPHERE);
    const path = geoPath(projection, ctx);
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let centerLon = null;
    let night = null;
    let nightAt = 0;
    let lastFrame = performance.now();
    let frame;

    function draw(now) {
      const { places, located } = dataRef.current;

      // Start over the busiest place; then turn westward, as the Earth seen
      // from the sun's side appears to.
      if (centerLon === null) centerLon = places?.[0]?.lon ?? 0;
      else if (!still) centerLon -= ((now - lastFrame) / 1000) * DEGREES_PER_SECOND;
      lastFrame = now;
      projection.rotate([-centerLon, -TILT]);
      const center = [centerLon, TILT];

      // Night is the half of the Earth facing away from the sun: a 90° circle
      // around the point opposite the sun. The sun moves 0.25° a minute, so
      // recomputing it once a minute is plenty.
      if (Date.now() - nightAt > 60_000) {
        const sun = subsolarPoint();
        night = geoCircle().center([sun.lon + 180, -sun.lat]).radius(90)();
        nightAt = Date.now();
      }

      ctx.clearRect(0, 0, size, size);
      fill(SPHERE, colors.ocean);
      stroke(GRATICULE, colors.rule, 0.5);
      fill(LAND, colors.land);
      fill(night, 'rgb(0 0 0 / 0.45)');

      if (places?.length) drawPlaces(places, center);
      if (located?.length) drawPulses(located, center);

      stroke(SPHERE, colors.rule, 1);
      if (!still) frame = requestAnimationFrame(draw);
    }

    function drawPlaces(places, center) {
      const max = places[0].count;
      const maxRadius = size * 0.022;
      ctx.lineWidth = 1.25;
      for (const p of places) {
        const point = [p.lon, p.lat];
        // The projection would also place points on the far side; skip them.
        if (geoDistance(point, center) > Math.PI / 2) continue;
        const [x, y] = projection(point);
        const r = 1.25 + Math.sqrt(p.count / max) * maxRadius;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, 2 * Math.PI);
        if (p.level === 'country') {
          ctx.strokeStyle = colors.water;
          ctx.globalAlpha = 0.6;
          ctx.stroke();
        } else {
          ctx.fillStyle = colors.water;
          ctx.globalAlpha = 0.7;
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
    }

    // Each live event: a dot and a ring that grows and fades over 3 seconds.
    function drawPulses(located, center) {
      const now = Date.now();
      ctx.strokeStyle = colors.live;
      ctx.fillStyle = colors.live;
      ctx.lineWidth = 1.5;
      for (const e of located) {
        const age = now - e.at;
        if (age > PULSE_MS) continue;
        const point = [e.lon, e.lat];
        if (geoDistance(point, center) > Math.PI / 2) continue;
        const [x, y] = projection(point);
        const t = age / PULSE_MS;
        ctx.globalAlpha = 1 - t;
        ctx.beginPath();
        ctx.arc(x, y, 3 + t * 14, 0, 2 * Math.PI);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(x, y, 2.5, 0, 2 * Math.PI);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    function fill(geometry, color) {
      ctx.beginPath();
      path(geometry);
      ctx.fillStyle = color;
      ctx.fill();
    }

    function stroke(geometry, color, lineWidth) {
      ctx.beginPath();
      path(geometry);
      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    }

    frame = requestAnimationFrame(draw);
    // With reduced motion the globe stands still; redraw it every few
    // seconds so new places and pulses still appear.
    const redraw = still ? setInterval(() => requestAnimationFrame(draw), 1000) : null;
    return () => {
      cancelAnimationFrame(frame);
      clearInterval(redraw);
    };
  }, [size]);

  return (
    <div ref={boxRef} className="globe">
      {size > 0 && (
        <canvas ref={canvasRef} style={{ width: size, height: size }} role="img" aria-label={label} />
      )}
    </div>
  );
}

// The canvas can't use CSS variables directly, so read the palette from the
// stylesheet once: index.css stays the one place colours are defined.
function readColors(element) {
  const style = getComputedStyle(element);
  const get = (name) => style.getPropertyValue(name).trim();
  return {
    ocean: get('--globe-ocean'),
    land: get('--globe-land'),
    rule: get('--rule'),
    water: get('--water'),
    live: get('--live'),
  };
}

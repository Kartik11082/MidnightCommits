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

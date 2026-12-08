const radians = Math.PI / 180;
export function meters(a, b) {
  const lat = (b[1] - a[1]) * radians;
  const lon = (b[0] - a[0]) * radians;
  const h = Math.sin(lat / 2) ** 2 + Math.cos(a[1] * radians) *
    Math.cos(b[1] * radians) * Math.sin(lon / 2) ** 2;
  return 12742000 * Math.asin(Math.min(1, Math.sqrt(h)));
}
export function bearing(a, b) {
  const latA = a[1] * radians, latB = b[1] * radians;
  const delta = (b[0] - a[0]) * radians;
  return Math.atan2(Math.sin(delta) * Math.cos(latB),
    Math.cos(latA) * Math.sin(latB) - Math.sin(latA) * Math.cos(latB) * Math.cos(delta)) / radians;
}
const children = (node, tag) => Array.from(node.children).filter(child => child.localName === tag);
const child = (node, tag) => children(node, tag)[0];

export function parseGPX(xml, fallback) {
  if (/<!DOCTYPE/i.test(xml)) throw new Error('DOCTYPE を含む GPX は読み込めません。');
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const gpx = doc.documentElement;
  if (gpx?.localName !== 'gpx' || doc.getElementsByTagName('parsererror').length) {
    throw new Error('GPX の XML 形式を確認してください。');
  }
  let reference;
  const paths = [];
  const names = [];
  const read = (parent, tag) => {
    let line = [];
    function flush() {
      if (line.length > 1) paths.push(line);
      line = [];
    }
    for (const point of children(parent, tag)) {
      const lonText = point.getAttribute('lon'), latText = point.getAttribute('lat');
      const lon = Number(lonText), lat = Number(latText);
      if (!lonText?.trim() || !latText?.trim() || !Number.isFinite(lon) || !Number.isFinite(lat) ||
          Math.abs(lon) > 180 || Math.abs(lat) > 85.05112878) {
        flush();
        continue;
      }
      const anchor = line.at(-1)?.[0] ?? reference ?? lon;
      const position = [lon + 360 * Math.round((anchor - lon) / 360), lat];
      reference ??= position[0];
      if (!line.length || meters(line.at(-1), position) > .001) line.push(position);
    }
    flush();
  };
  for (const track of children(gpx, 'trk')) {
    const count = paths.length;
    for (const seg of children(track, 'trkseg')) read(seg, 'trkpt');
    if (paths.length > count) names.push(child(track, 'name')?.textContent.trim());
  }
  if (!paths.length) {
    for (const route of children(gpx, 'rte')) {
      const count = paths.length;
      read(route, 'rtept');
      if (paths.length > count) names.push(child(route, 'name')?.textContent.trim());
    }
  }
  if (!paths.length) throw new Error('連続した有効な座標が2点以上必要です。');
  const edges = [];
  let total = 0;
  paths.forEach((line, segment) => {
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i];
      const length = meters(a, b);
      edges.push({ a, b, start: total, length, segment, i });
      total += length;
    }
  });
  const title = names.find(Boolean) || child(child(gpx, 'metadata') || gpx, 'name')?.textContent.trim() || fallback;
  const places = children(gpx, 'wpt').flatMap(point => {
    const lonText = point.getAttribute('lon'), latText = point.getAttribute('lat');
    const coord = [Number(lonText), Number(latText)];
    const name = child(point, 'name')?.textContent.trim();
    return name && lonText?.trim() && latText?.trim() &&
      Math.abs(coord[0]) <= 180 && Math.abs(coord[1]) <= 85.05112878
      ? [{ coord, name }] : [];
  });
  return { paths, edges, total, title, places, start: paths[0][0], end: paths.at(-1).at(-1) };
}
export function positionAt(route, distance) {
  const { edges, total } = route;
  const d = Math.max(0, Math.min(distance, total));
  let lo = 0, hi = edges.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (d < edges[mid].start + edges[mid].length) hi = mid;
    else lo = mid + 1;
  }
  const edge = edges[lo];
  const ratio = (d - edge.start) / edge.length;
  const coord = edge.a.map((value, axis) => value + (edge.b[axis] - value) * ratio);
  return { ...edge, coord };
}
export function trailAt(route, point) {
  const segments = route.paths.slice(0, point.segment);
  segments.push([...route.paths[point.segment].slice(0, point.i), point.coord]);
  return segments;
}


import { parseGPX, meters, bearing, positionAt, trailAt } from './route.mjs';

const byId = id => document.getElementById(id);
const overlay = byId('overlay');
const WIDTH = 720, HEIGHT = 1280, FPS = 30;
overlay.width = WIDTH;
overlay.height = HEIGHT;
const ctx = overlay.getContext('2d');
const BASE_ATTRIBUTION = 'OpenFreeMap · © OpenMapTiles · © OpenStreetMap contributors';
const PHOTO_ATTRIBUTION = '国土地理院「全国最新写真（シームレス）」を加工';
const PHOTO_LINK = 'https://maps.gsi.go.jp/development/ichiran.html';
const STYLE = 'https://tiles.openfreemap.org/styles/dark';
const recorderTypes = ['video/mp4;codecs=avc1.42001E', 'video/webm;codecs=vp9',
  'video/webm;codecs=vp8', 'video/mp4', 'video/webm'];
const supportedTypes = recorderTypes.filter(type => window.MediaRecorder?.isTypeSupported?.(type));
const FINISH_HOLD_MS = 3000;
const LOCAL_PLACE_CLASSES = ['borough', 'suburb', 'quarter', 'neighbourhood',
  'city_block', 'hamlet', 'isolated_dwelling', 'locality'];
const MAP_NAME = ['coalesce', ['get', 'name:ja'], ['get', 'name:nonlatin'], ['get', 'name'], ['get', 'name:latin']];
const DETAIL_LAYERS = ['studio-local-places', 'studio-landmarks'];
const COASTAL_PLACES = [
  ['鵠沼海岸', 139.462, 35.318], ['辻堂海岸', 139.447, 35.317],
  ['茅ヶ崎', 139.405, 35.316], ['平塚', 139.35, 35.315],
  ['大磯港', 139.318, 35.31], ['大磯', 139.312, 35.31],
  ['二宮', 139.258, 35.296], ['国府津', 139.213, 35.281],
  ['小田原', 139.165, 35.254], ['早川', 139.1465, 35.241]
].map(([name, lon, lat]) => ({ name, coord: [lon, lat] }));
let routePlaces = [], startPlace = '', endPlace = '';
const clamp = (v, low, high) => Math.min(high, Math.max(low, v));
const ease = v => v * v * (3 - 2 * v);
const line = coordinates => ({ type: 'MultiLineString', coordinates });

let map, vectorSource, overview, ready = false, hasTiles = false;
let route, demo = false, routeFile, fileRequest = 0, progress = 0, playing = false;
let record, downloadUrl, lastTime = 0, lastFrame = 0, place = '', lastPlace = -Infinity;
let photo = false, photoUnavailable = false, mapIssue = false, buildingAvailable = false;
let renderFailure = false;
const buildings = byId('buildings'), follow = byId('follow');
const exportButton = byId('export');
const recordingSupported = Boolean(supportedTypes.length && overlay.captureStream);

function status(message, error = false) {
  byId('status').textContent = message;
  byId('status').classList.toggle('error', error);
}

function controls() {
  const idle = !record;
  const playable = Boolean(route && idle);
  for (const id of ['play', 'seek', 'speed', 'reset']) byId(id).disabled = !playable;
  for (const id of ['street', 'photo', 'file', 'demo']) byId(id).disabled = !idle;
  follow.disabled = !idle;
  buildings.disabled = !idle || !buildingAvailable;
  byId('labels').disabled = !idle;
  exportButton.disabled = idle && (!route || !ready || !hasTiles || !recordingSupported || renderFailure);
  exportButton.textContent = idle ? '動画を書き出す' : '書き出しを中止';
  byId('play').textContent = playing && idle ? 'Ⅱ' : '▶';
  const playLabel = playing && idle ? '一時停止' : '再生';
  byId('play').setAttribute('aria-label', playLabel);
  byId('play').title = playLabel;
}

function duration() { return route ? clamp(18 + route.total / 430, 20, 55) : 0; }
function rate() { return Number(byId('speed').value); }
function clock(seconds) {
  const whole = Math.floor(seconds);
  return Math.floor(whole / 60) + ':' + String(whole % 60).padStart(2, '0');
}

function setMapMode(wantsPhoto) {
  photo = wantsPhoto;
  photoUnavailable = false;
  byId('street').setAttribute('aria-pressed', String(!photo));
  byId('photo').setAttribute('aria-pressed', String(photo));
  if (ready) map.setLayoutProperty('aerial', 'visibility', photo ? 'visible' : 'none');
  status(photo ? '航空写真は日本国内の提供範囲で表示されます。範囲外では通常地図が表示されます。' :
    (ready && hasTiles ? '通常地図に切り替えました。' : '通常地図を読み込み中…'));
  paint();
}

function addLayers() {
  const style = map.getStyle();
  vectorSource = Object.keys(style.sources).find(id => style.sources[id].type === 'vector');
  for (const layer of style.layers) {
    if (layer.type === 'fill-extrusion') map.setLayoutProperty(layer.id, 'visibility', 'none');
    if (layer.type === 'symbol' && layer['source-layer'] === 'place') {
      map.setLayoutProperty(layer.id, 'text-field', MAP_NAME);
      if (['place_other', 'place_suburb'].includes(layer.id)) {
        map.setLayerZoomRange(layer.id, layer.minzoom ?? 0, 11.5);
      }
    }
  }
  for (const [id, property, value] of [
    ['background', 'background-color', '#252c39'], ['water', 'fill-color', '#384e65'],
    ['landuse_park', 'fill-color', '#344544'], ['landcover_wood', 'fill-pattern', null],
    ['landcover_wood', 'fill-color', '#3b5150'], ['building', 'fill-color', '#343d51'],
    ['building', 'fill-outline-color', '#404961']
  ]) {
    if (map.getLayer(id)) map.setPaintProperty(id, property, value);
  }
  map.addSource('aerial', { type: 'raster', tileSize: 256, maxzoom: 18,
    bounds: [122.5, 20.3, 154.1, 46.1],
    tiles: ['https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/{z}/{x}/{y}.jpg'],
    attribution: '<a href="' + PHOTO_LINK + '">国土地理院</a>' });
  const firstLabel = style.layers.find(layer => layer.type === 'symbol')?.id;
  map.addLayer({ id: 'aerial', type: 'raster', source: 'aerial',
    layout: { visibility: photo ? 'visible' : 'none' },
    paint: { 'raster-fade-duration': 0, 'raster-brightness-max': .83 } }, firstLabel);
  if (vectorSource && style.layers.some(layer => layer['source-layer'] === 'building')) {
    buildingAvailable = true;
    const height = ['coalesce', ['to-number', ['get', 'render_height'], 8], 8];
    map.addLayer({ id: 'studio-buildings', type: 'fill-extrusion', source: vectorSource,
      'source-layer': 'building', minzoom: 14.5, paint: {
        'fill-extrusion-color': ['interpolate', ['linear'], height, 0, '#5d647f', 80, '#ad99ce', 250, '#baafb9'],
        'fill-extrusion-height': height, 'fill-extrusion-opacity': .78,
        'fill-extrusion-base': ['coalesce', ['to-number', ['get', 'render_min_height'], 0], 0]
      } });
    toggleBuildings();
  }
  map.addSource('route', { type: 'geojson', data: line([]) });
  map.addSource('trail', { type: 'geojson', data: line([]) });
  for (const [id, width, color, opacity] of [
    ['route', 7, '#130d22', .85], ['route', 4, '#ba9bff', .86],
    ['trail', 10, '#c8ff57', .28], ['trail', 4, '#dbff76', 1]
  ]) {
    map.addLayer({ id: id + '-' + width, type: 'line', source: id,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-width': width, 'line-color': color, 'line-opacity': opacity } });
  }
  if (vectorSource) addDetailLabels(style);
  map.dragRotate.disable();
  map.touchZoomRotate.disableRotation();
}

function addDetailLabels(style) {
  const font = style.layers.find(layer => layer.id === 'place_other')?.layout['text-font'] ?? ['Noto Sans Regular'];
  const labelStyle = { 'text-field': MAP_NAME, 'text-font': font, 'text-anchor': 'center',
    'text-max-width': 11, 'text-padding': 3 };
  map.addLayer({
    id: DETAIL_LAYERS[0], type: 'symbol', source: vectorSource, 'source-layer': 'place', minzoom: 11.5,
    filter: ['all', ['!=', MAP_NAME, null], ['in', ['get', 'class'], ['literal', LOCAL_PLACE_CLASSES]]],
    layout: { ...labelStyle,
      'text-size': ['interpolate', ['linear'], ['zoom'], 11.5, 11, 15, 13, 18, 16],
      'symbol-sort-key': ['match', ['get', 'class'], ['quarter', 'neighbourhood', 'city_block'], 0, 'suburb', 1, 2] },
    paint: { 'text-color': '#fcf3df', 'text-halo-color': '#101a29', 'text-halo-width': 1.6 }
  });
  map.addLayer({
    id: DETAIL_LAYERS[1], type: 'symbol', source: vectorSource, 'source-layer': 'poi', minzoom: 14.5,
    filter: ['all', ['!=', MAP_NAME, null], ['any',
      ['in', ['get', 'class'], ['literal', ['park', 'historic', 'attraction', 'monument', 'castle', 'harbor']]],
      ['in', ['get', 'subclass'], ['literal', ['station', 'halt', 'castle', 'monument', 'beach']]]]],
    layout: { ...labelStyle, 'text-size': 11, 'symbol-sort-key': ['coalesce', ['get', 'rank'], 99] },
    paint: { 'text-color': '#bff5d7', 'text-halo-color': '#101a29', 'text-halo-width': 1.4 }
  }, DETAIL_LAYERS[0]);
  toggleDetailLabels();
}

function toggleDetailLabels() {
  for (const id of DETAIL_LAYERS) {
    if (map?.getLayer(id)) map.setLayoutProperty(id, 'visibility', byId('labels').checked ? 'visible' : 'none');
  }
}

function toggleBuildings() {
  if (map?.getLayer('studio-buildings')) {
    map.setLayoutProperty('studio-buildings', 'visibility', buildings.checked ? 'visible' : 'none');
  }
}

function fitRoute() {
  if (!map || !route || !ready) return;
  const bounds = new maplibregl.LngLatBounds(route.start, route.start);
  for (const path of route.paths) for (const coord of path) bounds.extend(coord);
  overview = map.cameraForBounds(bounds, { padding: 35, maxZoom: 16.6 });
  if (overview) {
    overview.pitch = 33;
    map.jumpTo(overview);
  }
}

function setRoute(next, name, sample) {
  route = next;
  routePlaces = [...route.places, ...COASTAL_PLACES];
  startPlace = '';
  endPlace = '';
  routeFile = name;
  demo = sample;
  progress = 0;
  playing = false;
  place = '';
  lastPlace = -Infinity;
  byId('route-name').textContent = route.title;
  byId('file-name').textContent = routeFile;
  byId('total').textContent = '全 ' + (route.total / 1000).toFixed(2) + ' km';
  if (ready) {
    map.getSource('route').setData(line(route.paths));
    fitRoute();
  }
  status('GPX を読み込みました。' + (hasTiles ? '再生できます。' : '背景地図を読み込み中です。'));
  controls();
  showFrame();
}

async function loadFile(file) {
  if (!file || record) return;
  const request = ++fileRequest;
  try {
    if (file.size > 16 * 1024 * 1024) throw new Error('16 MB 以下の GPX を選択してください。');
    const xml = await file.text();
    if (request === fileRequest && !record) setRoute(parseGPX(xml, file.name.replace(/\.gpx$/i, '')), file.name, false);
  } catch (error) {
    if (request === fileRequest) status(error.message || 'ファイルを読み込めませんでした。', true);
  }
}

async function loadDemo() {
  const request = ++fileRequest;
  try {
    const response = await fetch('./kokyo.gpx');
    if (!response.ok) throw new Error();
    const xml = await response.text();
    if (request === fileRequest && !record) setRoute(parseGPX(xml, '皇居ラン'), 'kokyo.gpx', true);
  } catch {
    if (request === fileRequest) status('サンプルを読み込めません。GPX ファイルを選択してください。', true);
  }
}

function nearbyReference(coord) {
  let nearest = 3300;
  let result;
  for (const reference of routePlaces) {
    const distance = meters(coord, reference.coord);
    if (distance < nearest) {
      nearest = distance;
      result = reference;
    }
  }
  return result;
}

function locationName(coord) {
  const reference = nearbyReference(coord);
  if (reference && route.places.includes(reference) && meters(coord, reference.coord) < 450) return reference.name + '周辺';
  const fallback = demo ? '東京都千代田区・皇居周辺' : coord[1].toFixed(4) + ', ' + ((((coord[0] + 180) % 360 + 360) % 360) - 180).toFixed(4);
  if (!ready || !vectorSource) return reference ? reference.name + '周辺' : fallback;
  const features = map.querySourceFeatures(vectorSource, { sourceLayer: 'place' });
  let nearest = Infinity, result = fallback, foundLocal = false;
  for (const feature of features) {
    if (feature.geometry.type !== 'Point') continue;
    const label = feature.properties['name:ja'] || feature.properties['name:nonlatin'] || feature.properties.name;
    if (!label) continue;
    const dist = meters(coord, feature.geometry.coordinates);
    const kind = feature.properties.class;
    const local = LOCAL_PLACE_CLASSES.includes(kind);
    const detailed = ['quarter', 'neighbourhood', 'city_block'].includes(kind);
    const limit = detailed ? 1600 : local ? 2200 : 16000;
    const score = dist + (detailed ? 0 : local ? 550 : 2400);
    if (dist < limit && score < nearest) {
      foundLocal = local;
      nearest = score;
      result = label + ' 周辺';
    }
  }
  return !foundLocal && reference ? reference.name + '周辺' : result;
}

function camera(point) {
  if (!overview || !follow.checked) return;
  const t = ease(clamp((progress - .055) / .17, 0, 1));
  const ahead = positionAt(route, route.total * progress + clamp(route.total * .018, 30, 140));
  const target = ahead.segment === point.segment ? ahead.coord : point.coord;
  const angle = bearing(point.a, target === point.coord ? point.b : target);
  const previous = map.getBearing();
  const delta = ((angle - previous + 540) % 360) - 180;
  const rotation = t === 0 ? 0 : previous + delta * .09;
  const center = point.coord.map((value, axis) => {
    const middle = axis === 0 ? overview.center.lng : overview.center.lat;
    return middle * (1 - t) + value * t;
  });
  const closeZoom = clamp(overview.zoom + 1.65, 14.7, 17.1);
  map.jumpTo({ center, bearing: rotation, pitch: 33 + 27 * t, zoom: overview.zoom * (1 - t) + closeZoom * t });
}

function textAt(context, value, x, y, size, color, max = 635, weight = 700) {
  context.fillStyle = color;
  context.font = weight + ' ' + size + 'px "Noto Sans JP","Yu Gothic UI",Meiryo,sans-serif';
  context.fillText(value, x, y, max);
}

function marker(coord, color, radius, label) {
  const pos = map.project(coord);
  const x = pos.x * WIDTH / map.getContainer().clientWidth;
  const y = pos.y * HEIGHT / map.getContainer().clientHeight;
  if (x < -40 || x > WIDTH + 40 || y < -40 || y > HEIGHT + 40) return;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = '#171b24';
  ctx.lineWidth = 5;
  ctx.stroke();
  if (label) {
    ctx.textAlign = x > WIDTH - 110 ? 'right' : 'left';
    textAt(ctx, label, x + (x > WIDTH - 110 ? -19 : 19), y + 6, 19, '#fff');
    ctx.textAlign = 'left';
  }
}

function paint(point = route && positionAt(route, route.total * progress)) {
  ctx.clearRect(0, 0, WIDTH, HEIGHT);
  if (!route) return;
  const intro = progress < .055, outro = progress === 1;
  if (ready && point) {
    marker(route.start, '#d8fa78', intro ? 15 : 9, intro ? 'START' : '');
    marker(route.end, '#c4aaff', outro ? 15 : 9, outro ? 'FINISH' : '');
    if (progress > .015 && !outro) marker(point.coord, '#f1ffc8', 13);
    if (!outro && byId('labels').checked) drawPlacePins(point.coord);
  }
  const fade = ctx.createLinearGradient(0, HEIGHT, 0, 770);
  fade.addColorStop(0, '#10121cee');
  fade.addColorStop(.59, '#10121ca8');
  fade.addColorStop(1, '#10121c00');
  ctx.fillStyle = fade;
  ctx.fillRect(0, 770, WIDTH, 510);
  if (outro) {
    drawFinish();
    drawCredits();
    return;
  }
  if (intro) {
    ctx.fillStyle = '#d8fa78';
    ctx.beginPath();
    ctx.roundRect(37, 43, 121, 42, 9);
    ctx.fill();
    textAt(ctx, 'START', 55, 71, 21, '#161924');
  }
  const shade = ctx.createLinearGradient(0, 0, 0, 410);
  shade.addColorStop(0, '#10121cdd');
  shade.addColorStop(1, '#10121c00');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, WIDTH, 410);
  textAt(ctx, route.title, 40, 150, 34, '#e4ddf5');
  if (byId('labels').checked) {
    textAt(ctx, '現在地', 40, 208, 23, '#a2ffce');
    ctx.shadowColor = '#000';
    ctx.shadowBlur = 12;
    textAt(ctx, place, 40, 266, 46, '#fff');
    ctx.shadowBlur = 0;
  }
  textAt(ctx, (route.total * progress / 1000).toFixed(2) + ' km', 37, 1120, 74, '#d8fa78');
  ctx.fillStyle = '#ffffff45';
  ctx.fillRect(40, 1149, 640, 5);
  ctx.fillStyle = '#d8fa78';
  ctx.fillRect(40, 1149, 640 * progress, 5);
  drawCredits();
}

function drawPlacePins(coord) {
  const container = map.getContainer();
  const area = map.getZoom() > 13 ? 6500 : 16000;
  const drawn = [];
  for (const item of routePlaces) {
    if (meters(coord, item.coord) > area) continue;
    const pos = map.project(item.coord);
    const x = pos.x * WIDTH / container.clientWidth;
    const y = pos.y * HEIGHT / container.clientHeight;
    if (x < 80 || x > WIDTH - 80 || y < 300 || y > 980 ||
        drawn.some(([px, py]) => Math.abs(x - px) < 140 && Math.abs(y - py) < 50)) continue;
    drawn.push([x, y]);
    ctx.font = '700 22px sans-serif';
    const width = Math.min(150, ctx.measureText(item.name).width + 24);
    ctx.fillStyle = '#f2fff1ee';
    ctx.beginPath();
    ctx.roundRect(x - width / 2, y - 36, width, 32, 7);
    ctx.fill();
    ctx.textAlign = 'center';
    textAt(ctx, item.name, x, y - 12, 22, '#152a24', width - 16);
    ctx.textAlign = 'left';
  }
}

function drawFinish() {
  const shade = ctx.createLinearGradient(0, 0, 0, HEIGHT);
  shade.addColorStop(0, '#0b15264d');
  shade.addColorStop(.5, '#0b1426ba');
  shade.addColorStop(1, '#0b1526e6');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.save();
  ctx.textAlign = 'center';
  ctx.shadowColor = '#030811';
  ctx.shadowBlur = 22;
  const center = WIDTH / 2;
  textAt(ctx, route.title, center, 467, 36, '#f5f1ff', 620, 800);
  textAt(ctx, 'FINISH!', center, 615, 123, '#a2ffce', 635, 900);
  textAt(ctx, (route.total / 1000).toFixed(2) + ' km', center, 731, 78, '#fff', 620, 850);
  if (byId('labels').checked && (startPlace || endPlace)) {
    const names = meters(route.start, route.end) < 75 ? [startPlace || endPlace] : [startPlace, endPlace];
    const endpoints = [...new Set(names.filter(Boolean))];
    textAt(ctx, endpoints.join(' → '), center, 799, 29, '#f5f1ff', 620, 750);
  }
  ctx.restore();
}

function drawCredits() {
  textAt(ctx, BASE_ATTRIBUTION, 40, 1194, 17, '#f5f1ff', 640, 500);
  if (photo) {
    textAt(ctx, PHOTO_ATTRIBUTION + ' · Landsat-8（NASA/USGS） · GRUS画像（© Axelspace）',
      40, 1223, 17, '#f5f1ff', 640, 500);
  }
}

function showFrame({ updateCamera = true } = {}) {
  if (!route) return;
  const point = positionAt(route, route.total * progress);
  if (ready) {
    map.getSource('trail').setData(line(trailAt(route, point)));
    if (updateCamera) camera(point);
  }
  if (!startPlace && (ready || demo || nearbyReference(route.start))) {
    const name = locationName(route.start);
    if (!/^-?\d+\.\d+, /.test(name)) startPlace = name.replace(/\s*周辺$/, '');
  }
  if (Math.abs(route.total * progress - lastPlace) > 90 || !place || progress === 0 || progress === 1) {
    place = locationName(point.coord);
    lastPlace = route.total * progress;
    if (progress === 1 && !/^-?\d+\.\d+, /.test(place)) endPlace = place.replace(/\s*周辺$/, '');
  }
  const total = duration() / rate();
  byId('seek').value = Math.round(progress * 1000);
  byId('distance').textContent = (route.total * progress / 1000).toFixed(2);
  byId('place').textContent = place;
  byId('fill').style.width = (progress * 100) + '%';
  byId('elapsed').textContent = clock(total * progress);
  byId('duration').textContent = clock(total);
  paint(point);
}
function clearDownload() {
  if (downloadUrl) URL.revokeObjectURL(downloadUrl);
  downloadUrl = undefined;
  byId('download').hidden = true;
}

function finishRecording(session, error) {
  if (record !== session) return;
  playing = false;
  session.error = error;
  if (session.recorder.state !== 'inactive') session.recorder.stop();
}

function startRecording() {
  ++fileRequest;
  clearDownload();
  let stream;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    const composite = canvas.getContext('2d', { alpha: false });
    stream = canvas.captureStream(FPS);
    let recorder;
    for (const mimeType of supportedTypes) {
      try {
        recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 5_000_000 });
        break;
      } catch { /* Try the next supported container. */ }
    }
    if (!recorder) throw new Error('利用可能な動画形式がありません。');
    const session = { recorder, stream, parts: [], endAt: 0, error: '' };
    const copy = () => {
      try {
        composite.drawImage(map.getCanvas(), 0, 0, WIDTH, HEIGHT);
        composite.drawImage(overlay, 0, 0);
      } catch {
        finishRecording(session, '地図を録画できませんでした。通常地図で再試行してください。');
      }
    };
    recorder.ondataavailable = event => {
      if (event.data.size) session.parts.push(event.data);
    };
    recorder.onerror = () => {
      session.error = '録画に失敗しました。別のブラウザで再試行してください。';
      playing = false;
    };
    recorder.onstop = () => {
      map.off('render', copy);
      stream.getTracks().forEach(track => track.stop());
      record = undefined;
      controls();
      const type = recorder.mimeType || session.parts[0]?.type || 'video/webm';
      if (session.error || !session.parts.length) {
        status(session.error || '動画データを取得できませんでした。', true);
        return;
      }
      const link = byId('download');
      const blob = new Blob(session.parts, { type });
      downloadUrl = URL.createObjectURL(blob);
      link.href = downloadUrl;
      const safeName = route.title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 100) || 'flyover';
      link.download = safeName + '-flyover.' + (type.includes('mp4') ? 'mp4' : 'webm');
      link.hidden = false;
      status('録画が完了しました。「動画を保存」からダウンロードできます。');
    };
    progress = 0;
    lastTime = 0;
    showFrame();
    recorder.start(500);
    record = session;
    map.on('render', copy);
    map.triggerRepaint();
    playing = true;
    controls();
    status('書き出し中… このタブを表示したままにしてください。');
  } catch (error) {
    stream?.getTracks().forEach(track => track.stop());
    status('録画を開始できませんでした。' + error.message, true);
  }
}

function tick(now) {
  requestAnimationFrame(tick);
  if (!playing || now - lastFrame < 1000 / FPS - 2) return;
  lastFrame = now;
  const dt = lastTime ? Math.min((now - lastTime) / 1000, .1) : 0;
  lastTime = now;
  progress = Math.min(1, progress + dt * rate() / duration());
  showFrame();
  if (progress === 1) {
    if (record) {
      record.endAt ||= now + FINISH_HOLD_MS;
      if (now >= record.endAt) finishRecording(record);
    } else {
      playing = false;
      controls();
    }
  }
}

function initMap() {
  try {
    if (!window.maplibregl) throw new Error('ライブラリの読み込みに失敗しました。');
    map = new maplibregl.Map({
      container: 'map', style: STYLE, center: [139.754, 35.685], zoom: 14, pitch: 33,
      canvasContextAttributes: { preserveDrawingBuffer: true }, attributionControl: { compact: true },
      maxPitch: 70, pixelRatio: Math.min(4, WIDTH / byId('frame').clientWidth)
    });
    map.once('style.load', () => {
      try {
        addLayers();
        ready = true;
        if (route) {
          map.getSource('route').setData(line(route.paths));
          fitRoute();
          showFrame();
        }
        controls();
      } catch (error) {
        status('地図を初期化できませんでした。' + error.message, true);
      }
    });
    map.on('sourcedata', event => {
      if (!vectorSource || event.sourceId !== vectorSource || !event.coord ||
          event.sourceDataType !== 'content' || hasTiles) return;
      hasTiles = true;
      controls();
      if (!record) status('地図の準備ができました。GPX を選択するか、サンプルを再生できます。');
    });
    map.on('idle', () => {
      if (ready && vectorSource && !hasTiles && !mapIssue && map.isSourceLoaded(vectorSource)) {
        hasTiles = true;
        controls();
        if (!record) status('地図の準備ができました。GPX を選択するか、サンプルを再生できます。');
      }
      if (!route || playing) return;
      lastPlace = -Infinity;
      place = locationName(positionAt(route, route.total * progress).coord);
      byId('place').textContent = place;
      paint();
    });
    map.on('move', () => { if (!playing) paint(); });
    map.getCanvas().addEventListener('webglcontextlost', () => {
      renderFailure = true;
      if (record) finishRecording(record, '描画が中断されたため、録画を停止しました。');
      controls();
      status('WebGL の描画が中断されました。ページを再読み込みしてください。', true);
    });
    new ResizeObserver(() => {
      map.setPixelRatio(Math.min(4, WIDTH / byId('frame').clientWidth));
      map.resize();
      if (ready && route && !playing && progress === 0) fitRoute();
      paint();
    }).observe(byId('frame'));
    map.on('error', event => {
      if (event.sourceId === 'aerial') {
        if (photo && !photoUnavailable && !record) {
          photoUnavailable = true;
          status('一部の航空写真を取得できません。未取得の箇所は通常地図になります。');
        }
      } else if (!hasTiles && !mapIssue && !record) {
        mapIssue = true;
        status('背景地図の取得に失敗しました。接続を確認して再読み込みしてください。', true);
      }
    });
  } catch (error) {
    status('地図を起動できません。WebGL 対応ブラウザと通信環境を確認してください。' + error.message, true);
  }
}

byId('file').addEventListener('change', event => {
  loadFile(event.target.files[0]);
  event.target.value = '';
});
const drop = byId('drop');
for (const type of ['dragenter', 'dragover', 'dragleave', 'drop']) {
  drop.addEventListener(type, event => {
    event.preventDefault();
    drop.classList.toggle('drag', type === 'dragenter' || type === 'dragover');
    if (type === 'drop') loadFile(event.dataTransfer.files[0]);
  });
}
byId('demo').addEventListener('click', loadDemo);
byId('street').addEventListener('click', () => setMapMode(false));
byId('photo').addEventListener('click', () => setMapMode(true));
buildings.addEventListener('change', toggleBuildings);
byId('labels').addEventListener('change', () => {
  toggleDetailLabels();
  paint();
});
follow.addEventListener('change', () => {
  if (follow.checked) showFrame();
});
byId('play').addEventListener('click', () => {
  if (progress >= 1) progress = 0;
  playing = !playing;
  lastTime = 0;
  controls();
  showFrame();
});
byId('seek').addEventListener('input', event => {
  progress = Number(event.target.value) / 1000;
  showFrame();
});
byId('reset').addEventListener('click', () => {
  playing = false;
  progress = 0;
  fitRoute();
  controls();
  showFrame();
});
byId('speed').addEventListener('change', () => showFrame());
exportButton.addEventListener('click', () => {
  if (record) finishRecording(record, '書き出しを中止しました。');
  else startRecording();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && record) finishRecording(record, 'タブが非表示になったため録画を停止しました。');
  lastTime = 0;
});

byId('format').textContent = recordingSupported ? '30 FPS' : '録画非対応';
controls();
initMap();
loadDemo();
requestAnimationFrame(tick);






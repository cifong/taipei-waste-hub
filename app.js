(() => {
  'use strict';

  const STORAGE_PREFIX = 'tpe_waste_hub_mwg_v1_';
  const URL_STORAGE_KEY = STORAGE_PREFIX + 'urls';
  const THEME_STORAGE_KEY = STORAGE_PREFIX + 'theme';
  const HISTORY_STORAGE_KEY = STORAGE_PREFIX + 'history';
  const MAX_HISTORY = 30;
  const NEARBY_RADIUS_M = 500;
  const TAIPEI_CENTER = [25.0478, 121.5319];
  const NO_FOOD_RE = /不含廚餘|不收廚餘|無收受廚餘|未收受廚餘/;
  const MAX_UNCLUSTERED_MARKERS = 400;

  const DATASET_CONFIG = {
    trucks: {
      label: '臺北市垃圾車點位路線資訊',
      short: '垃圾車點位路線',
      tab: 'trucks',
      file: 'trucks.csv',
      pageUrl: 'https://data.taipei/dataset/detail?id=6bb3304b-4f46-4bb0-8cd1-60c66dcd1cae',
      defaultCsvUrl: 'https://data.taipei/api/dataset/6bb3304b-4f46-4bb0-8cd1-60c66dcd1cae/resource/a6e90031-7ec4-4089-afb5-361a4efe7202/download',
      autoPath: './data/trucks.csv',
      pageSize: 80,
    },
    limited: {
      label: '臺北市垃圾資源回收、廚餘回收限時收受點',
      short: '限時收受點',
      tab: 'limited',
      file: 'limited.csv',
      pageUrl: 'https://data.taipei/dataset/detail?id=1acf38f3-1509-4cb1-898a-9b1d4f31a3af',
      defaultCsvUrl: '',
      autoPath: './data/limited.csv',
      pageSize: 100,
    },
    bins: {
      label: '臺北市行人專用清潔箱（主表）',
      short: '行人清潔箱主表',
      tab: 'bins',
      file: 'bins.csv',
      pageUrl: 'https://data.taipei/dataset/detail?id=a835f3ba-7f50-4b0d-91a6-9df128632d1c',
      defaultCsvUrl: '',
      autoPath: './data/bins.csv',
      pageSize: 80,
    },
    bins_hotspot: {
      label: '行人專用清潔箱總表（景點商圈周邊130點）',
      short: '清潔箱商圈130點',
      tab: 'bins',
      file: 'bins_hotspot.csv',
      pageUrl: 'https://data.taipei/dataset/detail?id=a835f3ba-7f50-4b0d-91a6-9df128632d1c',
      defaultCsvUrl: '',
      autoPath: './data/bins_hotspot.csv',
      pageSize: 80,
    },
    bags: {
      label: '臺北市專用垃圾袋代售點名冊',
      short: '專用垃圾袋代售點',
      tab: 'bags',
      file: 'bags.csv',
      pageUrl: 'https://data.taipei/dataset/detail?id=cd95ab7d-dd94-4825-a6c5-b2ea0329ff0f',
      defaultCsvUrl: '',
      autoPath: './data/bags.csv',
      pageSize: 80,
    },
    guide: {
      label: '臺北市資源回收分類方式',
      short: '資源回收分類方式',
      tab: 'guide',
      file: 'guide.csv',
      pageUrl: 'https://data.taipei/dataset/detail?id=74643872-ee76-4727-bd02-d73b536eaad7',
      defaultCsvUrl: '',
      autoPath: './data/guide.csv',
      pageSize: 150,
    },
  };

  const TAB_LABELS = {
    trucks: '垃圾車路線',
    limited: '限時收受點',
    bins: '行人清潔箱',
    bags: '垃圾袋代售',
    guide: '回收分類',
    map: '地圖篩選',
  };

  const TIME_LABELS = {
    all: '',
    now: '目前清運中',
    '30': '未來 30 分鐘內',
    '60': '未來 60 分鐘內',
    '120': '未來 2 小時內',
  };

  const MEMO_FILTER_LABELS = {
    all: '',
    exclude_no_food: '排除不含廚餘',
    daily: '含每日',
  };

  const BIN_SOURCE_LABELS = {
    all: '',
    main: '僅主表',
    hotspot: '僅商圈130點',
  };

  const DATASET_KEYS = Object.keys(DATASET_CONFIG);
  const TAB_IDS = ['trucks', 'limited', 'bins', 'bags', 'guide', 'map'];
  const LIST_TABS = ['trucks', 'limited', 'bins', 'bags', 'guide'];

  const state = {
    activeTab: 'trucks',
    data: { trucks: [], limited: [], bins: [], bins_hotspot: [], bags: [], guide: [] },
    meta: { trucks: null, limited: null, bins: null, bins_hotspot: null, bags: null, guide: null },
    limits: { trucks: 80, limited: 100, bins: 80, bags: 80, guide: 150 },
    customUrls: {},
    syncManifest: null,
    theme: 'system',
    history: [],
    historyFilter: 'all',
    editingHistoryId: null,
  };

  let mapInstance = null;
  let markerLayer = null;
  let hasCluster = false;
  const markerByKey = new Map();
  let userMarker = null;
  let userCircle = null;

  /* ================= Safe DOM & Platform Helpers ================= */
  const $ = id => document.getElementById(id);

  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'className') node.className = v;
      else if (k === 'textContent') node.textContent = v;
      else if (k === 'dataset') Object.assign(node.dataset, v);
      else if (k === 'on') {
        for (const [ev, fn] of Object.entries(v)) node.addEventListener(ev, fn);
      } else if (k === 'href') {
        const checked = safeUrl(v);
        if (checked) node.setAttribute('href', checked);
      } else if (v === true) {
        node.setAttribute(k, '');
      } else {
        node.setAttribute(k, String(v));
      }
    }
    for (const child of children.flat()) {
      if (child === null || child === undefined || child === false) continue;
      node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return node;
  }

  function safeUrl(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    if (s.startsWith('./') || s.startsWith('#')) return s;
    try {
      const u = new URL(s, location.href);
      if (u.protocol === 'https:' || u.protocol === 'http:' || u.protocol === 'tel:') return s;
      return '';
    } catch {
      return '';
    }
  }

  function yieldToMain() {
    if ('scheduler' in window && typeof window.scheduler.yield === 'function') {
      return window.scheduler.yield();
    }
    return new Promise(resolve => setTimeout(resolve, 0));
  }

  function createTimeoutSignal(ms) {
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
      return { signal: AbortSignal.timeout(ms), cleanup: () => {} };
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ms);
    return { signal: ctrl.signal, cleanup: () => clearTimeout(timer) };
  }

  const prefersReducedMotion = () =>
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function makeId() {
    return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }

  function formatShortTime(ts) {
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return '';
    const now = new Date();
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const sameDay = d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
    if (sameDay) return `今天 ${hh}:${mm}`;
    return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
  }

  function distanceMeters(lat1, lng1, lat2, lng2) {
    const toRad = deg => (deg * Math.PI) / 180;
    const R = 6371000;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a = Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function countNearby(lat, lng, radius = NEARBY_RADIUS_M) {
    const countList = list => {
      let c = 0;
      for (const r of list) {
        if (hasValidTaipeiCoord(r) && distanceMeters(lat, lng, r.lat, r.lng) <= radius) c++;
      }
      return c;
    };
    return {
      trucks: countList(state.data.trucks),
      limited: countList(state.data.limited),
      bins: countList(state.data.bins) + countList(state.data.bins_hotspot),
    };
  }

  function findNearestPlaceLabel(lat, lng) {
    let bestDist = NEARBY_RADIUS_M;
    let bestDistrict = '';
    let bestName = '';

    const scan = (list, getName) => {
      for (const r of list) {
        if (!hasValidTaipeiCoord(r)) continue;
        const d = distanceMeters(lat, lng, r.lat, r.lng);
        if (d < bestDist) {
          bestDist = d;
          bestDistrict = r.district || '';
          bestName = getName(r) || '';
        }
      }
    };
    scan(state.data.trucks, r => r.loc);
    scan(state.data.limited, r => r.address || r.squad);
    scan(state.data.bins, r => r.address);
    scan(state.data.bins_hotspot, r => r.address);

    if (bestName) {
      const shortName = bestName.length > 16 ? bestName.slice(0, 16) + '…' : bestName;
      return `${bestDistrict ? `${bestDistrict}・` : ''}近${shortName}`;
    }
    return `定位（${lat.toFixed(4)}, ${lng.toFixed(4)}）`;
  }

  /* ================= Theme Switcher ================= */
  const THEME_ORDER = ['system', 'light', 'dark'];
  const THEME_LABELS = { system: '主題：系統', light: '主題：淺色', dark: '主題：深色' };

  function applyTheme(mode, save = true) {
    state.theme = THEME_ORDER.includes(mode) ? mode : 'system';
    const metaEl = document.querySelector('meta[name="color-scheme"]');
    if (state.theme === 'system') {
      document.documentElement.style.colorScheme = '';
      if (metaEl) metaEl.content = 'light dark';
    } else {
      document.documentElement.style.colorScheme = state.theme;
      if (metaEl) metaEl.content = state.theme;
    }
    $('themeBtn').textContent = THEME_LABELS[state.theme];
    if (save) {
      try { localStorage.setItem(THEME_STORAGE_KEY, state.theme); } catch {}
    }
  }

  /* ================= Status Banners ================= */
  const STATUS_ICONS = { info: 'ℹ️', ok: '✅', warn: '⚠️', error: '❌' };

  function setBanner(kind, message, { inDialog = false, showGlobal = true } = {}) {
    const icon = STATUS_ICONS[kind] || 'ℹ️';
    if (showGlobal) {
      const b = $('globalBanner');
      b.className = 'banner' + (kind === 'info' ? '' : ` ${kind}`);
      $('globalIcon').textContent = icon;
      $('globalText').textContent = message;
    }
    if (inDialog) {
      const db = $('dialogStatus');
      db.className = 'banner' + (kind === 'info' ? '' : ` ${kind}`);
      $('dialogStatusIcon').textContent = icon;
      $('dialogStatusText').textContent = message;
    }
  }

  function setLoading(active, text = '處理中...') {
    $('dialogLoading').classList.toggle('hidden', !active);
    $('dialogLoadingText').textContent = text;
  }

  function updateClockAndNotice() {
    const now = new Date();
    const days = ['日', '一', '二', '三', '四', '五', '六'];
    $('clockDisplay').textContent =
      `週${days[now.getDay()]} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

    const notice = $('truckDayNotice');
    if (now.getDay() === 0 || now.getDay() === 3) {
      notice.classList.remove('hidden');
      $('truckDayNoticeText').textContent =
        `今天是星期${days[now.getDay()]}，臺北市一般垃圾與資源回收原則上例行停收；若有急需排出可改查限時收受點。`;
    } else {
      notice.classList.add('hidden');
    }
  }

  /* ================= Local History ================= */
  function loadHistory() {
    try {
      const parsed = JSON.parse(localStorage.getItem(HISTORY_STORAGE_KEY) || '[]');
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(item =>
        item && typeof item === 'object' && typeof item.id === 'string' &&
        ['gps', 'point', 'search'].includes(item.kind)
      );
    } catch {
      return [];
    }
  }

  function saveHistory() {
    try {
      localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(state.history));
    } catch {}
  }

  function pruneHistory() {
    // 超過上限時，優先移除未自訂命名的最舊紀錄，保護「家」「公司」等常用地點
    while (state.history.length > MAX_HISTORY) {
      let removeIdx = -1;
      for (let i = state.history.length - 1; i >= 0; i--) {
        if (!state.history[i].customName) { removeIdx = i; break; }
      }
      if (removeIdx === -1) removeIdx = state.history.length - 1;
      state.history.splice(removeIdx, 1);
    }
  }

  function recordGpsHistory(lat, lng, accuracy) {
    const now = Date.now();
    const autoLabel = findNearestPlaceLabel(lat, lng);
    const existingIdx = state.history.findIndex(item =>
      item.kind === 'gps' && Number.isFinite(item.lat) && Number.isFinite(item.lng) &&
      distanceMeters(lat, lng, item.lat, item.lng) <= 100
    );

    let entry;
    if (existingIdx !== -1) {
      entry = state.history.splice(existingIdx, 1)[0];
      entry.lat = lat;
      entry.lng = lng;
      entry.accuracy = Math.round(accuracy || 0);
      entry.ts = now;
      if (!entry.customName && !autoLabel.startsWith('定位（')) {
        entry.label = autoLabel;
      }
    } else {
      entry = {
        id: makeId(),
        kind: 'gps',
        label: autoLabel,
        lat,
        lng,
        accuracy: Math.round(accuracy || 0),
        ts: now,
        customName: false,
      };
    }

    state.history.unshift(entry);
    pruneHistory();
    saveHistory();
    renderHistoryUI();
    return entry;
  }

  function recordPointHistory(type, rec) {
    if (!hasValidTaipeiCoord(rec)) return;
    const rawLabel = type === 'trucks'
      ? rec.loc
      : (type === 'limited' ? (rec.squad || rec.address) : rec.address);
    const label = rawLabel || `${rec.district || '臺北市'}點位`;
    const existingIdx = state.history.findIndex(item =>
      item.kind === 'point' && item.pointType === type &&
      distanceMeters(rec.lat, rec.lng, item.lat, item.lng) <= 20
    );

    let entry;
    if (existingIdx !== -1) {
      entry = state.history.splice(existingIdx, 1)[0];
      entry.ts = Date.now();
      entry.pointId = rec._id;
      if (!entry.customName) entry.label = label;
    } else {
      entry = {
        id: makeId(),
        kind: 'point',
        pointType: type,
        pointId: rec._id,
        district: rec.district || '',
        label,
        lat: rec.lat,
        lng: rec.lng,
        ts: Date.now(),
        customName: false,
      };
    }
    state.history.unshift(entry);
    pruneHistory();
    saveHistory();
    renderHistoryUI();
  }

  function buildSearchSnapshot(tabId) {
    if (tabId === 'trucks') {
      const f = {
        district: $('trucksDistrict').value,
        keyword: $('trucksKeyword').value.trim(),
        time: $('trucksTime').value,
      };
      if (!f.district && !f.keyword && f.time === 'all') return null;
      const parts = [f.district, f.keyword, TIME_LABELS[f.time]].filter(Boolean);
      return { tab: tabId, filters: f, label: parts.join(' · ') };
    }
    if (tabId === 'limited') {
      const f = {
        district: $('limitedDistrict').value,
        keyword: $('limitedKeyword').value.trim(),
        memoFilter: $('limitedMemoFilter').value,
      };
      if (!f.district && !f.keyword && f.memoFilter === 'all') return null;
      const parts = [f.district, f.keyword, MEMO_FILTER_LABELS[f.memoFilter]].filter(Boolean);
      return { tab: tabId, filters: f, label: parts.join(' · ') };
    }
    if (tabId === 'bins') {
      const f = {
        district: $('binsDistrict').value,
        keyword: $('binsKeyword').value.trim(),
        source: $('binsSource').value,
      };
      if (!f.district && !f.keyword && f.source === 'all') return null;
      const parts = [f.district, f.keyword, BIN_SOURCE_LABELS[f.source]].filter(Boolean);
      return { tab: tabId, filters: f, label: parts.join(' · ') };
    }
    if (tabId === 'bags') {
      const f = {
        district: $('bagsDistrict').value,
        keyword: $('bagsKeyword').value.trim(),
      };
      if (!f.district && !f.keyword) return null;
      return { tab: tabId, filters: f, label: [f.district, f.keyword].filter(Boolean).join(' · ') };
    }
    if (tabId === 'guide') {
      const f = {
        category: $('guideCategory').value,
        keyword: $('guideKeyword').value.trim(),
      };
      if (!f.category && !f.keyword) return null;
      return { tab: tabId, filters: f, label: [f.category, f.keyword].filter(Boolean).join(' · ') };
    }
    if (tabId === 'map') {
      const f = {
        district: $('mapDistrict').value,
        keyword: $('mapKeyword').value.trim(),
        time: $('mapTime').value,
        showTrucks: $('mapShowTrucks').checked,
        showLimited: $('mapShowLimited').checked,
        showBins: $('mapShowBins').checked,
        excludeNoFood: $('mapExcludeNoFood').checked,
      };
      const isDefault = !f.district && !f.keyword && f.time === 'all' &&
        f.showTrucks && f.showLimited && !f.showBins && !f.excludeNoFood;
      if (isDefault) return null;
      const layers = [f.showTrucks && '垃圾車', f.showLimited && '限時點', f.showBins && '清潔箱'].filter(Boolean).join('+');
      const parts = [
        f.district, f.keyword, TIME_LABELS[f.time],
        layers ? `圖層:${layers}` : '無圖層',
        f.excludeNoFood ? '排除不含廚餘' : '',
      ].filter(Boolean);
      return { tab: tabId, filters: f, label: parts.join(' · ') };
    }
    return null;
  }

  function recordSearchHistory(tabId) {
    const snap = buildSearchSnapshot(tabId);
    if (!snap) return;
    const sig = `${snap.tab}|${JSON.stringify(snap.filters)}`;
    const existingIdx = state.history.findIndex(item => item.kind === 'search' && item.sig === sig);
    if (existingIdx !== -1) {
      const entry = state.history.splice(existingIdx, 1)[0];
      entry.ts = Date.now();
      entry.label = snap.label;
      state.history.unshift(entry);
    } else {
      state.history.unshift({
        id: makeId(),
        kind: 'search',
        sig,
        tab: snap.tab,
        filters: snap.filters,
        label: snap.label,
        ts: Date.now(),
        customName: false,
      });
    }
    pruneHistory();
    saveHistory();
    renderHistoryUI();
  }

  function setSelectIfExists(id, value) {
    const sel = $(id);
    if (!sel) return;
    const hasOpt = [...sel.options].some(o => o.value === value);
    sel.value = hasOpt ? value : '';
  }

  function syncChipPressed(targetInputId) {
    const group = document.querySelector(`.chips[data-target="${targetInputId}"]`);
    if (!group) return;
    const val = $(targetInputId).value.trim();
    group.querySelectorAll('.chip').forEach(c => c.setAttribute('aria-pressed', String(c.dataset.val === val)));
  }

  function showPinnedLocationOnMap(lat, lng, label, accuracy = 0, radius = NEARBY_RADIUS_M) {
    if (!initMap()) return;
    if (userMarker) mapInstance.removeLayer(userMarker);
    if (userCircle) mapInstance.removeLayer(userCircle);

    userCircle = L.circle([lat, lng], {
      radius,
      color: '#1d4ed8', fillColor: '#60a5fa', fillOpacity: 0.14, weight: 1.5, dashArray: '5,5',
    }).addTo(mapInstance);

    const gmapUrl = buildGoogleMapUrl({ lat, lng });
    const popupNode = el('div', { className: 'popup-box' },
      el('div', { className: 'popup-title' }, label),
      accuracy > 0 && el('div', {}, `定位精度：約 ±${accuracy} 公尺`),
      el('div', {}, `查詢範圍：半徑 ${radius} 公尺`),
      el('div', { className: 'popup-actions' },
        gmapUrl && el('a', { href: gmapUrl, target: '_blank', rel: 'noopener noreferrer' }, 'Google 地圖導航')
      )
    );

    userMarker = L.circleMarker([lat, lng], {
      radius: 8, color: '#ffffff', weight: 2.5, fillColor: '#1d4ed8', fillOpacity: 1,
    }).bindPopup(popupNode).addTo(mapInstance).openPopup();

    mapInstance.setView([lat, lng], 16);

    const nearby = countNearby(lat, lng, radius);
    const totalLoaded = state.data.trucks.length + state.data.limited.length +
      state.data.bins.length + state.data.bins_hotspot.length;
    if (totalLoaded > 0) {
      $('mapStatus').textContent =
        `已定位「${label}」｜半徑 ${radius} 公尺內：垃圾車 ${nearby.trucks} 點、限時收受點 ${nearby.limited} 點、行人清潔箱 ${nearby.bins} 點`;
    } else {
      $('mapStatus').textContent = `已定位「${label}」（尚未匯入 CSV，匯入後可統計周邊清運點）。`;
    }
  }

  function applyHistoryEntry(entry) {
    if ($('historyDialog').open) $('historyDialog').close();

    if (entry.kind === 'gps' || entry.kind === 'point') {
      if (entry.kind === 'point') {
        if (entry.pointType === 'trucks') $('mapShowTrucks').checked = true;
        if (entry.pointType === 'limited') $('mapShowLimited').checked = true;
        if (entry.pointType === 'bins' || entry.pointType === 'bins_hotspot') $('mapShowBins').checked = true;
      }
      switchTab('map', { focusTab: false, skipTransition: true, skipAutoRender: true });
      if (!initMap()) return;
      setTimeout(() => {
        mapInstance.invalidateSize();
        renderMapMarkers(false);
        showPinnedLocationOnMap(entry.lat, entry.lng, entry.label, entry.accuracy || 0, NEARBY_RADIUS_M);
      }, 90);
      return;
    }

    if (entry.kind === 'search') {
      const f = entry.filters || {};
      if (entry.tab === 'trucks') {
        setSelectIfExists('trucksDistrict', f.district || '');
        $('trucksKeyword').value = f.keyword || '';
        setSelectIfExists('trucksTime', f.time || 'all');
        state.limits.trucks = DATASET_CONFIG.trucks.pageSize;
        switchTab('trucks');
      } else if (entry.tab === 'limited') {
        setSelectIfExists('limitedDistrict', f.district || '');
        $('limitedKeyword').value = f.keyword || '';
        setSelectIfExists('limitedMemoFilter', f.memoFilter || 'all');
        state.limits.limited = DATASET_CONFIG.limited.pageSize;
        switchTab('limited');
      } else if (entry.tab === 'bins') {
        setSelectIfExists('binsDistrict', f.district || '');
        $('binsKeyword').value = f.keyword || '';
        setSelectIfExists('binsSource', f.source || 'all');
        state.limits.bins = DATASET_CONFIG.bins.pageSize;
        switchTab('bins');
      } else if (entry.tab === 'bags') {
        setSelectIfExists('bagsDistrict', f.district || '');
        $('bagsKeyword').value = f.keyword || '';
        syncChipPressed('bagsKeyword');
        state.limits.bags = DATASET_CONFIG.bags.pageSize;
        switchTab('bags');
      } else if (entry.tab === 'guide') {
        setSelectIfExists('guideCategory', f.category || '');
        $('guideKeyword').value = f.keyword || '';
        syncChipPressed('guideKeyword');
        state.limits.guide = DATASET_CONFIG.guide.pageSize;
        switchTab('guide');
      } else if (entry.tab === 'map') {
        setSelectIfExists('mapDistrict', f.district || '');
        $('mapKeyword').value = f.keyword || '';
        setSelectIfExists('mapTime', f.time || 'all');
        $('mapShowTrucks').checked = f.showTrucks !== false;
        $('mapShowLimited').checked = f.showLimited !== false;
        $('mapShowBins').checked = Boolean(f.showBins);
        $('mapExcludeNoFood').checked = Boolean(f.excludeNoFood);
        switchTab('map', { focusTab: false, skipTransition: true, skipAutoRender: true });
        if (initMap()) {
          setTimeout(() => {
            mapInstance.invalidateSize();
            renderMapMarkers(true);
          }, 90);
        }
      }
      entry.ts = Date.now();
      const idx = state.history.findIndex(i => i.id === entry.id);
      if (idx > 0) {
        state.history.splice(idx, 1);
        state.history.unshift(entry);
      }
      saveHistory();
      renderHistoryUI();
    }
  }

  function renderHistoryUI() {
    $('openHistoryBtn').textContent = `查詢紀錄（${state.history.length}）`;

    // 地圖分頁快捷定位列（顯示最近 6 筆定位/地點）
    const locItems = state.history.filter(i => i.kind === 'gps' || i.kind === 'point').slice(0, 6);
    $('mapRecentWrap').classList.toggle('hidden', locItems.length === 0);
    const chipFrag = document.createDocumentFragment();
    for (const item of locItems) {
      const prefix = item.kind === 'gps' ? '📍 ' : '📌 ';
      chipFrag.append(el('button', {
        className: 'recent-chip',
        type: 'button',
        title: `${item.label}（${formatShortTime(item.ts)}）`,
        on: { click: () => applyHistoryEntry(item) },
      }, `${prefix}${item.label}`));
    }
    $('mapRecentChips').replaceChildren(chipFrag);

    // 篩選按鈕狀態
    document.querySelectorAll('[data-history-filter]').forEach(btn => {
      btn.setAttribute('aria-pressed', String(btn.dataset.historyFilter === state.historyFilter));
    });

    // 視窗清單
    const filtered = state.history.filter(item => {
      if (state.historyFilter === 'location') return item.kind === 'gps' || item.kind === 'point';
      if (state.historyFilter === 'search') return item.kind === 'search';
      return true;
    });

    if (!filtered.length) {
      $('historyList').replaceChildren(el('li', { className: 'empty' },
        state.history.length === 0
          ? '尚無查詢或定位紀錄。試著按「定位我附近」或搜尋地址後，紀錄會自動出現在這裡。'
          : '此類型目前沒有紀錄。'
      ));
      return;
    }

    const listFrag = document.createDocumentFragment();
    for (const item of filtered) {
      if (state.editingHistoryId === item.id) {
        const input = el('input', {
          className: 'history-edit-input',
          type: 'text',
          value: item.label,
          maxlength: 40,
          'aria-label': '編輯地點名稱',
          on: {
            keydown: e => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                state.editingHistoryId = null;
                renderHistoryUI();
              }
            },
          },
        });
        const form = el('form', {
          className: 'history-edit-form',
          on: {
            submit: e => {
              e.preventDefault();
              const nextName = input.value.trim();
              if (nextName) {
                item.label = nextName;
                item.customName = true;
                saveHistory();
              }
              state.editingHistoryId = null;
              renderHistoryUI();
            },
          },
        },
          input,
          el('button', { className: 'btn sm', type: 'submit' }, '儲存'),
          el('button', {
            className: 'btn secondary sm', type: 'button',
            on: {
              click: () => { state.editingHistoryId = null; renderHistoryUI(); },
            },
          }, '取消')
        );
        listFrag.append(el('li', { className: 'history-item' }, form));
        requestAnimationFrame(() => { input.focus(); input.select(); });
        continue;
      }

      const badge = item.kind === 'gps'
        ? el('span', { className: 'badge lead gps' }, '定位')
        : (item.kind === 'point'
          ? el('span', { className: 'badge lead point' }, '地點')
          : el('span', { className: 'badge lead search' }, TAB_LABELS[item.tab] || '查詢'));

      const metaParts = [formatShortTime(item.ts)];
      if (item.kind === 'gps' && Number.isFinite(item.lat) && Number.isFinite(item.lng)) {
        metaParts.push(`${item.lat.toFixed(4)}, ${item.lng.toFixed(4)}`);
        if (item.accuracy) metaParts.push(`±${item.accuracy}m`);
      } else if (item.kind === 'point' && item.district) {
        metaParts.push(item.district);
      }

      listFrag.append(el('li', { className: 'history-item' },
        el('div', { className: 'history-main' },
          el('button', {
            className: 'history-title-btn',
            type: 'button',
            on: { click: () => applyHistoryEntry(item) },
          }, badge, item.label),
          el('div', { className: 'history-meta' }, metaParts.join('｜'))
        ),
        el('div', { className: 'history-actions' },
          el('button', {
            className: 'btn secondary sm', type: 'button',
            on: { click: () => applyHistoryEntry(item) },
          }, item.kind === 'search' ? '套用查詢' : '查看附近'),
          (item.kind === 'gps' || item.kind === 'point') && el('button', {
            className: 'btn secondary sm', type: 'button',
            on: { click: () => { state.editingHistoryId = item.id; renderHistoryUI(); } },
          }, '改名'),
          el('button', {
            className: 'btn danger sm', type: 'button',
            'aria-label': `刪除紀錄：${item.label}`,
            on: {
              click: () => {
                state.history = state.history.filter(i => i.id !== item.id);
                saveHistory();
                renderHistoryUI();
              },
            },
          }, '刪除')
        )
      ));
    }
    $('historyList').replaceChildren(listFrag);
  }

  /* ================= CSV Decode & Parse ================= */
  function decodeBytes(buffer) {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    } catch {
      return new TextDecoder('big5').decode(buffer);
    }
  }

  function parseCSV(text) {
    const clean = text.replace(/^\uFEFF/, '');
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;

    for (let i = 0; i < clean.length; i++) {
      const ch = clean[i];
      const next = clean[i + 1];
      if (inQuotes) {
        if (ch === '"' && next === '"') { field += '"'; i++; }
        else if (ch === '"') inQuotes = false;
        else field += ch;
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(field); field = '';
      } else if (ch === '\r' && next === '\n') {
        row.push(field); rows.push(row); row = []; field = ''; i++;
      } else if (ch === '\n' || ch === '\r') {
        row.push(field); rows.push(row); row = []; field = '';
      } else {
        field += ch;
      }
    }
    if (field.length > 0 || row.length > 0) { row.push(field); rows.push(row); }
    return rows.filter(r => r.some(c => c.trim() !== ''));
  }

  function findCol(header, aliases) {
    for (const name of aliases) {
      const i = header.indexOf(name);
      if (i !== -1) return i;
    }
    return -1;
  }

  function detectDatasetType(header, fileName = '', rows = []) {
    if (header.includes('抵達時間') && header.includes('地點')) return 'trucks';
    if (header.includes('大類別') && header.includes('子類別')) return 'guide';
    if (header.includes('分隊') && header.includes('備註') && header.includes('地址')) return 'limited';
    if ((header.includes('店名') || header.includes('廠商名稱')) && header.includes('地址')) return 'bags';
    if (header.includes('地址') && (header.includes('經度') || header.includes('緯度'))) {
      if (/130|商圈|景點|hotspot/i.test(fileName)) return 'bins_hotspot';
      const memoIdx = header.indexOf('備註');
      if (rows.length <= 250 && memoIdx !== -1) {
        const sample = rows.slice(1, 40).map(r => r[memoIdx] || '').join(' ');
        if (/\d+\s*處/.test(sample)) return 'bins_hotspot';
      }
      return 'bins';
    }
    return null;
  }

  function parseTimeToMinutes(raw) {
    const digits = String(raw ?? '').replace(/\D/g, '');
    if (digits.length < 3 || digits.length > 4) return null;
    const padded = digits.padStart(4, '0');
    const hh = Number(padded.slice(0, 2));
    const mm = Number(padded.slice(2, 4));
    if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
    return hh * 60 + mm;
  }

  function formatTime(raw, mins) {
    if (mins === null) return String(raw ?? '').trim() || '未提供';
    return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
  }

  function parseCoords(rawLat, rawLng) {
    let lat = parseFloat(rawLat);
    let lng = parseFloat(rawLng);
    if (Number.isFinite(lat) && Number.isFinite(lng) && lat > 100 && lng < 50) {
      [lat, lng] = [lng, lat];
    }
    return { lat: Number.isFinite(lat) ? lat : null, lng: Number.isFinite(lng) ? lng : null };
  }

  function hasValidTaipeiCoord(r) {
    return r.lat !== null && r.lng !== null &&
      r.lat >= 24.5 && r.lat <= 25.5 && r.lng >= 121.0 && r.lng <= 122.0;
  }

  function buildGoogleMapUrl({ lat, lng, district, address }) {
    if (lat !== null && lng !== null && lat >= 24.5 && lat <= 25.5 && lng >= 121.0 && lng <= 122.0) {
      return `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
    }
    const addr = String(address || '').trim();
    if (!addr) return '';
    const full = /臺北|台北/.test(addr) ? addr : `臺北市${district || ''}${addr}`;
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(full)}`;
  }

  function phoneHref(raw) {
    const text = String(raw || '').trim();
    if (!text) return '';
    const digits = text.split(/[\/、；;]/)[0].split(/[#分轉]/)[0].replace(/[^\d+]/g, '');
    return digits.length >= 6 ? `tel:${digits}` : '';
  }

  function makePhoneNode(raw, prefix = '') {
    const text = String(raw || '').trim();
    if (!text) return null;
    const href = phoneHref(text);
    if (href) return el('a', { className: 'link-btn', href }, `${prefix}${text}`);
    return el('span', { className: 'card-info' }, `${prefix}${text}`);
  }

  function parseDatasetRecords(type, rows) {
    const header = rows[0].map(h => h.trim());
    const records = [];
    const getter = (r, c) => (c >= 0 && r[c] !== undefined ? r[c].trim() : '');

    if (type === 'trucks') {
      const col = {
        district: findCol(header, ['行政區']), village: findCol(header, ['里別']),
        squad: findCol(header, ['分隊']), car: findCol(header, ['車號']),
        route: findCol(header, ['路線']), trip: findCol(header, ['車次']),
        arr: findCol(header, ['抵達時間']), dep: findCol(header, ['離開時間']),
        loc: findCol(header, ['地點']), lat: findCol(header, ['緯度']), lng: findCol(header, ['經度']),
      };
      for (let i = 1; i < rows.length; i++) {
        const r = rows[i];
        const { lat, lng } = parseCoords(getter(r, col.lat), getter(r, col.lng));
        const arrRaw = getter(r, col.arr), depRaw = getter(r, col.dep);
        const arrMin = parseTimeToMinutes(arrRaw), depMin = parseTimeToMinutes(depRaw);
        const rec = {
          _id: i, district: getter(r, col.district), village: getter(r, col.village),
          squad: getter(r, col.squad), car: getter(r, col.car), route: getter(r, col.route),
          trip: getter(r, col.trip), arrMin, depMin,
          arrStr: formatTime(arrRaw, arrMin), depStr: formatTime(depRaw, depMin),
          loc: getter(r, col.loc), lat, lng,
        };
        rec.key = [rec.district, rec.village, rec.squad, rec.car, rec.route, rec.trip, rec.loc].join(' ').toLowerCase();
        records.push(rec);
      }
    } else if (type === 'limited') {
      const col = {
        district: findCol(header, ['行政區']), squad: findCol(header, ['分隊']),
        phone: findCol(header, ['電話']), address: findCol(header, ['地址']),
        memo: findCol(header, ['備註']), lat: findCol(header, ['緯度']), lng: findCol(header, ['經度']),
      };
      for (let i = 1; i < rows.length; i++) {
        const r = rows[i];
        const { lat, lng } = parseCoords(getter(r, col.lat), getter(r, col.lng));
        const rec = {
          _id: i, district: getter(r, col.district), squad: getter(r, col.squad),
          phone: getter(r, col.phone), address: getter(r, col.address), memo: getter(r, col.memo),
          lat, lng,
        };
        rec.key = [rec.district, rec.squad, rec.phone, rec.address, rec.memo].join(' ').toLowerCase();
        records.push(rec);
      }
    } else if (type === 'bins' || type === 'bins_hotspot') {
      const col = {
        district: findCol(header, ['行政區']), address: findCol(header, ['地址']),
        lng: findCol(header, ['經度']), lat: findCol(header, ['緯度']),
        memo: findCol(header, ['備註']), unit: findCol(header, ['設置單位']),
      };
      const sourceType = type === 'bins_hotspot' ? 'hotspot' : 'main';
      for (let i = 1; i < rows.length; i++) {
        const r = rows[i];
        const { lat, lng } = parseCoords(getter(r, col.lat), getter(r, col.lng));
        const rec = {
          _id: i, sourceType, datasetKey: type,
          district: getter(r, col.district), address: getter(r, col.address),
          memo: getter(r, col.memo), unit: getter(r, col.unit), lat, lng,
        };
        rec.key = [rec.district, rec.address, rec.memo, rec.unit].join(' ').toLowerCase();
        records.push(rec);
      }
    } else if (type === 'bags') {
      const col = {
        name: findCol(header, ['店名', '廠商名稱']),
        district: findCol(header, ['行政區', '行政區域']),
        address: findCol(header, ['地址']), phone: findCol(header, ['電話']), mobile: findCol(header, ['行動電話']),
      };
      for (let i = 1; i < rows.length; i++) {
        const r = rows[i];
        const rec = {
          _id: i, name: getter(r, col.name), district: getter(r, col.district),
          address: getter(r, col.address), phone: getter(r, col.phone), mobile: getter(r, col.mobile),
        };
        rec.key = [rec.name, rec.district, rec.address, rec.phone, rec.mobile].join(' ').toLowerCase();
        records.push(rec);
      }
    } else if (type === 'guide') {
      const col = {
        category: findCol(header, ['大類別']), subCategory: findCol(header, ['子類別']),
        desc: findCol(header, ['說明']), time: findCol(header, ['回收時間']),
      };
      for (let i = 1; i < rows.length; i++) {
        const r = rows[i];
        const rec = {
          _id: i, category: getter(r, col.category), subCategory: getter(r, col.subCategory),
          desc: getter(r, col.desc), time: getter(r, col.time),
        };
        rec.key = [rec.category, rec.subCategory, rec.desc, rec.time].join(' ').toLowerCase();
        records.push(rec);
      }
    }
    return records;
  }

  /* ================= State & UI Sync ================= */
  function populateSelect(id, values, allLabel) {
    const sel = $(id);
    const prev = sel.value;
    const unique = [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-Hant'));
    const frag = document.createDocumentFragment();
    frag.append(el('option', { value: '' }, allLabel));
    for (const v of unique) frag.append(el('option', { value: v }, v));
    sel.replaceChildren(frag);
    if (unique.includes(prev)) sel.value = prev;
  }

  function refreshDropdowns(type) {
    if (type === 'trucks') populateSelect('trucksDistrict', state.data.trucks.map(r => r.district), '全部行政區');
    if (type === 'limited') populateSelect('limitedDistrict', state.data.limited.map(r => r.district), '全部行政區');
    if (type === 'bins' || type === 'bins_hotspot') {
      populateSelect('binsDistrict', [...state.data.bins, ...state.data.bins_hotspot].map(r => r.district), '全部行政區');
    }
    if (type === 'bags') populateSelect('bagsDistrict', state.data.bags.map(r => r.district), '全部行政區');
    if (type === 'guide') populateSelect('guideCategory', state.data.guide.map(r => r.category), '全部大類別');
    if (['trucks', 'limited', 'bins', 'bins_hotspot'].includes(type)) {
      populateSelect('mapDistrict', [
        ...state.data.trucks, ...state.data.limited, ...state.data.bins, ...state.data.bins_hotspot,
      ].map(r => r.district), '全部行政區');
    }
  }

  function applyDataset(type, csvText, sourceLabel, save = true) {
    const rows = parseCSV(csvText);
    if (rows.length < 2) throw new Error('檔案內容為空或格式不正確。');
    const parsed = parseDatasetRecords(type, rows);
    state.data[type] = parsed;
    const tabKey = DATASET_CONFIG[type].tab;
    state.limits[tabKey] = DATASET_CONFIG[type].pageSize;

    const manifestEntry = state.syncManifest?.files?.[DATASET_CONFIG[type].file];
    const updatedAt = manifestEntry?.updated_at && sourceLabel === '網站自動載入'
      ? manifestEntry.updated_at.replace('T', ' ').replace('+08:00', '')
      : new Date().toLocaleString('zh-TW', { hour12: false });
    state.meta[type] = { count: parsed.length, sourceLabel, updatedAt };

    let cacheWarn = '';
    if (save) {
      try {
        localStorage.setItem(STORAGE_PREFIX + 'raw_' + type, csvText);
        localStorage.setItem(STORAGE_PREFIX + 'meta_' + type, JSON.stringify(state.meta[type]));
      } catch {
        cacheWarn = '（瀏覽器快取限制或容量不足，本次仍可正常查詢）';
      }
    }
    refreshDropdowns(type);
    updateMetaUI();
    if (state.activeTab === tabKey) renderTab(tabKey);
    if (state.activeTab === 'map' && ['trucks', 'limited', 'bins', 'bins_hotspot'].includes(type)) {
      renderMapMarkers(true);
    }
    return { count: parsed.length, cacheWarn };
  }

  function updateMetaUI() {
    const loadedFiles = DATASET_KEYS.filter(k => state.data[k].length > 0).length;
    $('openDataBtn').textContent = `資料管理（${loadedFiles}/6）`;

    ['trucks', 'limited', 'bags', 'guide'].forEach(type => {
      $('meta-' + type).textContent = state.data[type].length > 0
        ? `${state.data[type].length.toLocaleString()} 筆`
        : '未匯入';
    });
    const binsTotal = state.data.bins.length + state.data.bins_hotspot.length;
    $('meta-bins').textContent = binsTotal > 0 ? `${binsTotal.toLocaleString()} 筆` : '未匯入';

    const mapPts = [...state.data.trucks, ...state.data.limited, ...state.data.bins, ...state.data.bins_hotspot]
      .filter(hasValidTaipeiCoord).length;
    $('meta-map').textContent = mapPts > 0 ? `${mapPts.toLocaleString()} 點` : '尚無座標';

    $('syncInfo').textContent = state.syncManifest?.last_updated_at
      ? `GitHub 自動同步時間：${state.syncManifest.last_updated_at.replace('T', ' ').replace('+08:00', '')}`
      : '';

    const gridFrag = document.createDocumentFragment();
    for (const type of DATASET_KEYS) {
      const cfg = DATASET_CONFIG[type];
      const m = state.meta[type];
      const savedUrl = state.customUrls[type] ?? cfg.defaultCsvUrl;
      const urlId = `url-input-${type}`;
      gridFrag.append(el('div', { className: 'ds-row' },
        el('div', {},
          el('div', { className: 'ds-name' }, cfg.label),
          el('div', { className: 'ds-sub' }, m
            ? `已載入 ${m.count.toLocaleString()} 筆｜${m.updatedAt}（${m.sourceLabel}）`
            : '尚未匯入資料')
        ),
        el('div', { className: 'field' },
          el('label', { for: urlId, className: 'sr-only' }, `${cfg.short} 下載網址`),
          el('input', {
            id: urlId, className: 'ds-url', type: 'url', value: savedUrl,
            placeholder: '選填：官方 CSV 下載網址',
            dataset: { urlType: type },
            on: {
              change: e => {
                state.customUrls[type] = e.target.value.trim();
                try { localStorage.setItem(URL_STORAGE_KEY, JSON.stringify(state.customUrls)); } catch {}
              },
            },
          })
        ),
        el('div', { className: 'ds-actions' },
          el('button', {
            className: 'btn secondary sm', type: 'button',
            on: { click: () => fetchDatasetByUrl(type) },
          }, '線上更新'),
          el('a', {
            className: 'btn secondary sm', href: cfg.pageUrl,
            target: '_blank', rel: 'noopener noreferrer',
          }, '資料頁'),
          el('button', {
            className: 'btn danger sm', type: 'button',
            on: { click: () => clearDataset(type) },
          }, '清除')
        )
      ));
    }
    $('datasetStatusGrid').replaceChildren(gridFrag);
  }

  /* ================= Filtering & Rendering ================= */
  const parseKeywords = id => $(id).value.trim().toLowerCase().split(/\s+/).filter(Boolean);

  function matchesTruckTime(r, mode, nowMin) {
    if (mode === 'all') return true;
    if (r.arrMin === null) return false;
    const endMin = r.depMin !== null ? r.depMin : r.arrMin;
    if (mode === 'now') return nowMin >= r.arrMin && nowMin <= endMin;
    const range = Number(mode);
    return (nowMin >= r.arrMin && nowMin <= endMin) || (r.arrMin > nowMin && r.arrMin - nowMin <= range);
  }

  function renderEmpty(listId, tabKey) {
    const hasAny = tabKey === 'bins'
      ? (state.data.bins.length + state.data.bins_hotspot.length > 0)
      : state.data[tabKey].length > 0;
    const msg = hasAny
      ? '找不到符合條件的資料，請嘗試放寬關鍵字或切換篩選條件。'
      : (tabKey === 'bins'
        ? '尚未匯入「臺北市行人專用清潔箱」CSV 檔案（主表與商圈 130 點皆可同時匯入）。'
        : `尚未匯入「${DATASET_CONFIG[tabKey].label}」CSV 檔案。`);
    const children = [el('p', {}, msg)];
    if (!hasAny) {
      children.push(el('button', {
        className: 'btn sm empty-cta', type: 'button',
        on: { click: openDataDialog },
      }, '開啟資料管理匯入 CSV'));
    }
    $(listId).replaceChildren(el('li', { className: 'empty' }, ...children));
  }

  function updateFooter(tabKey, total, shown) {
    $('count-' + tabKey).textContent = `符合 ${total.toLocaleString()} 筆（目前顯示 ${shown.toLocaleString()} 筆）`;
    $('more-' + tabKey).classList.toggle('hidden', total <= shown);
  }

  function renderTrucks() {
    updateClockAndNotice();
    const district = $('trucksDistrict').value;
    const kws = parseKeywords('trucksKeyword');
    const mode = $('trucksTime').value;
    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();

    const filtered = state.data.trucks.filter(r => {
      if (district && r.district !== district) return false;
      if (kws.length && !kws.every(kw => r.key.includes(kw))) return false;
      return matchesTruckTime(r, mode, nowMin);
    });
    if (mode !== 'all') filtered.sort((a, b) => (a.arrMin ?? 9999) - (b.arrMin ?? 9999));

    const showing = filtered.slice(0, state.limits.trucks);
    updateFooter('trucks', filtered.length, showing.length);
    if (!showing.length) { renderEmpty('list-trucks', 'trucks'); return; }

    const frag = document.createDocumentFragment();
    for (const r of showing) {
      const endMin = r.depMin !== null ? r.depMin : r.arrMin;
      let badge = null;
      if (r.arrMin !== null && nowMin >= r.arrMin && nowMin <= endMin) {
        badge = el('span', { className: 'badge live' }, '清運中');
      } else if (r.arrMin !== null && r.arrMin > nowMin && r.arrMin - nowMin <= 30) {
        badge = el('span', { className: 'badge soon' }, `${r.arrMin - nowMin} 分後到`);
      }
      const infoParts = [`${r.district} ${r.village}`.trim()];
      if (r.squad) infoParts.push(r.squad);
      if (r.route) infoParts.push(`路線：${r.route}${r.trip ? `（${r.trip}）` : ''}`);
      if (r.car) infoParts.push(`車號：${r.car}`);

      const mapUrl = buildGoogleMapUrl({ lat: r.lat, lng: r.lng, district: r.district, address: r.loc });
      frag.append(el('li', { className: 'card' },
        el('div', { className: 'card-main' },
          el('div', { className: 'card-title' }, r.loc, badge),
          el('div', { className: 'card-info' }, infoParts.join('｜'))
        ),
        el('div', { className: 'card-side' },
          el('div', { className: 'time-str' }, `${r.arrStr} – ${r.depStr}`),
          el('div', { className: 'card-links' },
            hasValidTaipeiCoord(r) && el('button', {
              className: 'link-btn', type: 'button',
              on: { click: () => focusOnMap('trucks', r._id, r) },
            }, '在地圖查看'),
            mapUrl && el('a', {
              className: 'link-btn', href: mapUrl,
              target: '_blank', rel: 'noopener noreferrer',
              on: { click: () => recordSearchHistory('trucks') },
            }, 'Google 地圖')
          )
        )
      ));
    }
    $('list-trucks').replaceChildren(frag);
  }

  function renderLimited() {
    const district = $('limitedDistrict').value;
    const kws = parseKeywords('limitedKeyword');
    const memoMode = $('limitedMemoFilter').value;

    const filtered = state.data.limited.filter(r => {
      if (district && r.district !== district) return false;
      if (kws.length && !kws.every(kw => r.key.includes(kw))) return false;
      if (memoMode === 'exclude_no_food' && NO_FOOD_RE.test(r.memo)) return false;
      if (memoMode === 'daily' && !r.memo.includes('每日')) return false;
      return true;
    });

    const showing = filtered.slice(0, state.limits.limited);
    updateFooter('limited', filtered.length, showing.length);
    if (!showing.length) { renderEmpty('list-limited', 'limited'); return; }

    const frag = document.createDocumentFragment();
    for (const r of showing) {
      const noFood = NO_FOOD_RE.test(r.memo);
      const mapUrl = buildGoogleMapUrl({ lat: r.lat, lng: r.lng, district: r.district, address: r.address });
      frag.append(el('li', { className: 'card' },
        el('div', { className: 'card-main' },
          el('div', { className: 'card-title' },
            r.squad || r.address,
            noFood && el('span', { className: 'badge warn' }, '標示不含廚餘')
          ),
          el('div', { className: 'card-info' }, `${r.district}｜${r.address}`),
          r.memo && el('div', { className: 'card-memo' }, r.memo)
        ),
        el('div', { className: 'card-side' },
          r.phone && el('div', {}, makePhoneNode(r.phone)),
          el('div', { className: 'card-links' },
            hasValidTaipeiCoord(r) && el('button', {
              className: 'link-btn', type: 'button',
              on: { click: () => focusOnMap('limited', r._id, r) },
            }, '在地圖查看'),
            mapUrl && el('a', {
              className: 'link-btn', href: mapUrl,
              target: '_blank', rel: 'noopener noreferrer',
              on: { click: () => recordSearchHistory('limited') },
            }, 'Google 地圖')
          )
        )
      ));
    }
    $('list-limited').replaceChildren(frag);
  }

  function renderBins() {
    const district = $('binsDistrict').value;
    const kws = parseKeywords('binsKeyword');
    const src = $('binsSource').value;
    const all = [...state.data.bins, ...state.data.bins_hotspot];

    const filtered = all.filter(r => {
      if (src !== 'all' && r.sourceType !== src) return false;
      if (district && r.district !== district) return false;
      if (kws.length && !kws.every(kw => r.key.includes(kw))) return false;
      return true;
    });

    const showing = filtered.slice(0, state.limits.bins);
    updateFooter('bins', filtered.length, showing.length);
    if (!showing.length) { renderEmpty('list-bins', 'bins'); return; }

    const frag = document.createDocumentFragment();
    for (const r of showing) {
      const badge = r.sourceType === 'hotspot'
        ? el('span', { className: 'badge hotspot' }, '景點商圈 130 點')
        : el('span', { className: 'badge bin' }, '環保局主表');
      const mapUrl = buildGoogleMapUrl({ lat: r.lat, lng: r.lng, district: r.district, address: r.address });
      frag.append(el('li', { className: 'card' },
        el('div', { className: 'card-main' },
          el('div', { className: 'card-title' }, r.address || '未提供地址', badge),
          el('div', { className: 'card-info' },
            `${r.district || '未分類行政區'}${r.unit ? `｜設置單位：${r.unit}` : ''}`
          ),
          r.memo && el('div', { className: 'card-memo' }, r.memo)
        ),
        el('div', { className: 'card-side' },
          el('div', { className: 'card-links' },
            hasValidTaipeiCoord(r) && el('button', {
              className: 'link-btn', type: 'button',
              on: { click: () => focusOnMap(r.datasetKey, r._id, r) },
            }, '在地圖查看'),
            mapUrl && el('a', {
              className: 'link-btn', href: mapUrl,
              target: '_blank', rel: 'noopener noreferrer',
              on: { click: () => recordSearchHistory('bins') },
            }, 'Google 地圖')
          )
        )
      ));
    }
    $('list-bins').replaceChildren(frag);
  }

  function renderBags() {
    const district = $('bagsDistrict').value;
    const kws = parseKeywords('bagsKeyword');
    const filtered = state.data.bags.filter(r => {
      if (district && r.district !== district) return false;
      if (kws.length && !kws.every(kw => r.key.includes(kw))) return false;
      return true;
    });

    const showing = filtered.slice(0, state.limits.bags);
    updateFooter('bags', filtered.length, showing.length);
    if (!showing.length) { renderEmpty('list-bags', 'bags'); return; }

    const frag = document.createDocumentFragment();
    for (const r of showing) {
      const mapUrl = buildGoogleMapUrl({ lat: null, lng: null, district: r.district, address: r.address });
      frag.append(el('li', { className: 'card' },
        el('div', { className: 'card-main' },
          el('div', { className: 'card-title' }, r.name),
          el('div', { className: 'card-info' }, `${r.district}｜${r.address}`)
        ),
        el('div', { className: 'card-side' },
          el('div', { className: 'card-links' },
            r.phone && makePhoneNode(r.phone),
            r.mobile && makePhoneNode(r.mobile, '手機 ')
          ),
          el('div', { className: 'card-links' },
            mapUrl && el('a', {
              className: 'link-btn', href: mapUrl,
              target: '_blank', rel: 'noopener noreferrer',
              on: { click: () => recordSearchHistory('bags') },
            }, 'Google 地圖')
          )
        )
      ));
    }
    $('list-bags').replaceChildren(frag);
  }

  function renderGuide() {
    const cat = $('guideCategory').value;
    const kws = parseKeywords('guideKeyword');
    const filtered = state.data.guide.filter(r => {
      if (cat && r.category !== cat) return false;
      if (kws.length && !kws.every(kw => r.key.includes(kw))) return false;
      return true;
    });

    const showing = filtered.slice(0, state.limits.guide);
    updateFooter('guide', filtered.length, showing.length);
    if (!showing.length) { renderEmpty('list-guide', 'guide'); return; }

    const frag = document.createDocumentFragment();
    for (const r of showing) {
      frag.append(el('li', { className: 'card' },
        el('div', { className: 'card-main' },
          el('div', { className: 'card-title' },
            el('span', { className: 'badge tag lead' }, r.category || '未分類'),
            r.subCategory || '—'
          ),
          r.desc && el('div', { className: 'card-memo' }, r.desc)
        ),
        el('div', { className: 'card-side' },
          r.time
            ? el('span', { className: 'badge live' }, r.time)
            : el('span', { className: 'card-info' }, '未提供回收時間')
        )
      ));
    }
    $('list-guide').replaceChildren(frag);
  }

  function renderTab(tabId) {
    if (tabId === 'trucks') renderTrucks();
    else if (tabId === 'limited') renderLimited();
    else if (tabId === 'bins') renderBins();
    else if (tabId === 'bags') renderBags();
    else if (tabId === 'guide') renderGuide();
    else if (tabId === 'map' && initMap()) {
      requestAnimationFrame(() => {
        mapInstance.invalidateSize();
        renderMapMarkers(markerByKey.size === 0);
      });
    }
  }

  /* ================= Leaflet Map ================= */
  function initMap() {
    if (mapInstance) return true;
    if (typeof window.L === 'undefined') {
      $('map').classList.add('hidden');
      $('mapOffline').classList.remove('hidden');
      $('mapStatus').textContent = '地圖函式庫載入失敗（離線或外部 CDN 受阻）。';
      return false;
    }
    mapInstance = L.map('map', { zoomControl: true }).setView(TAIPEI_CENTER, 12);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(mapInstance);

    hasCluster = typeof L.markerClusterGroup === 'function';
    markerLayer = hasCluster
      ? L.markerClusterGroup({ chunkedLoading: true, maxClusterRadius: 48, disableClusteringAtZoom: 17 })
      : L.layerGroup();
    markerLayer.addTo(mapInstance);
    return true;
  }

  function createShapeIcon(colorClass, shapeClass) {
    const dot = el('div', { className: `mwg-dot ${shapeClass} ${colorClass}` });
    return L.divIcon({
      className: 'mwg-marker-icon',
      html: dot,
      iconSize: [14, 14],
      iconAnchor: [7, 7],
      popupAnchor: [0, -8],
    });
  }

  function renderMapMarkers(autoFit = false) {
    if (!initMap()) return;
    markerLayer.clearLayers();
    markerByKey.clear();

    const district = $('mapDistrict').value;
    const kws = parseKeywords('mapKeyword');
    const timeMode = $('mapTime').value;
    const showTrucks = $('mapShowTrucks').checked;
    const showLimited = $('mapShowLimited').checked;
    const showBins = $('mapShowBins').checked;
    const excludeNoFood = $('mapExcludeNoFood').checked;

    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const markers = [];
    const bounds = [];
    let truckCount = 0, limitedCount = 0, binCount = 0;
    let truncated = false;

    if (showLimited) {
      for (const r of state.data.limited) {
        if (!hasValidTaipeiCoord(r)) continue;
        if (district && r.district !== district) continue;
        if (kws.length && !kws.every(kw => r.key.includes(kw))) continue;
        const noFood = NO_FOOD_RE.test(r.memo);
        if (excludeNoFood && noFood) continue;

        const mapUrl = buildGoogleMapUrl({ lat: r.lat, lng: r.lng, district: r.district, address: r.address });
        const tel = phoneHref(r.phone);
        const popupNode = el('div', { className: 'popup-box' },
          el('div', { className: 'popup-title' }, `[限時收受點] ${r.squad || r.address}`),
          el('div', {}, `${r.district}｜${r.address}`),
          r.memo && el('div', { className: 'popup-memo' }, r.memo),
          el('div', { className: 'popup-actions' },
            tel && el('a', { href: tel }, `撥號 ${r.phone}`),
            mapUrl && el('a', { href: mapUrl, target: '_blank', rel: 'noopener noreferrer' }, 'Google 地圖導航')
          )
        );
        const m = L.marker([r.lat, r.lng], {
          icon: createShapeIcon(noFood ? 'legend-limited-nofood' : 'legend-limited', 'shape-diamond'),
        }).bindPopup(popupNode);
        markerByKey.set(`limited:${r._id}`, m);
        markers.push(m);
        bounds.push([r.lat, r.lng]);
        limitedCount++;
      }
    }

    if (showBins) {
      for (const r of [...state.data.bins, ...state.data.bins_hotspot]) {
        if (!hasValidTaipeiCoord(r)) continue;
        if (district && r.district !== district) continue;
        if (kws.length && !kws.every(kw => r.key.includes(kw))) continue;
        if (!hasCluster && markers.length >= MAX_UNCLUSTERED_MARKERS) { truncated = true; break; }

        const isHot = r.sourceType === 'hotspot';
        const mapUrl = buildGoogleMapUrl({ lat: r.lat, lng: r.lng, district: r.district, address: r.address });
        const popupNode = el('div', { className: 'popup-box' },
          el('div', { className: 'popup-title' }, `[${isHot ? '商圈130點' : '行人清潔箱'}] ${r.address}`),
          el('div', {}, `${r.district}${r.unit ? `｜${r.unit}` : ''}`),
          r.memo && el('div', { className: 'popup-memo' }, r.memo),
          el('div', { className: 'popup-actions' },
            mapUrl && el('a', { href: mapUrl, target: '_blank', rel: 'noopener noreferrer' }, 'Google 地圖導航')
          )
        );
        const m = L.marker([r.lat, r.lng], {
          icon: createShapeIcon(isHot ? 'legend-bin-hotspot' : 'legend-bin-main', 'shape-square'),
        }).bindPopup(popupNode);
        markerByKey.set(`${r.datasetKey}:${r._id}`, m);
        markers.push(m);
        bounds.push([r.lat, r.lng]);
        binCount++;
      }
    }

    if (showTrucks && !truncated) {
      for (const r of state.data.trucks) {
        if (!hasValidTaipeiCoord(r)) continue;
        if (district && r.district !== district) continue;
        if (kws.length && !kws.every(kw => r.key.includes(kw))) continue;
        if (!matchesTruckTime(r, timeMode, nowMin)) continue;
        if (!hasCluster && markers.length >= MAX_UNCLUSTERED_MARKERS) { truncated = true; break; }

        const endMin = r.depMin !== null ? r.depMin : r.arrMin;
        let colorClass = 'legend-truck-idle', tagText = '';
        if (r.arrMin !== null && nowMin >= r.arrMin && nowMin <= endMin) {
          colorClass = 'legend-truck-live'; tagText = '（清運中）';
        } else if (r.arrMin !== null && r.arrMin > nowMin && r.arrMin - nowMin <= 30) {
          colorClass = 'legend-truck-soon'; tagText = `（${r.arrMin - nowMin} 分後到）`;
        }
        const mapUrl = buildGoogleMapUrl({ lat: r.lat, lng: r.lng, district: r.district, address: r.loc });
        const infoParts = [`${r.district} ${r.village}`.trim()];
        if (r.squad) infoParts.push(r.squad);
        const routeText = [r.route ? `路線：${r.route}${r.trip ? `（${r.trip}）` : ''}` : '', r.car ? `車號：${r.car}` : '']
          .filter(Boolean).join('｜');

        const popupNode = el('div', { className: 'popup-box' },
          el('div', { className: 'popup-title' }, `${r.loc}${tagText}`),
          el('div', {}, el('strong', {}, `${r.arrStr} – ${r.depStr}`)),
          el('div', {}, infoParts.join('｜')),
          routeText && el('div', {}, routeText),
          el('div', { className: 'popup-actions' },
            mapUrl && el('a', { href: mapUrl, target: '_blank', rel: 'noopener noreferrer' }, 'Google 地圖導航')
          )
        );
        const m = L.marker([r.lat, r.lng], {
          icon: createShapeIcon(colorClass, 'shape-circle'),
        }).bindPopup(popupNode);
        markerByKey.set(`trucks:${r._id}`, m);
        markers.push(m);
        bounds.push([r.lat, r.lng]);
        truckCount++;
      }
    }

    if (hasCluster) markerLayer.addLayers(markers);
    else markers.forEach(m => markerLayer.addLayer(m));

    const totalLoaded = state.data.trucks.length + state.data.limited.length +
      state.data.bins.length + state.data.bins_hotspot.length;
    if (!totalLoaded) {
      $('mapStatus').textContent = '請先至「資料管理」匯入垃圾車、限時收受點或行人清潔箱 CSV。';
    } else {
      let msg = `地圖顯示：垃圾車 ${truckCount.toLocaleString()} 點、限時收受點 ${limitedCount.toLocaleString()} 點、行人清潔箱 ${binCount.toLocaleString()} 點`;
      if (truncated) msg += `（聚合套件未載入，已上限顯示 ${MAX_UNCLUSTERED_MARKERS} 點）`;
      $('mapStatus').textContent = msg;
    }
    if (autoFit && bounds.length > 0) {
      mapInstance.fitBounds(bounds, { padding: [30, 30], maxZoom: 16 });
    }
  }

  function focusOnMap(type, id, record = null) {
    if (record) recordPointHistory(type, record);
    if (type === 'trucks') $('mapShowTrucks').checked = true;
    if (type === 'limited') $('mapShowLimited').checked = true;
    if (type === 'bins' || type === 'bins_hotspot') $('mapShowBins').checked = true;

    switchTab('map', { focusTab: false, skipTransition: true, skipAutoRender: true });
    if (!initMap()) return;

    setTimeout(() => {
      mapInstance.invalidateSize();
      renderMapMarkers(false);
      let target = markerByKey.get(`${type}:${id}`);
      if (!target) {
        $('mapDistrict').value = '';
        $('mapKeyword').value = '';
        $('mapTime').value = 'all';
        $('mapExcludeNoFood').checked = false;
        renderMapMarkers(false);
        target = markerByKey.get(`${type}:${id}`);
      }
      if (!target) return;
      if (hasCluster && typeof markerLayer.zoomToShowLayer === 'function') {
        markerLayer.zoomToShowLayer(target, () => target.openPopup());
      } else {
        mapInstance.setView(target.getLatLng(), 17);
        target.openPopup();
      }
    }, 100);
  }

  function locateMe() {
    if (!initMap()) return;
    if (!navigator.geolocation) {
      $('mapStatus').textContent = '你的瀏覽器不支援地理定位功能。';
      return;
    }
    $('mapStatus').textContent = '正在取得目前位置...';
    navigator.geolocation.getCurrentPosition(
      pos => {
        const { latitude, longitude, accuracy } = pos.coords;
        const entry = recordGpsHistory(latitude, longitude, accuracy);
        showPinnedLocationOnMap(latitude, longitude, entry.label, entry.accuracy, NEARBY_RADIUS_M);
      },
      err => {
        $('mapStatus').textContent = `定位失敗：${err.message}（若以本地 file:/// 開啟，請改用 localhost 或 GitHub Pages HTTPS）。`;
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }

  /* ================= Accessible Tabs ================= */
  function applyTabDOM(tabId, focusTab, skipAutoRender = false) {
    state.activeTab = tabId;
    for (const id of TAB_IDS) {
      const btn = $('tab-' + id);
      const panel = $('panel-' + id);
      const isActive = id === tabId;
      btn.setAttribute('aria-selected', String(isActive));
      btn.setAttribute('tabindex', isActive ? '0' : '-1');
      if (isActive) {
        panel.removeAttribute('hidden');
        if (focusTab) btn.focus();
      } else {
        panel.setAttribute('hidden', 'until-found');
      }
    }
    try { history.replaceState(null, '', '#' + tabId); } catch {}
    if (!skipAutoRender) renderTab(tabId);
  }

  function switchTab(tabId, { focusTab = false, skipTransition = false, skipAutoRender = false } = {}) {
    if (!TAB_IDS.includes(tabId)) return;
    const canTransition = !skipTransition && tabId !== 'map' && state.activeTab !== 'map' &&
      !prefersReducedMotion() && typeof document.startViewTransition === 'function';
    if (canTransition) {
      document.startViewTransition(() => applyTabDOM(tabId, focusTab, skipAutoRender));
    } else {
      applyTabDOM(tabId, focusTab, skipAutoRender);
    }
  }

  /* ================= Native <dialog> Helpers ================= */
  function bindDialogBackdrop(dialogEl) {
    dialogEl.addEventListener('click', e => {
      if (e.target !== dialogEl) return;
      const rect = dialogEl.getBoundingClientRect();
      const inside = e.clientX >= rect.left && e.clientX <= rect.right &&
        e.clientY >= rect.top && e.clientY <= rect.bottom;
      if (!inside) dialogEl.close();
    });
  }

  const dataDialog = $('dataDialog');
  const historyDialog = $('historyDialog');
  bindDialogBackdrop(dataDialog);
  bindDialogBackdrop(historyDialog);

  function openDataDialog() {
    if (!dataDialog.open) dataDialog.showModal();
  }
  function openHistoryDialog() {
    state.editingHistoryId = null;
    renderHistoryUI();
    if (!historyDialog.open) historyDialog.showModal();
  }

  /* ================= File I/O & Hosted Auto-load ================= */
  async function handleFiles(fileList) {
    const files = [...fileList];
    if (!files.length) return;
    setLoading(true, `正在解析 ${files.length} 個檔案...`);
    const okMsgs = [], errMsgs = [];

    for (const file of files) {
      await yieldToMain();
      try {
        const text = decodeBytes(await file.arrayBuffer());
        const rows = parseCSV(text);
        if (rows.length < 2) throw new Error('資料筆數不足');
        const header = rows[0].map(h => h.trim());
        const type = detectDatasetType(header, file.name, rows);
        if (!type) throw new Error(`無法辨識欄位（讀到：${header.slice(0, 6).join('、')}）`);
        const res = applyDataset(type, text, file.name, true);
        okMsgs.push(`${DATASET_CONFIG[type].short}（${res.count} 筆）${res.cacheWarn}`);
        if (files.length === 1 && state.activeTab !== 'map') {
          switchTab(DATASET_CONFIG[type].tab, { skipTransition: true });
        }
      } catch (err) {
        errMsgs.push(`${file.name}：${err.message}`);
      }
    }

    setLoading(false);
    if (okMsgs.length && !errMsgs.length) {
      setBanner('ok', `匯入成功：${okMsgs.join('、')}`, { inDialog: true });
    } else if (okMsgs.length) {
      setBanner('warn', `部分成功｜成功：${okMsgs.join('、')}｜失敗：${errMsgs.join('；')}`, { inDialog: true });
    } else {
      setBanner('error', `匯入失敗：${errMsgs.join('；')}`, { inDialog: true });
    }
  }

  async function fetchDatasetByUrl(type) {
    const url = ($('url-input-' + type)?.value || '').trim();
    if (!url || !safeUrl(url)) {
      setBanner('error', `「${DATASET_CONFIG[type].short}」尚未填入有效的下載網址。`, { inDialog: true, showGlobal: false });
      return;
    }
    state.customUrls[type] = url;
    try { localStorage.setItem(URL_STORAGE_KEY, JSON.stringify(state.customUrls)); } catch {}
    setLoading(true, `正在下載「${DATASET_CONFIG[type].short}」...`);

    const { signal, cleanup } = createTimeoutSignal(20000);
    try {
      const res = await fetch(url, { cache: 'no-store', signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = decodeBytes(await res.arrayBuffer());
      const result = applyDataset(type, text, '線上更新', true);
      setBanner('ok', `線上更新成功：${DATASET_CONFIG[type].short}（${result.count} 筆）${result.cacheWarn}`, { inDialog: true });
    } catch (err) {
      setBanner('error', `「${DATASET_CONFIG[type].short}」線上更新失敗（可能為 CORS 限制、逾時或網址異動）：${err.message}`, { inDialog: true, showGlobal: false });
    } finally {
      cleanup();
      setLoading(false);
    }
  }

  function clearDataset(type) {
    state.data[type] = [];
    state.meta[type] = null;
    state.limits[DATASET_CONFIG[type].tab] = DATASET_CONFIG[type].pageSize;
    try {
      localStorage.removeItem(STORAGE_PREFIX + 'raw_' + type);
      localStorage.removeItem(STORAGE_PREFIX + 'meta_' + type);
    } catch {}
    refreshDropdowns(type);
    updateMetaUI();
    renderTab(state.activeTab);
    setBanner('info', `已清除「${DATASET_CONFIG[type].short}」快取。`, { inDialog: true });
  }

  async function tryAutoLoadHostedData() {
    if (!location.protocol.startsWith('http')) return;

    const statusTimeout = createTimeoutSignal(8000);
    try {
      const sRes = await fetch('./data/status.json', { cache: 'no-cache', signal: statusTimeout.signal });
      if (sRes.ok) state.syncManifest = await sRes.json();
    } catch {} finally {
      statusTimeout.cleanup();
    }

    const loaded = [];
    await Promise.allSettled(DATASET_KEYS.map(async type => {
      const { signal, cleanup } = createTimeoutSignal(15000);
      try {
        const res = await fetch(DATASET_CONFIG[type].autoPath, { cache: 'no-cache', signal });
        if (!res.ok) return;
        const text = decodeBytes(await res.arrayBuffer());
        const rows = parseCSV(text);
        if (rows.length < 2) return;
        applyDataset(type, text, '網站自動載入', true);
        loaded.push(DATASET_CONFIG[type].short);
      } catch {} finally {
        cleanup();
      }
    }));

    if (loaded.length) {
      const ts = state.syncManifest?.last_updated_at
        ? `（同步時間：${state.syncManifest.last_updated_at.replace('T', ' ').replace('+08:00', '')}）`
        : '';
      setBanner('ok', `已自動載入 ${loaded.length} 份資料${ts}。`);
    }
  }

  /* ================= Event Wiring ================= */
  $('themeBtn').addEventListener('click', () => {
    const next = THEME_ORDER[(THEME_ORDER.indexOf(state.theme) + 1) % THEME_ORDER.length];
    applyTheme(next);
  });

  if (!('commandForElement' in HTMLButtonElement.prototype)) {
    $('openDataBtn').addEventListener('click', openDataDialog);
    $('openHistoryBtn').addEventListener('click', openHistoryDialog);
  }
  $('bannerOpenDataBtn').addEventListener('click', openDataDialog);

  $('historyFilterGroup').addEventListener('click', e => {
    const btn = e.target.closest('[data-history-filter]');
    if (!btn) return;
    state.historyFilter = btn.dataset.historyFilter;
    state.editingHistoryId = null;
    renderHistoryUI();
  });

  $('clearHistoryBtn').addEventListener('click', () => {
    state.history = [];
    state.editingHistoryId = null;
    saveHistory();
    renderHistoryUI();
  });

  const tablist = document.querySelector('[role="tablist"]');
  tablist.addEventListener('click', e => {
    const btn = e.target.closest('[role="tab"]');
    if (btn) switchTab(btn.dataset.tab);
  });
  tablist.addEventListener('keydown', e => {
    const currentIdx = TAB_IDS.indexOf(state.activeTab);
    let nextIdx = -1;
    if (e.key === 'ArrowRight') nextIdx = (currentIdx + 1) % TAB_IDS.length;
    else if (e.key === 'ArrowLeft') nextIdx = (currentIdx - 1 + TAB_IDS.length) % TAB_IDS.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = TAB_IDS.length - 1;
    if (nextIdx !== -1) {
      e.preventDefault();
      switchTab(TAB_IDS[nextIdx], { focusTab: true });
    }
  });

  for (const id of TAB_IDS) {
    $('panel-' + id).addEventListener('beforematch', () => switchTab(id, { focusTab: false, skipTransition: true }));
  }

  document.querySelectorAll('[data-jump]').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.jump));
  });

  $('multiCsvInput').addEventListener('change', e => {
    handleFiles(e.target.files);
    e.target.value = '';
  });

  $('clearAllBtn').addEventListener('click', () => {
    DATASET_KEYS.forEach(type => {
      state.data[type] = [];
      state.meta[type] = null;
      try {
        localStorage.removeItem(STORAGE_PREFIX + 'raw_' + type);
        localStorage.removeItem(STORAGE_PREFIX + 'meta_' + type);
      } catch {}
      refreshDropdowns(type);
    });
    LIST_TABS.forEach(t => { state.limits[t] = DATASET_CONFIG[t].pageSize; });
    updateMetaUI();
    renderTab(state.activeTab);
    setBanner('info', '已清除全部資料快取（你的查詢與定位紀錄仍保留）。', { inDialog: true });
  });

  const dropZone = $('dropZone');
  ['dragenter', 'dragover'].forEach(ev => dropZone.addEventListener(ev, e => {
    e.preventDefault(); dropZone.classList.add('dragover');
  }));
  ['dragleave', 'drop'].forEach(ev => dropZone.addEventListener(ev, e => {
    e.preventDefault(); dropZone.classList.remove('dragover');
  }));
  dropZone.addEventListener('drop', e => handleFiles(e.dataTransfer.files));

  document.querySelectorAll('.chips').forEach(group => {
    const targetId = group.dataset.target;
    if (!targetId) return;
    const tab = targetId.startsWith('bags') ? 'bags' : 'guide';
    group.addEventListener('click', e => {
      const chip = e.target.closest('.chip');
      if (!chip) return;
      $(targetId).value = chip.dataset.val;
      syncChipPressed(targetId);
      state.limits[tab] = DATASET_CONFIG[tab].pageSize;
      renderTab(tab);
      if (chip.dataset.val) recordSearchHistory(tab);
    });
    $(targetId).addEventListener('input', () => syncChipPressed(targetId));
  });

  const timers = {};
  function bindDebounced(id, handler) {
    $(id).addEventListener('input', () => {
      clearTimeout(timers[id]);
      timers[id] = setTimeout(handler, 150);
    });
  }

  ['trucksDistrict', 'trucksTime'].forEach(id => $(id).addEventListener('change', () => {
    state.limits.trucks = DATASET_CONFIG.trucks.pageSize;
    if (state.activeTab === 'trucks') renderTrucks();
    recordSearchHistory('trucks');
  }));
  bindDebounced('trucksKeyword', () => {
    state.limits.trucks = DATASET_CONFIG.trucks.pageSize;
    if (state.activeTab === 'trucks') renderTrucks();
  });
  $('trucksKeyword').addEventListener('change', () => recordSearchHistory('trucks'));

  ['limitedDistrict', 'limitedMemoFilter'].forEach(id => $(id).addEventListener('change', () => {
    state.limits.limited = DATASET_CONFIG.limited.pageSize;
    if (state.activeTab === 'limited') renderLimited();
    recordSearchHistory('limited');
  }));
  bindDebounced('limitedKeyword', () => {
    state.limits.limited = DATASET_CONFIG.limited.pageSize;
    if (state.activeTab === 'limited') renderLimited();
  });
  $('limitedKeyword').addEventListener('change', () => recordSearchHistory('limited'));

  ['binsDistrict', 'binsSource'].forEach(id => $(id).addEventListener('change', () => {
    state.limits.bins = DATASET_CONFIG.bins.pageSize;
    if (state.activeTab === 'bins') renderBins();
    recordSearchHistory('bins');
  }));
  bindDebounced('binsKeyword', () => {
    state.limits.bins = DATASET_CONFIG.bins.pageSize;
    if (state.activeTab === 'bins') renderBins();
  });
  $('binsKeyword').addEventListener('change', () => recordSearchHistory('bins'));

  $('bagsDistrict').addEventListener('change', () => {
    state.limits.bags = DATASET_CONFIG.bags.pageSize;
    if (state.activeTab === 'bags') renderBags();
    recordSearchHistory('bags');
  });
  bindDebounced('bagsKeyword', () => {
    state.limits.bags = DATASET_CONFIG.bags.pageSize;
    if (state.activeTab === 'bags') renderBags();
  });
  $('bagsKeyword').addEventListener('change', () => recordSearchHistory('bags'));

  $('guideCategory').addEventListener('change', () => {
    state.limits.guide = DATASET_CONFIG.guide.pageSize;
    if (state.activeTab === 'guide') renderGuide();
    recordSearchHistory('guide');
  });
  bindDebounced('guideKeyword', () => {
    state.limits.guide = DATASET_CONFIG.guide.pageSize;
    if (state.activeTab === 'guide') renderGuide();
  });
  $('guideKeyword').addEventListener('change', () => recordSearchHistory('guide'));

  ['mapDistrict', 'mapTime', 'mapShowTrucks', 'mapShowLimited', 'mapShowBins', 'mapExcludeNoFood'].forEach(id => {
    $(id).addEventListener('change', () => {
      renderMapMarkers(id === 'mapDistrict');
      recordSearchHistory('map');
    });
  });
  bindDebounced('mapKeyword', () => renderMapMarkers(true));
  $('mapKeyword').addEventListener('change', () => recordSearchHistory('map'));
  $('mapLocateBtn').addEventListener('click', locateMe);
  $('mapFitBtn').addEventListener('click', () => renderMapMarkers(true));
  $('mapRefreshBtn').addEventListener('click', () => { updateClockAndNotice(); renderMapMarkers(false); });

  LIST_TABS.forEach(tabKey => {
    $('more-' + tabKey).addEventListener('click', () => {
      state.limits[tabKey] += DATASET_CONFIG[tabKey].pageSize;
      renderTab(tabKey);
    });
  });

  /* ================= Boot ================= */
  async function boot() {
    try { applyTheme(localStorage.getItem(THEME_STORAGE_KEY) || 'system', false); } catch { applyTheme('system', false); }
    try { state.customUrls = JSON.parse(localStorage.getItem(URL_STORAGE_KEY) || '{}'); } catch { state.customUrls = {}; }
    state.history = loadHistory();

    const initialHash = location.hash.replace('#', '');
    if (TAB_IDS.includes(initialHash)) applyTabDOM(initialHash, false);

    updateClockAndNotice();
    let restored = 0;
    for (const type of DATASET_KEYS) {
      try {
        const raw = localStorage.getItem(STORAGE_PREFIX + 'raw_' + type);
        if (!raw) continue;
        await yieldToMain();
        const rows = parseCSV(raw);
        if (rows.length >= 2) {
          state.data[type] = parseDatasetRecords(type, rows);
          state.meta[type] = JSON.parse(localStorage.getItem(STORAGE_PREFIX + 'meta_' + type) || 'null') || {
            count: state.data[type].length, sourceLabel: '本地快取', updatedAt: '未知',
          };
          refreshDropdowns(type);
          restored++;
        }
      } catch {}
    }

    updateMetaUI();
    renderHistoryUI();
    renderTab(state.activeTab);
    if (restored > 0) setBanner('ok', `已從瀏覽器快取載入 ${restored} / 6 份資料，可離線查詢。`);

    await tryAutoLoadHostedData();

    setInterval(() => {
      updateClockAndNotice();
      if (state.activeTab === 'trucks' && state.data.trucks.length > 0) renderTrucks();
    }, 30000);
  }

  boot();
})();
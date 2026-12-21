(function () {
  const config = (window.SAS0_CONFIG && window.SAS0_CONFIG.hkdMap) || {};
  const ALLOWED_HOSTS = config.allowedHosts || ['stars.optgeo.org', 'gsi-cyberjapan.github.io', 'www.jma.go.jp'];

  // Mirrors docs/instruments/warnings.js's HOKKAIDO_OFFICES / WARNING_KIND_NAMES —
  // kept as an independent copy since instrument files are self-contained
  // (D10's pattern), not because the underlying JMA data differs. See
  // DECISIONS.md D26 for why `code` here (class10) is one tier finer than
  // warnings.js's own office-level fetch, and joins 1:1 against
  // class10Items[].areaCode in the same office JSON warnings.js already uses.
  //
  // areaCodesは各振興局に属するclass10の区域コード(ポリゴンの`code`と同じ
  // もの)。取得に失敗した振興局のポリゴンを「平穏」ではなく「不明」で
  // 塗るため(D81)、JMAのデータが一件も返ってこない状況でも引けるよう
  // 静的に持つ。https://www.jma.go.jp/bosai/common/const/area.json の
  // offices[*].children と一致することを確認済み。
  const HOKKAIDO_OFFICES = [
    { code: '011000', name: '宗谷地方', areaCodes: ['011000'] },
    { code: '012000', name: '上川・留萌地方', areaCodes: ['012010', '012020'] },
    { code: '013000', name: '網走・北見・紋別地方', areaCodes: ['013010', '013020', '013030'] },
    { code: '014030', name: '十勝地方', areaCodes: ['014030'] },
    { code: '014100', name: '釧路・根室地方', areaCodes: ['014010', '014020'] },
    { code: '015000', name: '胆振・日高地方', areaCodes: ['015010', '015020'] },
    { code: '016000', name: '石狩・空知・後志地方', areaCodes: ['016010', '016020', '016030'] },
    { code: '017000', name: '渡島・檜山地方', areaCodes: ['017010', '017020'] }
  ];

  // 警報・注意報(warnings.js)・更新情報(change-log.js)・北海道全体表示
  // (D77、警報・注意報内のtabularmap)と同じ8ファイルを読む。SAS0.fetchJsonCached
  // で生JSONの取得だけを共有し、実際のJMAへのリクエスト回数を1本化する。
  const WARNING_CACHE_TTL_MS = 2 * 60 * 1000;

  const WARNING_KIND_NAMES = {
    '02': '暴風雪警報',
    '03': '大雨警報',
    '04': '洪水警報',
    '05': '暴風警報',
    '06': '大雪警報',
    '07': '波浪警報',
    '08': '高潮警報',
    '09': '土砂災害警報',
    '10': '大雨注意報',
    '12': '大雪注意報',
    '13': '風雪注意報',
    '14': '雷注意報',
    '15': '強風注意報',
    '16': '波浪注意報',
    '17': '融雪注意報',
    '18': '洪水注意報',
    '19': '高潮注意報',
    '20': '濃霧注意報',
    '21': '乾燥注意報',
    '22': 'なだれ注意報',
    '23': '低温注意報',
    '24': '霜注意報',
    '25': '着氷注意報',
    '26': '着雪注意報',
    '27': 'その他の注意報',
    '29': '土砂災害注意報',
    '32': '暴風雪特別警報',
    '33': '大雨特別警報',
    '35': '暴風特別警報',
    '36': '大雪特別警報',
    '37': '波浪特別警報',
    '38': '高潮特別警報',
    '39': '土砂災害特別警報',
    '43': '大雨危険警報',
    '48': '高潮危険警報',
    '49': '土砂災害危険警報'
  };

  // Same colors as .sas0-severity-* in style.css, so the map and the
  // 警報・注意報 instrument agree visually. Hue carries category (JMA's own
  // convention: yellow → orange-red → magenta/purple as 注意報 → 警報 →
  // 特別警報 escalate), CALM_COLOR is sas0's own addition for the zero
  // point — JMA's data simply omits areas with nothing active, but a map
  // needs an explicit color for every polygon, and a calm green reads as
  // "actively monitored, currently fine" rather than the old NO_WARNING
  // grey (`#243247`, coincidentally the same hex already used as this
  // page's neutral UI chrome/border color elsewhere in style.css — which
  // made "no warning" read as "this control is disabled", not a status).
  // Fill-opacity is a second, quieter channel on the same idea: severity
  // also raises opacity, so attention scales with actual danger instead of
  // the whole map sitting at one uniform visual weight. See DECISIONS.md D50.
  const SEVERITY_COLOR = { advisory: '#e4c74a', warning: '#e46a4a', special: '#d24aa8' };
  const SEVERITY_OPACITY = { advisory: 0.35, warning: 0.42, special: 0.5 };
  const SEVERITY_RANK = { advisory: 1, warning: 2, special: 3 };
  const CALM_COLOR = '#5fae8c';
  // 警報データを取得できなかった地域の色(D81)。「警報なし」の緑と取り違え
  // ないための「不明」の色で、警報の黄〜赤・平穏の緑・アメダスの紫のどれ
  // とも色相が重ならない灰。D50で、ページのUI枠線色と同じ暗い灰を「警報
  // なし」に使うと「無効なコントロール」に見えてしまうと分かったが、ここで
  // 灰が表すのはまさに「情報がない」ことなので、より明るい灰にし、地図上部
  // の帯(sas0-map-data-warning)で意味を明示して使う。
  const UNKNOWN_COLOR = '#9aa3b2';
  const UNKNOWN_OPACITY = 0.55;
  // stars.optgeo.org's bvmap-dark basemap (used until D79) was actually a
  // light/white ground, and bvmap-starlight (the current one) is too (its
  // background-color is white/pale-grey, confirmed by inspection) — a pale
  // fill needs real opacity to read as
  // deliberate green rather than fading into that white, so this sits
  // higher than the severity tiers' own resting point would suggest.
  const CALM_OPACITY = 0.4;
  // アメダス専用の紫〜マゼンタ系グラデーション（D70）。D59では警報と同じ
  // SEVERITY_COLOR/CALM_COLORを流用していたが、火山ポイント（同じ緑〜赤の
  // 語彙を使う、D47）と平常時・悪化時の両方で同じ色になってしまい、雨天時
  // に多数のアメダス点と火山を見分けられないという問題が判明した。警報
  // ポリゴン・火山が占有する緑→黄→橙→赤、電子基準点の青、地震の金色、
  // どれとも重ならない独立した色相を割り当てる——「平常＝緑」という
  // D50の統一言語からは外れるが、アメダスの0mmは警報が出るような異常
  // ではなく単に「今降っていない」という、他の"平常"とは性質が違う状態
  // なので、独自のグラデーション内で濃淡を表現する方が実態に合う。
  const AMEDAS_COLOR = { calm: '#7c6fb0', advisory: '#9b4fd6', warning: '#a3129e' };

  function severityOf(name) {
    if (name.includes('特別警報') || name.includes('危険警報')) {
      return 'special';
    }
    if (name.includes('警報')) {
      return 'warning';
    }
    return 'advisory';
  }

  async function fetchWarningsByAreaCode(force) {
    const results = await Promise.all(
      HOKKAIDO_OFFICES.map((office) => {
        const url = SAS0.getSafeUrl(`https://www.jma.go.jp/bosai/warning/data/r8/${office.code}.json`, {
          allowedProtocols: ['https:'],
          allowedHosts: ALLOWED_HOSTS
        });
        return SAS0.fetchJsonCached(url, { ttlMs: WARNING_CACHE_TTL_MS, force }).catch(() => null);
      })
    );

    const byAreaCode = new Map();
    // 全振興局・全電文シリーズのreportDatetimeの最大値(警報・注意報の「発表」
    // 表示と同じ意味)。ISO 8601(+09:00)なので文字列比較で足りる。
    let reportedAt = null;

    // r8のJSONはdataTypeCodeの異なる複数の電文シリーズが並んでいて、先頭
    // (reports[0])だけでは他のシリーズにしか現れない警報を取りこぼす
    // (D76 — tabularmaps/doとの突き合わせで発覚。同じ修正をwarnings.js/
    // change-log.jsにも適用済み)。配列全体を走査し、同じareaCodeが複数の
    // シリーズにまたがって出てきた場合は警報を合算する。
    // 取得できなかった(null・空配列)振興局は、警報が「ない」のではなく
    // 「分からない」。byAreaCodeには何も入らないので、そのまま塗ると
    // 平穏(緑)と区別がつかなくなる——呼び出し側で灰色にするため、失敗した
    // 振興局を別に返す(D81)。
    const failedOffices = [];
    results.forEach((reports, i) => {
      if (!Array.isArray(reports) || reports.length === 0) {
        failedOffices.push(HOKKAIDO_OFFICES[i]);
        return;
      }
      reports.forEach((report) => {
        if (report.reportDatetime && (!reportedAt || report.reportDatetime > reportedAt)) {
          reportedAt = report.reportDatetime;
        }
        const items = (report.warning && report.warning.class10Items) || [];
        items.forEach((item) => {
          (item.kinds || []).forEach((kind) => {
            if (!kind.code || kind.status === '解除') {
              return;
            }
            // 表にないコードも捨てない(D84)。捨てるとその区域が「平穏」の
            // 緑になる。warnings.js/change-log.jsと同じ扱い。
            const name = WARNING_KIND_NAMES[kind.code] || `不明な警報種別 (code=${kind.code})`;
            const existing = byAreaCode.get(item.areaCode) || [];
            if (!existing.some((warning) => warning.name === name)) {
              existing.push({ name, severity: severityOf(name) });
            }
            byAreaCode.set(item.areaCode, existing);
          });
        });
      });
    });

    return { byAreaCode, failedOffices, reportedAt };
  }

  function bestSeverity(activeWarnings) {
    return activeWarnings.reduce((best, warning) => {
      const rank = SEVERITY_RANK[warning.severity];
      return !best || rank > SEVERITY_RANK[best] ? warning.severity : best;
    }, null);
  }

  function buildFillColorExpression(byAreaCode, unknownAreaCodes) {
    // MapLibre's 'match' expression requires at least one label/output pair
    // before the fallback (4 args minimum) — with zero active warnings
    // anywhere in Hokkaido, the loop below never runs and a bare fallback
    // color must be returned directly instead of an ['match', ...] wrapper.
    if (byAreaCode.size === 0 && unknownAreaCodes.length === 0) {
      return CALM_COLOR;
    }
    const expr = ['match', ['get', 'code']];
    byAreaCode.forEach((activeWarnings, areaCode) => {
      expr.push(areaCode, SEVERITY_COLOR[bestSeverity(activeWarnings)]);
    });
    unknownAreaCodes.forEach((areaCode) => {
      expr.push(areaCode, UNKNOWN_COLOR);
    });
    expr.push(CALM_COLOR);
    return expr;
  }

  function buildFillOpacityExpression(byAreaCode, unknownAreaCodes) {
    if (byAreaCode.size === 0 && unknownAreaCodes.length === 0) {
      return CALM_OPACITY;
    }
    const expr = ['match', ['get', 'code']];
    byAreaCode.forEach((activeWarnings, areaCode) => {
      expr.push(areaCode, SEVERITY_OPACITY[bestSeverity(activeWarnings)]);
    });
    unknownAreaCodes.forEach((areaCode) => {
      expr.push(areaCode, UNKNOWN_OPACITY);
    });
    expr.push(CALM_OPACITY);
    return expr;
  }

  function escapeHtml(value) {
    const div = document.createElement('div');
    div.textContent = value == null ? '' : String(value);
    return div.innerHTML;
  }

  function linkRowHtml({ title, description, url, allowedProtocols }) {
    const safeUrl = SAS0.getSafeUrl(url, { allowedProtocols: allowedProtocols || ['https:'] });
    const descHtml = description ? `<div class="sas0-link-row-desc">${escapeHtml(description)}</div>` : '';
    const linkHtml = safeUrl
      ? `<a class="sas0-link-row-action" href="${safeUrl}" target="_blank" rel="noopener noreferrer">開く ↗</a>`
      : '';
    return `<div class="sas0-link-row"><div class="sas0-link-row-text"><div class="sas0-link-row-title">${escapeHtml(title)}</div>${descHtml}</div>${linkHtml}</div>`;
  }

  function findMunicipalityLink(properties) {
    const municipalities = (window.SAS0_CONFIG && window.SAS0_CONFIG.municipalities) || [];
    const name = properties.county_or_city || properties.municipality;
    return municipalities.find((m) => m.title === name) || null;
  }

  // Point layers reuse quake.js / volcano.js's own JMA feeds (D47) — no new
  // data source, just a second consumer of the same CORS-open bosai API.
  // Constants/helpers are duplicated rather than shared, matching this
  // file's existing HOKKAIDO_OFFICES/WARNING_KIND_NAMES duplication of
  // warnings.js (D10: instrument files are self-contained).
  const QUAKE_LIST_URL = 'https://www.jma.go.jp/bosai/quake/data/list.json';
  const QUAKE_MAX_POINTS = 10;
  const INTENSITY_ORDER = ['1', '2', '3', '4', '5-', '5+', '6-', '6+', '7'];

  function isHokkaidoRelatedQuake(entry) {
    if (typeof entry.anm === 'string' && entry.anm.includes('北海道')) {
      return true;
    }
    return (entry.int || []).some((region) =>
      (region.city || []).some((city) => typeof city.code === 'string' && city.code.startsWith('01'))
    );
  }

  function maxHokkaidoIntensity(entry) {
    let max = null;
    (entry.int || []).forEach((region) => {
      (region.city || []).forEach((city) => {
        if (typeof city.code !== 'string' || !city.code.startsWith('01')) {
          return;
        }
        if (max === null || INTENSITY_ORDER.indexOf(city.maxi) > INTENSITY_ORDER.indexOf(max)) {
          max = city.maxi;
        }
      });
    });
    return max || entry.maxi || '不明';
  }

  // JMA's `cod` field is an ISO-6709-like string: signed lat, signed lon,
  // signed depth/altitude in km, e.g. "+43.5+142.9-10/" — undetermined
  // epicenters use out-of-range sentinel values, so anything outside real
  // lat/lon bounds is dropped rather than plotted.
  function parseQuakeCoordinate(cod) {
    if (typeof cod !== 'string') {
      return null;
    }
    const match = cod.match(/^([+-]\d+\.?\d*)([+-]\d+\.?\d*)/);
    if (!match) {
      return null;
    }
    const lat = parseFloat(match[1]);
    const lon = parseFloat(match[2]);
    if (Number.isNaN(lat) || Number.isNaN(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      return null;
    }
    return [lon, lat];
  }

  // 更新ボタン(D82)で強制再取得する時は、ブラウザ自身のHTTPキャッシュも
  // 迂回する。
  function fetchFresh(url, force) {
    return fetch(url, force ? { cache: 'reload' } : undefined);
  }

  // 以下の地震・火山・アメダスの取得関数は、失敗時に空のFeatureCollectionを
  // 返さず例外を投げる(D82)。空の結果は「地震がない」と見分けがつかず、
  // 取得失敗を呼び出し側が表示できなかったため。
  async function fetchQuakePoints(force) {
    const url = SAS0.getSafeUrl(QUAKE_LIST_URL, { allowedProtocols: ['https:'], allowedHosts: ALLOWED_HOSTS });
    const list = await fetchFresh(url, force).then((response) => response.json());
    const features = list
      .filter(isHokkaidoRelatedQuake)
      .slice(0, QUAKE_MAX_POINTS)
      .map((entry) => {
        const coordinate = parseQuakeCoordinate(entry.cod);
        if (!coordinate) {
          return null;
        }
        const mag = parseFloat(entry.mag);
        return {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: coordinate },
          properties: {
            name: entry.anm,
            magLabel: entry.mag || '不明',
            mag: Number.isNaN(mag) ? 3 : mag,
            intensity: maxHokkaidoIntensity(entry),
            time: entry.at || entry.rdt || ''
          }
        };
      })
      .filter(Boolean);
    return { type: 'FeatureCollection', features };
  }

  const VOLCANO_LIST_URL = 'https://www.jma.go.jp/bosai/volcano/const/volcano_list.json';
  const VOLCANO_WARNING_URL = 'https://www.jma.go.jp/bosai/volcano/data/warning.json';
  // Same 9 continuously-monitored volcanoes as volcano.js / volcano-councils.js — D28.
  const HOKKAIDO_MONITORED_VOLCANO_CODES = ['104', '105', '107', '108', '109', '111', '112', '113', '114'];

  function extractVolcanoLevelName(warningEntry) {
    const infos = warningEntry.volcanoInfos || [];
    const volcanoInfo = infos.find((info) => info.type === '噴火警報・予報（対象火山）');
    const item = volcanoInfo && volcanoInfo.items && volcanoInfo.items[0];
    return (item && item.name) || '警戒レベル引き上げ中';
  }

  async function fetchVolcanoPoints(force) {
    const listUrl = SAS0.getSafeUrl(VOLCANO_LIST_URL, { allowedProtocols: ['https:'], allowedHosts: ALLOWED_HOSTS });
    const warningUrl = SAS0.getSafeUrl(VOLCANO_WARNING_URL, {
      allowedProtocols: ['https:'],
      allowedHosts: ALLOWED_HOSTS
    });
    const [volcanoes, warnings] = await Promise.all([
      fetchFresh(listUrl, force).then((response) => response.json()),
      fetchFresh(warningUrl, force).then((response) => response.json())
    ]);
    const warningByCode = new Map(warnings.map((warning) => [String(warning.eventId), warning]));
    const features = volcanoes
      .filter((volcano) => HOKKAIDO_MONITORED_VOLCANO_CODES.includes(String(volcano.code)))
      .map((volcano) => {
        const lat = parseFloat(volcano.latlon[0]);
        const lon = parseFloat(volcano.latlon[1]);
        const active = warningByCode.get(String(volcano.code));
        return {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [lon, lat] },
          properties: {
            name: volcano.name_jp,
            active: !!active,
            levelName: active ? extractVolcanoLevelName(active) : '平常'
          }
        };
      });
    return { type: 'FeatureCollection', features };
  }

  // 国土地理院の地理院タイル — 電子基準点（GEONET）の位置情報。CORSオープン・
  // 無登録・無償で、政府標準利用規約（出典明記でCC-BY相当）に基づき配信されて
  // いる（D51/D53で確認）。ズームレベル7では電子基準点のみが収録されるため、
  // 一等三角点等が混ざらない。北海道全域をカバーするz=7タイル群（x:113-116,
  // y:45-47の12枚、緯度経度からのタイル座標変換は標準的なWeb Mercatorの式）
  // をまとめてfetchし、1つのGeoJSONにマージする — quake-epicenter/
  // volcano-pointと同じ「複数fetch結果をマージしてgeojsonソースにする」
  // パターン（D47）。See DECISIONS.md D53.
  const REFERENCE_POINT_TILE_URL = 'https://cyberjapandata.gsi.go.jp/xyz/cp';
  const REFERENCE_POINT_ZOOM = 7;
  const REFERENCE_POINT_TILES = [];
  for (let x = 113; x <= 116; x += 1) {
    for (let y = 45; y <= 47; y += 1) {
      REFERENCE_POINT_TILES.push([x, y]);
    }
  }

  async function fetchReferencePoints() {
    const results = await Promise.all(
      REFERENCE_POINT_TILES.map(([x, y]) => {
        const url = SAS0.getSafeUrl(`${REFERENCE_POINT_TILE_URL}/${REFERENCE_POINT_ZOOM}/${x}/${y}.geojson`, {
          allowedProtocols: ['https:'],
          allowedHosts: ALLOWED_HOSTS
        });
        return fetch(url)
          .then((response) => response.json())
          .catch(() => null);
      })
    );

    const features = [];
    results.forEach((geojson) => {
      if (!geojson || !Array.isArray(geojson.features)) {
        return;
      }
      geojson.features.forEach((feature) => {
        if (feature.properties && feature.properties['基準点種別'] === '電子基準点') {
          features.push({
            type: 'Feature',
            geometry: feature.geometry,
            properties: {
              name: feature.properties['点名'],
              code: feature.properties['基準点コード'],
              status: feature.properties['成果状態']
            }
          });
        }
      });
    });

    return { type: 'FeatureCollection', features };
  }

  // アメダス（気象庁）— 北海道内の観測地点ごとの現在の降水量・気温・風を
  // 状況図の4つ目のポイントレイヤーとして表示する。CORSオープンを実地確認
  // 済み（D47/D51で存在を確認、今回改めて`amedastable.json`・
  // `latest_time.txt`・`data/map/*.json`の3エンドポイントすべてで
  // `access-control-allow-origin: *`を確認）。See DECISIONS.md D59。
  //
  // 観測点マスタ（`amedastable.json`、全国1286地点）は5桁コードの先頭2桁が
  // 地方区分になっており、実データで「11」（稚内・宗谷地方）から「24」
  // （檜山地方）までが北海道内であることを確認した（25以降は該当なし、
  // 31から青森県が始まる）——北海道用の固定コード一覧を別途持つ必要はなく、
  // このプレフィックス判定だけで足りる。
  const AMEDAS_TABLE_URL = 'https://www.jma.go.jp/bosai/amedas/const/amedastable.json';
  const AMEDAS_LATEST_TIME_URL = 'https://www.jma.go.jp/bosai/amedas/data/latest_time.txt';
  const AMEDAS_MAP_BASE_URL = 'https://www.jma.go.jp/bosai/amedas/data/map';

  function isHokkaidoAmedasCode(code) {
    const prefix = parseInt(code.slice(0, 2), 10);
    return prefix >= 11 && prefix <= 24;
  }

  // 度分表記（例：[45, 31.2] = 45度31.2分）を10進度に変換。
  function degMinToDecimal([deg, min]) {
    return deg + min / 60;
  }

  const WIND_DIRECTION_NAMES = [
    '静穏',
    '北',
    '北北東',
    '北東',
    '東北東',
    '東',
    '東南東',
    '南東',
    '南南東',
    '南',
    '南南西',
    '南西',
    '西南西',
    '西',
    '西北西',
    '北西',
    '北北西'
  ];

  function formatAmedasValue(entry, key, unit) {
    if (!entry[key] || entry[key][0] === null) {
      return null;
    }
    return `${entry[key][0]}${unit}`;
  }

  async function fetchAmedasPoints(force) {
    const tableUrl = SAS0.getSafeUrl(AMEDAS_TABLE_URL, { allowedProtocols: ['https:'], allowedHosts: ALLOWED_HOSTS });
    const latestTimeUrl = SAS0.getSafeUrl(AMEDAS_LATEST_TIME_URL, {
      allowedProtocols: ['https:'],
      allowedHosts: ALLOWED_HOSTS
    });
    const [table, latestTimeText] = await Promise.all([
      fetchFresh(tableUrl, force).then((response) => response.json()),
      fetchFresh(latestTimeUrl, force).then((response) => response.text())
    ]);

    // "2026-08-30T11:20:00+09:00" -> "20260830112000"（マップJSONのURLの
    // タイムスタンプ形式）。JSTはUTC+9固定で表記も常に+09:00なので、
    // '+'以前の日時部分から区切り文字を取り除くだけで変換できる。
    const timestamp = latestTimeText.trim().split('+')[0].replace(/[-:T]/g, '');
    const mapUrl = SAS0.getSafeUrl(`${AMEDAS_MAP_BASE_URL}/${timestamp}.json`, {
      allowedProtocols: ['https:'],
      allowedHosts: ALLOWED_HOSTS
    });
    const observations = await fetchFresh(mapUrl, force).then((response) => response.json());

    const features = [];
    Object.keys(table).forEach((code) => {
      if (!isHokkaidoAmedasCode(code)) {
        return;
      }
      const station = table[code];
      const entry = observations[code];
      if (!entry) {
        return;
      }
      const precipitation1h = entry.precipitation1h && entry.precipitation1h[0] !== null ? entry.precipitation1h[0] : 0;
      const windDirectionIndex = entry.windDirection ? entry.windDirection[0] : null;
      features.push({
        type: 'Feature',
        geometry: {
          type: 'Point',
          coordinates: [degMinToDecimal(station.lon), degMinToDecimal(station.lat)]
        },
        properties: {
          name: station.kjName,
          precipitation1h,
          precipitation1hLabel: formatAmedasValue(entry, 'precipitation1h', 'mm/h') || '－',
          precipitation24hLabel: formatAmedasValue(entry, 'precipitation24h', 'mm/24h') || '－',
          tempLabel: formatAmedasValue(entry, 'temp', '℃') || null,
          windLabel:
            entry.wind && entry.wind[0] !== null
              ? `${WIND_DIRECTION_NAMES[windDirectionIndex] || ''}の風 ${entry.wind[0]}m/s`
              : null
        }
      });
    });

    return { type: 'FeatureCollection', features };
  }

  // 高解像度降水ナウキャスト（気象庁）— 状況図で初めての「ラスター」レイヤー
  // であり、初めての「予測」情報でもある。これまでの状況図は点（アメダス・
  // 地震・火山・電子基準点）と面（予報区・市町村界）だけで構成されていて、
  // 連続した場そのものを描くレイヤーが無かった——雨は本来226点でサンプリング
  // するものではなく面で見るもので、アメダス（D59）の配色が火山・電子基準点と
  // 二度も衝突した（D60・D70）のも、突き詰めれば点で面を表現しようとしている
  // ことの副作用だった。アメダスの点は残す（地点名つきの実測値が読める）が、
  // 面の分布はこのレイヤーが担う。
  //
  // 新しい提供組織は増えていない——気象庁は既にsas0が最も深く使っている、
  // CLAUDE.mdの2軸（オープン、かつ取り込まれたい）を満たす情報源で、その
  // まだ使っていなかった部分にあたる。
  //
  // targetTimes_N1.json = 実況（過去3時間・5分間隔・37コマ）
  // targetTimes_N2.json = 予測（+1時間まで・5分間隔・12コマ）
  // 両方とも`access-control-allow-origin: *`を実地確認済み。これが効くのは、
  // D53の天気図スクラブと同じ「気象庁が既に配信している時系列を、新規fetchを
  // 増やさず使い切る」という手が、今度は空間データに対して使えるという点——
  // 状況図の時間軸が、リポジトリへの自動書き込み（D57のハーベスター）という
  // 一線を越えずに手に入る。
  const NOWCAST_OBSERVED_TIMES_URL = 'https://www.jma.go.jp/bosai/jmatile/data/nowc/targetTimes_N1.json';
  const NOWCAST_FORECAST_TIMES_URL = 'https://www.jma.go.jp/bosai/jmatile/data/nowc/targetTimes_N2.json';
  // 実行時に {basetime}/none/{validtime}/... を連結して使うベースURL。
  // 単体では解決しないので、check-links.shのknown_templatesに登録してある
  // （D22/D68と同じ扱い）。URLの3番目のセグメント（none/fcst）は、実況・予測の
  // どちらのコマでも同一バイト列が返ることを実測で確認したので'none'で統一する。
  const NOWCAST_TILE_BASE_URL = 'https://www.jma.go.jp/bosai/jmatile/data/nowc';
  // D6のJMA引用要件をラスターソースのattributionとして載せる（MapLibreが
  // 地図右下に自動表示する）。状況図がJMAデータを使うのはこれが初めてでは
  // ないが、出典表示を持つのはこのレイヤーが初めて。
  const NOWCAST_ATTRIBUTION = '出典：気象庁ホームページ（https://www.jma.go.jp/bosai/nowc/）';

  // 積雪(D88)。dwg7/snow-hokkaidoが日付ごとに公開するラスターPMTiles
  // (state-<日付>.pmtiles、z4–z10、PNG)。stateは「最後に晴れて見えた状態」の
  // 累積で、色が薄いほど古い。雲で見えなかった場所は前の値が残る。撮影は約
  // 24時間ごと、公開は手動で数日遅れるため、日付は必ず画面に出す。
  const SNOW_ATTRIBUTION =
    '積雪：snow-hokkaido（CC BY 4.0）／Contains modified Copernicus Sentinel data 2026（Sentinel-2、ESA）／' +
    '国土数値情報（行政区域データ）（国土交通省）をもとに作成';
  // 公開から何日経ったら警告色にするか。通常の遅れ(約3日)では出さない。
  const SNOW_STALE_DAYS = 6;

  function ensurePmtilesProtocol() {
    if (typeof pmtiles === 'undefined') {
      throw new Error('pmtiles library unavailable');
    }
    // addProtocolは同名の二重登録を避ける。render()が再実行されても1回だけ。
    if (!window.__sas0PmtilesProtocol) {
      window.__sas0PmtilesProtocol = new pmtiles.Protocol();
      maplibregl.addProtocol('pmtiles', window.__sas0PmtilesProtocol.tile);
    }
  }

  // dates.jsonから最新のstate日付を決める。失敗時は例外(D82)。日付はURLに
  // 組み込むので、形式を検証してから使う。
  async function fetchSnowLatest(force) {
    const base = SAS0.getSafeUrl(config.snowViewBaseUrl, { allowedProtocols: ['https:'], allowedHosts: ALLOWED_HOSTS });
    const datesUrl = base && SAS0.getSafeUrl(`${base}dates.json`, { allowedProtocols: ['https:'], allowedHosts: ALLOWED_HOSTS });
    if (!datesUrl) {
      throw new Error('snow url');
    }
    const response = await fetchFresh(datesUrl, force);
    if (!response.ok) {
      throw new Error(`snow dates ${response.status}`);
    }
    const index = await response.json();
    const states = Array.isArray(index.state) ? index.state.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)) : [];
    const date = states.includes(index.latest) ? index.latest : states[states.length - 1];
    if (!date) {
      throw new Error('snow dates empty');
    }
    return { date, tilesUrl: `pmtiles://${base}state-${date}.pmtiles` };
  }

  // JSTの今日からdateまでの日数(日付はどちらもJSTの暦日)。
  function daysSinceJstDate(date) {
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format(new Date());
    return Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / 86400000);
  }

  function nowcastTileUrl(frame) {
    return `${NOWCAST_TILE_BASE_URL}/${frame.basetime}/none/${frame.validtime}/surf/hrpns/{z}/{x}/{y}.png`;
  }

  // "20260910182500"（気象庁のtargetTimesはUTC表記）→ Date。区切り記号なしの
  // この文字列をそのままDateに渡すと、実装依存の解釈かローカル時刻誤認になる
  // ので、明示的にISO 8601のUTC形式へ組み立て直す。
  function parseNowcastTime(stamp) {
    return new Date(
      `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}T` +
        `${stamp.slice(8, 10)}:${stamp.slice(10, 12)}:${stamp.slice(12, 14)}Z`
    );
  }

  function formatNowcastLabel(frame, isNow) {
    const time = parseNowcastTime(frame.validtime).toLocaleTimeString('ja-JP', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    });
    if (isNow) {
      return `${time}（現在）`;
    }
    return `${time}（${frame.forecast ? '予測' : '実況'}）`;
  }

  async function fetchNowcastFrames(force) {
    const urls = [NOWCAST_OBSERVED_TIMES_URL, NOWCAST_FORECAST_TIMES_URL].map((raw) =>
      SAS0.getSafeUrl(raw, { allowedProtocols: ['https:'], allowedHosts: ALLOWED_HOSTS })
    );
    if (urls.some((url) => !url)) {
      return [];
    }
    const [observed, forecast] = await Promise.all(
      urls.map((url) =>
        fetchFresh(url, force)
          .then((response) => response.json())
          .catch(() => [])
      )
    );
    const toFrames = (entries, isForecast) =>
      (Array.isArray(entries) ? entries : [])
        .filter((entry) => entry && entry.basetime && entry.validtime)
        .map((entry) => ({ basetime: entry.basetime, validtime: entry.validtime, forecast: isForecast }));

    const observedFrames = toFrames(observed, false);
    // 気象庁は新しい順に返すので、スライダー用に古い→新しい順へ並べ替える。
    observedFrames.sort((a, b) => a.validtime.localeCompare(b.validtime));
    const latestObserved = observedFrames.length ? observedFrames[observedFrames.length - 1].validtime : '';
    // 予測側の先頭が実況の最新と重なることがあり得るので、実況を正として
    // 重複するコマは落とす——スライダーに同じ時刻の停止点が2つ並ばないように。
    const forecastFrames = toFrames(forecast, true).filter((frame) => frame.validtime > latestObserved);
    forecastFrames.sort((a, b) => a.validtime.localeCompare(b.validtime));

    return observedFrames.concat(forecastFrames);
  }

  const INFO_PLACEHOLDER_HTML =
    '<div class="sas0-map-info-placeholder">地図上にカーソルを合わせると、市町村・警報の状況が表示されます。</div>';

  // Docked info pane, updated continuously on hover — Open MCT's own
  // Inspector uses the same "fixed pane, not a floating tooltip" idiom for
  // showing details of whatever's under the cursor/selection. This is a
  // native re-implementation of that visual language, not an integration
  // with Open MCT's actual Inspector plugin (which is coupled to its object
  // selection model, not raw MapLibre hover events). See DECISIONS.md D29.
  function renderInfoPanel(panel, { pointTitle, pointSubtitle, pointStatus, municipalityName, areaName, activeWarnings, warningUnknown, warningPending }) {
    if (pointTitle) {
      const subLine = pointSubtitle ? `<div class="sas0-map-info-area">${escapeHtml(pointSubtitle)}</div>` : '';
      const statusLine = pointStatus ? `<div class="sas0-map-info-warning">${escapeHtml(pointStatus)}</div>` : '';
      panel.innerHTML = `<div class="sas0-map-info-title">${escapeHtml(pointTitle)}</div>${subLine}${statusLine}`;
      return;
    }
    if (!municipalityName && !areaName) {
      panel.innerHTML = INFO_PLACEHOLDER_HTML;
      return;
    }
    const titleText = municipalityName || areaName;
    const warningText = warningPending
      ? '警報・注意報を取得中です（発表の有無はまだ分かりません）。'
      : warningUnknown
      ? '警報・注意報の情報を取得できませんでした（発表の有無は不明です）。'
      : activeWarnings && activeWarnings.length > 0
        ? activeWarnings.map((warning) => warning.name).join('、')
        : '現在、発表されている警報・注意報はありません。';
    const areaLine =
      areaName && areaName !== titleText
        ? `<div class="sas0-map-info-area">${escapeHtml(areaName)}</div>`
        : '';
    panel.innerHTML = `<div class="sas0-map-info-title">${escapeHtml(titleText)}</div>${areaLine}<div class="sas0-map-info-warning">${escapeHtml(warningText)}</div>`;
  }

  async function render(container) {
    container.innerHTML = '';
    // MapLibreはESM(D87)なので、boot.jsより後に用意される。読み込み完了を待つ。
    try {
      await window.SAS0_MAPLIBRE_READY;
    } catch (error) {
      container.textContent = '地図ライブラリの読み込みに失敗しました。ページを再読み込みしてください。';
      return;
    }
    const mapWrap = document.createElement('div');
    mapWrap.className = 'sas0-map-wrap';
    container.appendChild(mapWrap);

    // 更新ボタンと鮮度表示(D82)。状況図の警報・地震・火山・アメダス・降水
    // ナウキャストは自動では再取得せず、このボタンで取り直す。自動更新が
    // 無い以上「いつの情報か」が見えないと古い状況を現在と取り違えるので、
    // 警報の発表時刻・取得時刻・経過時間を常に隣に出す。
    const toolbar = document.createElement('div');
    toolbar.className = 'sas0-map-toolbar';
    const refreshButton = document.createElement('button');
    refreshButton.type = 'button';
    refreshButton.className = 'sas0-map-refresh';
    refreshButton.textContent = '更新';
    const statusText = document.createElement('span');
    statusText.className = 'sas0-map-status';
    toolbar.appendChild(refreshButton);
    toolbar.appendChild(statusText);

    // 積雪レイヤーの切り替え(D88)。既定は非表示——雪の青・平常の緑は、警報の塗りや
    // 電子基準点の青と見分けにくく、常時出すと警報が読みにくくなるため。
    const snowLabel = document.createElement('label');
    snowLabel.className = 'sas0-map-snow';
    snowLabel.title =
      '衛星(Sentinel-2)で最後に晴れて見えた状態です。青＝雪、緑＝雪なし、色が薄いほど古い、透明＝まだ一度も見えていない。' +
      '公開は手動で数日遅れます。';
    const snowToggle = document.createElement('input');
    snowToggle.type = 'checkbox';
    snowToggle.disabled = true;
    const snowText = document.createElement('span');
    snowText.className = 'sas0-map-snow-date';
    snowText.textContent = '積雪（衛星）取得中…';
    snowLabel.appendChild(snowToggle);
    snowLabel.appendChild(snowText);
    toolbar.appendChild(snowLabel);
    mapWrap.appendChild(toolbar);

    // 取得できなかった警報の地域・レイヤーがある時だけ出す帯(D81・D82)。
    // 地図の灰色や空のレイヤーが「平穏」ではなく「不明」を意味することを、
    // 色や空白だけに頼らず文章で示す。
    const dataWarningBar = document.createElement('div');
    dataWarningBar.className = 'sas0-map-data-warning';
    dataWarningBar.setAttribute('role', 'status');
    dataWarningBar.hidden = true;
    mapWrap.appendChild(dataWarningBar);

    const mapDiv = document.createElement('div');
    mapDiv.className = 'sas0-map';
    mapWrap.appendChild(mapDiv);

    // 降水ナウキャストのタイムバー。地図の下・情報パネルの上に置く。
    // コマ一覧が取れなかった場合はレイヤーごと出さないので、既定は非表示。
    const nowcastBar = document.createElement('div');
    nowcastBar.className = 'sas0-map-nowcast';
    nowcastBar.hidden = true;
    mapWrap.appendChild(nowcastBar);

    const infoPanel = document.createElement('div');
    infoPanel.className = 'sas0-map-info';
    infoPanel.innerHTML = INFO_PLACEHOLDER_HTML;
    mapWrap.appendChild(infoPanel);

    // ベースマップのfetchと並走させる（どちらもレイヤー構築に必要なので、
    // 直列にすると初期表示がそのぶん遅くなる）。
    const nowcastFramesPromise = fetchNowcastFrames().catch(() => []);

    const styleUrl = SAS0.getSafeUrl(config.basemapStyleUrl, { allowedHosts: ALLOWED_HOSTS });
    const jmaSourceUrl = SAS0.getSafeUrl(config.jmaSourceUrl, { allowedHosts: ALLOWED_HOSTS });
    const n03SourceUrl = SAS0.getSafeUrl(config.n03SourceUrl, { allowedHosts: ALLOWED_HOSTS });

    if (!styleUrl || !jmaSourceUrl || !n03SourceUrl) {
      mapDiv.textContent = '地図の読み込みに失敗しました（URL設定エラー）。';
      return undefined;
    }

    let style;
    try {
      style = await fetch(styleUrl).then((response) => response.json());
    } catch (error) {
      mapDiv.textContent = 'ベースマップの読み込みに失敗しました。';
      return undefined;
    }

    style.sources.jma_1saibun = { type: 'vector', url: jmaSourceUrl };
    style.sources.ksj_n03 = { type: 'vector', url: n03SourceUrl };
    style.sources.quake_points = { type: 'geojson', data: { type: 'FeatureCollection', features: [] } };
    style.sources.volcano_points = { type: 'geojson', data: { type: 'FeatureCollection', features: [] } };
    style.sources.reference_points = { type: 'geojson', data: { type: 'FeatureCollection', features: [] } };
    style.sources.amedas_points = { type: 'geojson', data: { type: 'FeatureCollection', features: [] } };

    let nowcastFrames = await nowcastFramesPromise;
    // 「現在」＝実況の最後のコマ。予測コマがあればその手前が境目になる。
    const findNowcastNowIndex = (frames) => Math.max(0, frames.filter((frame) => !frame.forecast).length - 1);
    let nowcastNowIndex = findNowcastNowIndex(nowcastFrames);
    if (nowcastFrames.length) {
      style.sources.nowcast = {
        type: 'raster',
        tiles: [nowcastTileUrl(nowcastFrames[nowcastNowIndex])],
        tileSize: 256,
        // minzoom/maxzoomをどちらも6に固定しているのは、気象庁のナウキャスト
        // タイルが**偶数ズームにしか実データを持たない**ため（D71）。奇数ズーム
        // （5・7・9…）もHTTP 200を返すが、中身はPLTE/tRNSチャンクを持たない
        // 完全に空のPNGで、エラーはどこにも出ないまま何も描かれない——2地点
        // （北海道・東海）で z=4,6,8,10 は実データ、z=3,5,7,9 は空、という
        // 同じ結果を確認した。
        //
        // タイルサイズ256のとき、MapLibreは「地図のズーム+1」のタイルを要求
        // するので、状況図の既定ズーム6ではz=7＝空タイルを引きに行ってしまう。
        // これが実装当初、雨が降っていても何も表示されなかった原因だった。
        // 6に固定すると、どの地図ズームでもz=6のタイルだけを引いて拡大縮小
        // する。z=6は緯度43度あたりで約1km/pxで、ナウキャストの1kmメッシュと
        // ほぼ等倍——寄ったときに見える四角いブロックは、補間で作った嘘では
        // なく元データの分解能そのものになる（raster-resamplingが'nearest'
        // なのも同じ理由）。
        minzoom: 6,
        maxzoom: 6,
        attribution: NOWCAST_ATTRIBUTION
      };
    }
    // 内水面（湖沼等）はベーススタイル側で「bvmap-水域」という1レイヤーに
    // 海と一緒にまとめられており、レイヤー順としてはもともと市町村ポリゴンより
    // 大きく下（道路・建物より手前だが行政区画の直後）にある。sas0側で
    // 市町村ポリゴン・警報ポリゴンをその上から重ねているため、湖の面積が
    // まるごと市町村の中にある場合（サロマ湖など）、湖の水色がこれらの
    // 半透明フィルで沈み、周囲の陸地との区別が付きにくくなる。市町村ポリゴン
    // より手前（上）に引き上げることで、湖の水面が地図上でも認識できるように
    // する（D75）。IDでの検索にしているのは、ベーススタイル側のレイヤー順が
    // 将来変わってもここが壊れないようにするため。
    const waterLayerIndex = style.layers.findIndex((layer) => layer.id === 'bvmap-水域');
    const waterLayer = waterLayerIndex >= 0 ? style.layers.splice(waterLayerIndex, 1)[0] : null;

    // ベーススタイル本来の注記（地名・等高線数値等のsymbolレイヤー、常に
    // 配列の最後尾＝最前面にある）は、水域がインデックス2という手前に
    // 沈んでいた頃は当然その上に描かれていた。ところが上のwaterLayerを
    // sas0独自スタックの側（配列の最後尾＝ベーススタイル全体より前面）へ
    // 移したことで、今度は注記の方が水域の下に沈んでしまった——D75は
    // 「水域が市町村ポリゴンに沈む」問題だけを直し、この副作用は見落として
    // いた。type:'symbol'で検索して同様に抜き出し、水域の直後（さらに手前）
    // に差し込み直すことで、「水域の上に注記」という元の関係を復元する
    // （D78）。ハードコードしたIDの列挙ではなく型で検索しているのは、
    // waterLayerと同じ理由——ベーススタイル側の構成変更に強くするため。
    const labelLayers = [];
    for (let i = style.layers.length - 1; i >= 0; i -= 1) {
      if (style.layers[i].type === 'symbol') {
        labelLayers.unshift(style.layers.splice(i, 1)[0]);
      }
    }

    // 積雪ラスター(D88)は、ベースマップの線レイヤー(海岸・河川・道路)より下に
    // 敷く。上に重ねると道路や川が雪の色で隠れる。sas0の警報・市町村の面は
    // それらより上にあるので、雪はその半透明の面の下から透けて見える。
    // 水域・注記はこの時点で抜き出し済みなので、残るのは背景・陸の面と線。
    const firstLine = style.layers.find((layer) => layer.type === 'line');
    const snowBeforeId = firstLine ? firstLine.id : undefined;

    // MapLibreはstyle.layers配列の後ろにあるものほど上に描画される。
    // 重なり順は下から：地域の面（警報ポリゴン→市町村ポリゴン→内水面→
    // ベースマップの注記）→電子基準点→アメダス→火山→地震、の順に積む
    // （＝画面上での見え方は
    // 逆順で、地震が最前面）。D53時点ではポイントレイヤーを単純にポリゴンの
    // 後ろへ追加しただけで、地震と火山の前後関係が未整理だったのを、使い
    // 勝手の指摘を受けて明示的に並べ替えた（D55）。アメダス（D59）は電子
    // 基準点と同じ「常時多数の点が出る背景情報」だが、静的な位置情報では
    // なく現在の気象状況というより「生きた」情報のため、電子基準点より
    // 上に置く。市町村名の注記（symbolレイヤー）は、離島などで同じ地名が
    // 密集して重なって出る問題があったため、D60で完全に削除した——
    // ホバー時の情報パネルで市町村名は既に確認できるので、常時表示の注記
    // が必須ではないと判断した。
    style.layers.push(
      {
        id: 'jma-warning-fill',
        type: 'fill',
        source: 'jma_1saibun',
        'source-layer': 'jma_1saibun',
        // 最初の取得が終わるまでは「不明」の灰色(D84)。緑で始めると、読み込みが
        // 遅い・止まった時に全域が「警報なし」に見える。
        paint: { 'fill-color': UNKNOWN_COLOR, 'fill-opacity': UNKNOWN_OPACITY }
      },
      {
        id: 'jma-warning-outline',
        type: 'line',
        source: 'jma_1saibun',
        'source-layer': 'jma_1saibun',
        paint: { 'line-color': '#7ba7e0', 'line-width': 1 }
      },
      {
        id: 'ksj-n03-fill',
        type: 'fill',
        source: 'ksj_n03',
        'source-layer': 'ksj_n03_shichoson',
        paint: { 'fill-color': '#ffffff', 'fill-opacity': 0.03 }
      },
      {
        id: 'ksj-n03-outline',
        type: 'line',
        source: 'ksj_n03',
        'source-layer': 'ksj_n03_shichoson',
        paint: { 'line-color': '#4c85f0', 'line-width': 0.5 }
      },
      ...(waterLayer ? [waterLayer] : []),
      ...labelLayers,
      // 降水ナウキャスト — 面（警報ポリゴン・市町村界）より上、点レイヤーより
      // 下。D55で決めた「点が最前面、面が最背面」の方針の中では、雨は面の側の
      // 情報だが、警報ポリゴンの下に敷くと平常時の淡い緑（CALM_COLOR）に色を
      // 濁されてしまうので、面の"直上"に置く。不透明度を0.75に落として、下の
      // 市町村界が透けて読めるようにしている。
      //
      // raster-resamplingを'nearest'にしているのは意図的——ナウキャストの色は
      // 降水強度の離散的な階級であって連続階調ではないので、既定の'linear'で
      // 補間すると、気象庁が定義していない中間色を勝手に作り出してしまう。
      ...(nowcastFrames.length
        ? [
            {
              id: 'nowcast-raster',
              type: 'raster',
              source: 'nowcast',
              paint: { 'raster-opacity': 0.75, 'raster-resampling': 'nearest' }
            }
          ]
        : []),
      // 電子基準点（GEONET）— アメダス（緑系）と一目で見分けられるよう、
      // はっきりした青にした（D60、市町村境界線の淡い青#4c85f0よりも
      // 彩度・明度を上げている）。地震・火山のポイントより小さく目立たせ
      // すぎない — 常時100件超が表示される、参照用の背景情報。
      // 面の直上に置く（D55、D59でアメダスをこの上に追加）。
      // See DECISIONS.md D53, D55, D60.
      {
        id: 'reference-point',
        type: 'circle',
        source: 'reference_points',
        paint: {
          'circle-radius': 3,
          'circle-color': '#2f6fe0',
          'circle-opacity': 0.75,
          'circle-stroke-width': 1,
          'circle-stroke-color': '#0d1117'
        }
      },
      // アメダス — 降水量（1時間）で色・不透明度・大きさを変える。AMEDAS_COLOR
      // の紫〜マゼンタ系グラデーションを使う——火山・警報ポリゴンの緑〜赤とは
      // 独立した色相なので、雨天時に多数のアメダス点が並んでも火山ポイントと
      // 混同しない（D70、D59の反省）。0mmは薄い紫・低不透明度で、無警報時の
      // 地図が静かなままになるようにするD50の方針は維持している。
      // See DECISIONS.md D59, D60, D70.
      {
        id: 'amedas-point',
        type: 'circle',
        source: 'amedas_points',
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['get', 'precipitation1h'], 0, 3, 10, 6, 30, 10],
          'circle-color': [
            'interpolate',
            ['linear'],
            ['get', 'precipitation1h'],
            0,
            AMEDAS_COLOR.calm,
            10,
            AMEDAS_COLOR.advisory,
            30,
            AMEDAS_COLOR.warning
          ],
          'circle-opacity': ['interpolate', ['linear'], ['get', 'precipitation1h'], 0, 0.35, 30, 0.9],
          'circle-stroke-width': 1,
          'circle-stroke-color': '#0d1117'
        }
      },
      // 地震・火山のポイントは最前面——地震が火山より最前面（地震の方が
      // 発生頻度・時間的な鮮度への関心が高いため）。See DECISIONS.md D47, D55.
      {
        id: 'volcano-point',
        type: 'circle',
        source: 'volcano_points',
        paint: {
          'circle-radius': 6,
          'circle-color': ['case', ['get', 'active'], SEVERITY_COLOR.warning, CALM_COLOR],
          // Red outline (independent of active/平常 fill color) is the
          // at-a-glance cue distinguishing volcano points from quake points
          // — both are circles of similar size, and a color-only distinction
          // via fill alone wasn't enough once both layers were on screen
          // together (D47 feedback).
          'circle-stroke-width': 2,
          'circle-stroke-color': '#e5484d'
        }
      },
      {
        id: 'quake-epicenter',
        type: 'circle',
        source: 'quake_points',
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['get', 'mag'], 2, 4, 7, 14],
          'circle-color': '#f5c542',
          'circle-opacity': 0.85,
          'circle-stroke-width': 1,
          'circle-stroke-color': '#0d1117'
        }
      }
    );

    const map = new maplibregl.Map({
      container: mapDiv,
      style,
      center: [143.2, 43.5],
      zoom: 6,
      maxBounds: [
        [138.5, 40.5],
        [149.5, 46.5]
      ]
    });
    map.addControl(new maplibregl.NavigationControl(), 'top-right');

    // タイムバー。既定は「現在」（実況の最新コマ）で、左へ動かすと過去3時間、
    // 右へ動かすと+1時間の予測。D53の天気図スクラブと同じく、既定の表示は
    // 従来と同じ「今」のままなので、この機能は純粋に追加のみ。更新ボタン
    // (D82)でコマ一覧を取り直した時は、中身を作り直して「現在」に戻す。
    function buildNowcastBar() {
      nowcastBar.replaceChildren();
      nowcastBar.classList.remove('is-forecast');
      nowcastBar.hidden = false;

      const title = document.createElement('span');
      title.className = 'sas0-map-nowcast-title';
      title.textContent = '降水ナウキャスト';

      const slider = document.createElement('input');
      slider.type = 'range';
      slider.className = 'sas0-map-nowcast-slider';
      slider.min = '0';
      slider.max = String(nowcastFrames.length - 1);
      slider.value = String(nowcastNowIndex);
      slider.setAttribute('aria-label', '降水ナウキャストの表示時刻');

      const label = document.createElement('span');
      label.className = 'sas0-map-nowcast-label';
      label.textContent = formatNowcastLabel(nowcastFrames[nowcastNowIndex], true);

      slider.addEventListener('input', () => {
        const index = Number(slider.value);
        const frame = nowcastFrames[index];
        if (!frame) {
          return;
        }
        label.textContent = formatNowcastLabel(frame, index === nowcastNowIndex);
        nowcastBar.classList.toggle('is-forecast', Boolean(frame.forecast));
        const source = map.getSource('nowcast');
        if (source && typeof source.setTiles === 'function') {
          source.setTiles([nowcastTileUrl(frame)]);
        }
      });

      nowcastBar.appendChild(title);
      nowcastBar.appendChild(slider);
      nowcastBar.appendChild(label);
    }

    if (nowcastFrames.length > 1) {
      buildNowcastBar();
    }

    // 降水ナウキャストのコマ一覧を取り直し、「現在」のコマへ戻す。実況が1コマも
    // 取れない・最初の読み込みでレイヤー自体が作られなかった場合は失敗として
    // 投げる(後者は再読み込みが要る)。
    async function refreshNowcast(force) {
      const frames = await fetchNowcastFrames(force);
      const source = map.getSource('nowcast');
      if (!frames.some((frame) => !frame.forecast) || !source || typeof source.setTiles !== 'function') {
        throw new Error('nowcast unavailable');
      }
      nowcastFrames = frames;
      nowcastNowIndex = findNowcastNowIndex(frames);
      source.setTiles([nowcastTileUrl(frames[nowcastNowIndex])]);
      if (frames.length > 1) {
        buildNowcastBar();
      }
    }

    // 積雪レイヤーの最新日付を取り直し、日付が変わっていればソースとレイヤーを
    // 作り直す(ラスターのURLを差し替える公開手段が無いため)。失敗時は例外。
    let snowState = null;
    function renderSnowLabel() {
      if (!snowState) {
        return;
      }
      const days = daysSinceJstDate(snowState.date);
      const [, month, day] = snowState.date.split('-').map(Number);
      const age = days <= 0 ? '今日' : `${days}日前`;
      snowText.textContent = `積雪（衛星）${month}/${day}時点・${age}`;
      snowLabel.classList.toggle('is-stale', days >= SNOW_STALE_DAYS);
    }

    async function refreshSnow(force) {
      const latest = await fetchSnowLatest(force);
      ensurePmtilesProtocol();
      if (!snowState || snowState.date !== latest.date || !map.getSource('snow')) {
        if (map.getLayer('snow-raster')) {
          map.removeLayer('snow-raster');
        }
        if (map.getSource('snow')) {
          map.removeSource('snow');
        }
        map.addSource('snow', { type: 'raster', url: latest.tilesUrl, tileSize: 256, attribution: SNOW_ATTRIBUTION });
        map.addLayer(
          {
            id: 'snow-raster',
            type: 'raster',
            source: 'snow',
            layout: { visibility: snowToggle.checked ? 'visible' : 'none' },
            // 'nearest'：セルは離散的な状態(雪/雪なし×経過日数)で、補間すると
            // 定義にない中間色ができる。
            paint: { 'raster-opacity': 0.85, 'raster-resampling': 'nearest' }
          },
          snowBeforeId
        );
      }
      snowState = latest;
      snowToggle.disabled = false;
      renderSnowLabel();
    }

    snowToggle.addEventListener('change', () => {
      if (map.getLayer('snow-raster')) {
        map.setLayoutProperty('snow-raster', 'visibility', snowToggle.checked ? 'visible' : 'none');
      }
    });

    let warningsByAreaCode = new Map();
    let unknownAreaCodes = [];
    let failedWarningOffices = [];
    let failedLayerNames = [];
    let warningsLoaded = false;
    let warningReportedAt = null;
    let lastFetchedAt = null;
    let refreshing = false;
    // これを超えて取り直していない時は、状態表示を警告色にして更新を促す。
    // 警報の発表間隔や、JMA側のフィードの更新間隔に比べて十分長く、手動更新
    // の運用でも平常時には出ない長さ。
    const STALE_AFTER_MS = 10 * 60 * 1000;

    function renderNotices() {
      const lines = [];
      if (failedWarningOffices.length > 0) {
        lines.push(
          `警報・注意報を取得できなかった地域：${failedWarningOffices.map((office) => office.name).join('、')}。` +
            '灰色の地域は「警報なし」ではなく「不明」です。'
        );
      }
      if (failedLayerNames.length > 0) {
        lines.push(
          `取得できなかったレイヤー：${failedLayerNames.join('、')}。` +
            '表示が空でも「なし」とは限りません（前回取得分が残っている場合があります）。'
        );
      }
      dataWarningBar.replaceChildren(
        ...lines.map((line) => {
          const row = document.createElement('div');
          row.textContent = line;
          return row;
        })
      );
      dataWarningBar.hidden = lines.length === 0;
    }

    function renderStatus() {
      if (!lastFetchedAt) {
        statusText.textContent = '取得中…';
        return;
      }
      const clock = (date) => date.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit', hour12: false });
      const parts = [];
      if (warningReportedAt) {
        const reported = new Date(warningReportedAt);
        parts.push(
          `警報 ${reported.toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })} 発表`
        );
      }
      parts.push(`取得 ${clock(new Date(lastFetchedAt))}`);
      const ageMs = Date.now() - lastFetchedAt;
      const stale = ageMs > STALE_AFTER_MS;
      if (stale) {
        parts.push(`取得から${Math.floor(ageMs / 60000)}分経過 — 「更新」で最新の状況に取り直せます`);
      }
      statusText.textContent = parts.join('　');
      statusText.classList.toggle('is-stale', stale);
    }

    function applyWarningState(byAreaCode, failedOffices) {
      warningsLoaded = true;
      warningsByAreaCode = byAreaCode;
      failedWarningOffices = failedOffices;
      unknownAreaCodes = failedOffices.flatMap((office) => office.areaCodes);
      map.setPaintProperty('jma-warning-fill', 'fill-color', buildFillColorExpression(byAreaCode, unknownAreaCodes));
      map.setPaintProperty('jma-warning-fill', 'fill-opacity', buildFillOpacityExpression(byAreaCode, unknownAreaCodes));
    }

    // 警報・地震・火山・アメダス・降水ナウキャストを取り直す(D82)。force=true
    // の時はsas0の共有キャッシュ(fetchJsonCached)もブラウザのHTTPキャッシュも
    // 迂回する。initial=true の最初の1回は、降水ナウキャストが既にスタイル構築
    // 時に取得済みなので取り直さない。
    async function refreshLive({ force, initial }) {
      if (refreshing) {
        return;
      }
      refreshing = true;
      refreshButton.disabled = true;
      refreshButton.textContent = '更新中…';

      const failedLayers = [];
      const updateLayer = (name, sourceId, promise) =>
        promise
          .then((geojson) => map.getSource(sourceId).setData(geojson))
          .catch(() => {
            failedLayers.push(name);
          });

      await Promise.all([
        fetchWarningsByAreaCode(force)
          .then(({ byAreaCode, failedOffices, reportedAt }) => {
            warningReportedAt = reportedAt;
            applyWarningState(byAreaCode, failedOffices);
          })
          // 取得処理そのものが例外で落ちた場合も、緑のまま放置せず全域を不明にする。
          .catch(() => {
            warningReportedAt = null;
            applyWarningState(new Map(), HOKKAIDO_OFFICES);
          }),
        updateLayer('地震', 'quake_points', fetchQuakePoints(force)),
        updateLayer('火山', 'volcano_points', fetchVolcanoPoints(force)),
        updateLayer('アメダス', 'amedas_points', fetchAmedasPoints(force)),
        refreshSnow(force).catch(() => {
          failedLayers.push('積雪');
          if (!snowState) {
            snowText.textContent = '積雪（衛星）取得できません';
          }
        }),
        initial
          ? Promise.resolve().then(() => {
              if (nowcastFrames.length === 0) {
                failedLayers.push('降水ナウキャスト');
              }
            })
          : refreshNowcast(force).catch(() => {
              failedLayers.push('降水ナウキャスト');
            })
      ]);

      failedLayerNames = failedLayers;
      lastFetchedAt = Date.now();
      renderNotices();
      renderStatus();
      refreshButton.disabled = false;
      refreshButton.textContent = '更新';
      refreshing = false;
    }

    refreshButton.addEventListener('click', () => {
      refreshLive({ force: true, initial: false });
    });
    // 経過時間の表示を進める(取得そのものは行わない)。
    const statusTimer = setInterval(() => {
      renderStatus();
      renderSnowLabel();
    }, 30 * 1000);
    renderStatus();

    // 日付は取れたがPMTilesファイル自体が読めない(公開途中・404等)場合は、
    // 例外にならず地図のerrorイベントだけが来る。画面の日付表示だけが残って
    // 「雪なし」に見えないよう、取得失敗として帯に出す(D88)。
    map.on('error', (event) => {
      if (event && event.sourceId === 'snow' && !failedLayerNames.includes('積雪')) {
        failedLayerNames = [...failedLayerNames, '積雪'];
        renderNotices();
      }
    });

    map.on('load', () => {
      refreshLive({ force: false, initial: true });
      // 電子基準点は位置情報(ほぼ静的)なので、更新ボタンの対象外(D82)。
      fetchReferencePoints()
        .then((geojson) => map.getSource('reference_points').setData(geojson))
        .catch(() => {});
    });

    map.on('mouseenter', 'ksj-n03-fill', () => {
      map.getCanvas().style.cursor = 'pointer';
    });
    map.on('mouseleave', 'ksj-n03-fill', () => {
      map.getCanvas().style.cursor = '';
    });

    // Hover updates the docked info panel (ambient, non-blocking); click
    // opens a popup with a link, from ksj-n03-fill only. Splitting it this
    // way (rather than a click handler per layer) is deliberate — both fill
    // layers cover the same ground, so two independent click handlers used
    // to both fire on one click and stack two overlapping popups. See
    // DECISIONS.md D29. Quake/volcano points (D47) take priority over the
    // polygons underneath when present — they're the more specific thing
    // under the cursor — and are hover-only, no click/link (unlike
    // ksj-n03-fill, neither has an obvious single link target).
    map.on('mousemove', (event) => {
      const features = map.queryRenderedFeatures(event.point, {
        layers: [
          'quake-epicenter',
          'volcano-point',
          'amedas-point',
          'reference-point',
          'ksj-n03-fill',
          'jma-warning-fill'
        ]
      });
      if (features.length === 0) {
        renderInfoPanel(infoPanel, {});
        return;
      }

      const quakeFeature = features.find((feature) => feature.layer.id === 'quake-epicenter');
      if (quakeFeature) {
        const props = quakeFeature.properties;
        renderInfoPanel(infoPanel, {
          pointTitle: props.name,
          pointSubtitle: props.time,
          pointStatus: `M${props.magLabel}　北海道内最大震度${props.intensity}`
        });
        return;
      }

      const volcanoFeature = features.find((feature) => feature.layer.id === 'volcano-point');
      if (volcanoFeature) {
        renderInfoPanel(infoPanel, {
          pointTitle: volcanoFeature.properties.name,
          pointStatus: volcanoFeature.properties.levelName
        });
        return;
      }

      const amedasFeature = features.find((feature) => feature.layer.id === 'amedas-point');
      if (amedasFeature) {
        const props = amedasFeature.properties;
        const statusParts = [`降水量（1時間）：${props.precipitation1hLabel}`, `（24時間：${props.precipitation24hLabel}）`];
        if (props.windLabel) {
          statusParts.push(`　${props.windLabel}`);
        }
        renderInfoPanel(infoPanel, {
          pointTitle: `${props.name}（アメダス）`,
          pointSubtitle: props.tempLabel,
          pointStatus: statusParts.join('')
        });
        return;
      }

      const referenceFeature = features.find((feature) => feature.layer.id === 'reference-point');
      if (referenceFeature) {
        const props = referenceFeature.properties;
        renderInfoPanel(infoPanel, {
          pointTitle: `${props.name}（電子基準点）`,
          pointSubtitle: props.code,
          pointStatus: props.status
        });
        return;
      }

      const muniFeature = features.find((feature) => feature.layer.id === 'ksj-n03-fill');
      const warnFeature = features.find((feature) => feature.layer.id === 'jma-warning-fill');
      renderInfoPanel(infoPanel, {
        municipalityName: muniFeature ? muniFeature.properties.municipality : null,
        areaName: warnFeature ? warnFeature.properties.name : null,
        activeWarnings: warnFeature ? warningsByAreaCode.get(warnFeature.properties.code) || [] : [],
        warningUnknown: Boolean(warnFeature) && unknownAreaCodes.includes(warnFeature.properties.code),
        warningPending: Boolean(warnFeature) && !warningsLoaded
      });
    });
    mapDiv.addEventListener('mouseleave', () => renderInfoPanel(infoPanel, {}));

    map.on('click', 'ksj-n03-fill', (event) => {
      const feature = event.features && event.features[0];
      if (!feature) {
        return;
      }
      // No popup for a municipality with no registered link (nothing to
      // click through to) — the hover panel already told the user its name
      // and warning status; a click implies wanting to open something.
      const match = findMunicipalityLink(feature.properties);
      if (!match) {
        return;
      }
      new maplibregl.Popup().setLngLat(event.lngLat).setHTML(linkRowHtml(match)).addTo(map);
    });

    return () => {
      clearInterval(statusTimer);
      map.remove();
    };
  }

  SAS0.registerInstrument({
    key: 'hkd-map',
    name: config.title || '状況図',
    parentKey: 'root',
    autoRefresh: false,
    // 0, not 1 — root now also holds several auto-ordered instruments
    // (D54's 気象庁 flattening) whose order starts at 1 (core.js's
    // autoOrder counter). A tie at 1 would let script-load sequence decide,
    // which isn't guaranteed to keep 状況図 first. See DECISIONS.md D54.
    order: 0,
    render
  });
})();

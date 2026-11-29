// /esp_ide_v2/sw.js — robustní PWA cache
// scope: /esp_ide_v2/
// Verze ma jediny zdroj v index.html. Worker ji prevezme z registracni URL,
// napr. sw.js?v=<APP_VERSION>.
const SW_SCRIPT_URL = new URL(self.location.href);
const APP_VERSION = SW_SCRIPT_URL.searchParams.get('v') || 'unversioned';
const CACHE_PREFIX = 'espide-static-';
const STATIC_CACHE = `${CACHE_PREFIX}${APP_VERSION}`;
const BASE = new URL('./', self.registration.scope).href;
const PRECACHE_CONCURRENCY = 8;
const ASSET_PACK_INDEX_PATH = 'asset-packs.json';
const ASSET_PACK_FORMAT_VERSION = 'v1';
const EXPECTED_ASSET_PACKS = new Set(['media.pak', 'display_designer.pak']);
const MAX_ASSET_PACK_BYTES = 32 * 1024 * 1024;
const MAX_ASSET_PACK_MANIFEST_BYTES = 2 * 1024 * 1024;
const ASSET_PACK_INDEX_TIMEOUT_MS = 5000;
const ASSET_PACK_DOWNLOAD_TIMEOUT_MS = 10000;
// BEGIN GENERATED ASSET PACK FALLBACKS
const ASSET_PACK_FALLBACK_PATHS = {
  "media.pak": [
    "media/1x1.gif",
    "media/ble_img0.gif",
    "media/ble_img0.png",
    "media/ble_img1.png",
    "media/ble_img2.png",
    "media/ble_img3.png",
    "media/ble_img4.png",
    "media/ble_img5.png",
    "media/blockly_switch.png",
    "media/blockly_switch2.png",
    "media/blockly_switch2_en.png",
    "media/code_switch2.png",
    "media/dark_ble_img0.gif",
    "media/dark_ble_img0.png",
    "media/dark_ble_img1.png",
    "media/dark_ble_img2.png",
    "media/dark_ble_img3.png",
    "media/dark_ble_img4.png",
    "media/dark_ble_img5.png",
    "media/dark_blockly_switch.png",
    "media/dark_blockly_switch2.png",
    "media/dark_blockly_switch2_en.png",
    "media/dark_code_switch2.png",
    "media/dark_gamepad.png",
    "media/dark_topbar_blk.png",
    "media/dark_usb_img0.gif",
    "media/dark_usb_img0.png",
    "media/dark_usb_img1.png",
    "media/dark_usb_img2.png",
    "media/dark_usb_img3.png",
    "media/dark_usb_img4.png",
    "media/dark_usb_img5.png",
    "media/display_designer_brush.svg",
    "media/display_designer_eraser.svg",
    "media/display_designer_trash.svg",
    "media/gamepad.png",
    "media/icon-192.png",
    "media/icon-512.png",
    "media/icons/clear.png",
    "media/icons/copy.png",
    "media/icons/delete.png",
    "media/icons/download.png",
    "media/icons/exit.png",
    "media/icons/home.png",
    "media/icons/move.png",
    "media/icons/new_folder.png",
    "media/icons/rename.png",
    "media/icons/upload.png",
    "media/new_menu/btn_redo.png",
    "media/new_menu/btn_run.png",
    "media/new_menu/btn_stop.png",
    "media/new_menu/btn_undo.png",
    "media/new_menu/dashboard_run.png",
    "media/new_menu/dashboard_stop.png",
    "media/new_menu/debugging.png",
    "media/new_menu/item_about.png",
    "media/new_menu/item_auto_start_blocks.png",
    "media/new_menu/item_auto_start_blocks_en.png",
    "media/new_menu/item_autostart.png",
    "media/new_menu/item_ble_settings.png",
    "media/new_menu/item_blocks_display.png",
    "media/new_menu/item_bluetooth.png",
    "media/new_menu/item_bluetooth_connected.png",
    "media/new_menu/item_bluetooth_disconnected.png",
    "media/new_menu/item_bluetooth_error.png",
    "media/new_menu/item_changelog.png",
    "media/new_menu/item_dashboard.png",
    "media/new_menu/item_device_info.png",
    "media/new_menu/item_examples.png",
    "media/new_menu/item_extensions.png",
    "media/new_menu/item_filemanager.png",
    "media/new_menu/item_firmware.png",
    "media/new_menu/item_joystick.png",
    "media/new_menu/item_language.png",
    "media/new_menu/item_load_shared.png",
    "media/new_menu/item_menu_type.png",
    "media/new_menu/item_open_esp.png",
    "media/new_menu/item_open_pc.png",
    "media/new_menu/item_processor.png",
    "media/new_menu/item_reset.png",
    "media/new_menu/item_save_esp.png",
    "media/new_menu/item_save_pc.png",
    "media/new_menu/item_screenshot.png",
    "media/new_menu/item_share.png",
    "media/new_menu/item_show_code.png",
    "media/new_menu/item_theme.png",
    "media/new_menu/item_toolbox_icons.png",
    "media/new_menu/item_usb.png",
    "media/new_menu/item_usb_connected.png",
    "media/new_menu/item_usb_disconnected.png",
    "media/new_menu/item_usb_error.png",
    "media/new_menu/item_version.png",
    "media/new_menu/item_webrepl_connected.png",
    "media/new_menu/item_webrepl_disconnected.png",
    "media/new_menu/item_welcome.png",
    "media/new_menu/menu_device.png",
    "media/new_menu/menu_info.png",
    "media/new_menu/menu_project.png",
    "media/new_menu/menu_settings.png",
    "media/quote0.png",
    "media/quote1.png",
    "media/sprites.png",
    "media/topbar_blk.png",
    "media/usb_img0.gif",
    "media/usb_img0.png",
    "media/usb_img1.png",
    "media/usb_img2.png",
    "media/usb_img3.png",
    "media/usb_img4.png",
    "media/usb_img5.png",
    "media/welcome/advanced.png",
    "media/welcome/basic.png",
    "media/welcome/empty.png"
  ],
  "display_designer.pak": [
    "js/display_designer/default_fonts/7_Seg_33x19.mfnt",
    "js/display_designer/default_fonts/7_Seg_33x19.png",
    "js/display_designer/default_fonts/Tamzen_13.mfnt",
    "js/display_designer/default_fonts/Tamzen_13.png",
    "js/display_designer/default_fonts/Tamzen_13_bold.mfnt",
    "js/display_designer/default_fonts/Tamzen_13_bold.png",
    "js/display_designer/default_fonts/Tamzen_16.mfnt",
    "js/display_designer/default_fonts/Tamzen_16.png",
    "js/display_designer/default_fonts/Tamzen_16_bold.mfnt",
    "js/display_designer/default_fonts/Tamzen_16_bold.png",
    "js/display_designer/default_fonts/Tamzen_8.mfnt",
    "js/display_designer/default_fonts/Tamzen_8.png",
    "js/display_designer/default_fonts/Tamzen_8_bold.mfnt",
    "js/display_designer/default_fonts/Tamzen_8_bold.png",
    "js/display_designer/default_fonts/font_12x24.mfnt",
    "js/display_designer/default_fonts/font_12x24.png",
    "js/display_designer/default_fonts/font_16x28.mfnt",
    "js/display_designer/default_fonts/font_16x28.png",
    "js/display_designer/default_fonts/font_3x6.mfnt",
    "js/display_designer/default_fonts/font_3x6.png",
    "js/display_designer/default_fonts/font_5x8.mfnt",
    "js/display_designer/default_fonts/font_5x8.png",
    "js/display_designer/default_fonts/font_6x14_bold.mfnt",
    "js/display_designer/default_fonts/font_6x14_bold.png",
    "js/display_designer/default_fonts/font_7x16.mfnt",
    "js/display_designer/default_fonts/font_7x16.png",
    "js/display_designer/default_fonts/spleen_12.mfnt",
    "js/display_designer/default_fonts/spleen_12.png",
    "js/display_designer/default_fonts/spleen_16.mfnt",
    "js/display_designer/default_fonts/spleen_16.png",
    "js/display_designer/default_fonts/spleen_24.mfnt",
    "js/display_designer/default_fonts/spleen_24.png",
    "js/display_designer/default_fonts/spleen_32.mfnt",
    "js/display_designer/default_fonts/spleen_32.png",
    "js/display_designer/default_fonts/spleen_64.mfnt",
    "js/display_designer/default_fonts/spleen_64.png",
    "js/display_designer/default_fonts/spleen_8.mfnt",
    "js/display_designer/default_fonts/spleen_8.png",
    "js/display_designer/default_fonts/ter_12_bold.mfnt",
    "js/display_designer/default_fonts/ter_12_bold.png",
    "js/display_designer/default_fonts/ter_14_bold.mfnt",
    "js/display_designer/default_fonts/ter_14_bold.png",
    "js/display_designer/default_fonts/ter_14_narrow.mfnt",
    "js/display_designer/default_fonts/ter_14_narrow.png",
    "js/display_designer/default_fonts/ter_16_bold.mfnt",
    "js/display_designer/default_fonts/ter_16_bold.png",
    "js/display_designer/default_fonts/ter_16_narrow.mfnt",
    "js/display_designer/default_fonts/ter_16_narrow.png",
    "js/display_designer/default_fonts/ter_20_bold.mfnt",
    "js/display_designer/default_fonts/ter_20_bold.png",
    "js/display_designer/default_fonts/ter_20_narrow.mfnt",
    "js/display_designer/default_fonts/ter_20_narrow.png",
    "js/display_designer/default_fonts/ter_22_bold.mfnt",
    "js/display_designer/default_fonts/ter_22_bold.png",
    "js/display_designer/default_fonts/ter_22_narrow.mfnt",
    "js/display_designer/default_fonts/ter_22_narrow.png",
    "js/display_designer/default_fonts/ter_24_bold.mfnt",
    "js/display_designer/default_fonts/ter_24_bold.png",
    "js/display_designer/default_fonts/ter_24_narrow.mfnt",
    "js/display_designer/default_fonts/ter_24_narrow.png",
    "js/display_designer/default_fonts/ter_28_narrow.mfnt",
    "js/display_designer/default_fonts/ter_28_narrow.png",
    "js/display_designer/default_fonts/ter_32_bold.mfnt",
    "js/display_designer/default_fonts/ter_32_bold.png",
    "js/display_designer/default_fonts/ter_32_narrow.mfnt",
    "js/display_designer/default_fonts/ter_32_narrow.png",
    "js/display_designer/system_fonts/Bm437_Cordata_PPC-21.mfnt",
    "js/display_designer/system_fonts/Bm437_IBM_BIOS.mfnt",
    "js/display_designer/system_fonts/Bm437_IBM_EGA_8x14.mfnt",
    "js/display_designer/system_fonts/Bm437_IBM_VGA_8x16.mfnt",
    "js/display_designer/system_fonts/Bm437_ToshibaSat_9x16.mfnt"
  ]
};
// END GENERATED ASSET PACK FALLBACKS
// Keep the host's SW_INSTALL_TIMEOUT_MS at least this long.
const PRECACHE_TIMEOUT_MS = 45000;

// Přehledně udržovaný seznam. Duplicity se odfiltrují.
// Nepřidávej "./" kořen; stačí index.html.
// Pokud neco chybi na serveru, nova verze se neaktivuje a zustane stara
// kompletni offline cache. Klientsky loading ma vlastni casovy limit.
const PRECACHE_PATHS = [
  'changelog_cs.txt',
  'changelog_en.txt',
  'css/filemanager.css',
  'css/new_menu.css',
  'css/blockly_debug.css',
  'css/sweetalert2.min.css',
  'css/xterm.css',
  'js/display_designer/display_designer.css',
  'js/display_designer/font_editor.css',
  'favicon.ico',
  'filemanager.html',
  'img_editor.html',
  'img_editor_cs.html',
  'img_editor_de.html',
  'img_editor_en.html',
  'img_editor_es.html',
  'index.html',
  'i18n/en.json',
  'i18n/cs.json',
  'i18n/de.json',
  'i18n/es.json',
  'js/ace.js',
  'js/blockly_compressed.js',
  'js/blockly_project_dependencies.js',
  'js/blocks_compressed.js',
  'js/cs.js',
  'js/de.js',
  'js/es.js',
  'js/display_designer/bitmap_font_importer.js',
  'js/display_designer/default_fonts/catalog.js',
  'js/display_designer/display_designer.js',
  'js/display_designer/bitmap_codec.js',
  'js/display_designer/scene_compiler.js',
  'js/display_designer/font_editor.js',
  'js/display_designer/font_rasterizer.js',
  'js/display_designer/live_preview.js',
  'js/display_designer/display_targets.js',
  'js/display_designer/mfnt_codec.js',
  'js/en.js',
  'js/custom-dialog.js',
  'js/ext-language_tools.js',
  'js/html2canvas.min.js',
  'js/ext-searchbox.js',
  'js/espide_ai_api.js',
  'js/espide_ai_mcp_bridge.js',
  'js/examples_catalog.js',
  'js/filemanager.js',
  'js/mode-python.js',
  'js/new_menu.js',
  'js/blockly_debug.js',
  'js/blockly_debug_panel.js',
  'js/blockly_debug_runtime.js',
  'js/blockly_breakpoints.js',
  'js/pako.min.js',
  'js/python_compressed.js',
  'js/repl_web_bluetooth_serial.js',
  'js/repl_web_usb_serial.js',
  'js/repl_web_websocket.js',
  'js/dashboard_repl.js',
  'css/ui_theme_tokens.css',
  'js/dashboard_model.js',
  'js/dashboard_host.js',
  'js/dashboard_panel.html',
  'js/dashboard_controls.js',
  'js/dashboard_history.js',
  'js/dashboard_panel.css',
  'js/dashboard_vendor/gridstack-all.js',
  'js/dashboard_vendor/gridstack.min.css',
  'js/dashboard_panel.js',
  'js/dashboard_session.js',
  'js/dashboard_protocol.js',
  'js/snippets/python.js',
  'js/snippets/text.js',
  'js/split.min.js',
  'js/sweetalert2.all.min.js',
  'js/theme-chrome.js',
  'js/theme-espide_dark.js',
  'js/xterm.js',
  'manifest.webmanifest',
  'media/click.mp3',
  'media/click.ogg',
  'media/click.wav',
  'media/delete.mp3',
  'media/delete.ogg',
  'media/delete.wav',
  'media/disconnect.mp3',
  'media/disconnect.ogg',
  'media/disconnect.wav',
  'media/handclosed.cur',
  'media/handdelete.cur',
  'media/handopen.cur',
  'toolbox.xml',
  'toolbox_Generic.xml',
  'toolbox_ESP32.xml',
  'toolbox_ESP32C3.xml',
  'toolbox_ESP32S3.xml',
  'toolbox_ESP32S3_robo_board.xml',
  'toolbox_ESP32C6.xml',
  'toolbox_ESP8266.xml',
  'toolbox_RP2040.xml',
  'toolbox_RP2040_picoed.xml',
  'toolbox_RP2350.xml',
  'toolbox_ESPBIT.xml',
];


function canCacheResponse(res) {
  if (!res) return false;
  // cross-origin requesty – OK, status nevidíme
  if (res.type === 'opaque') return true;
  // musí být OK
  if (!res.ok) return false;
  // 206 Partial Content NESMÍ do cache
  if (res.status === 206) return false;
  return true;
}

// Tyto soubory index.html skutecne nacita s ?v=APP_VERSION. Ostatni polozky
// zustavaji pod URL, kterou pouziva jejich runtime pozadavek. Fallback
// ignoreSearch nize pokryva i stary filemanager.html a dynamicke loadery.
const VERSIONED_PRECACHE_PATHS = new Set([
  'js/dashboard_model.js',
  'js/dashboard_host.js',
  'js/dashboard_panel.html',
  'css/filemanager.css',
  'css/new_menu.css',
  'css/blockly_debug.css',
  'css/sweetalert2.min.css',
  'css/xterm.css',
  'js/display_designer/display_designer.css',
  'js/display_designer/font_editor.css',
  'i18n/en.json',
  'i18n/cs.json',
  'i18n/de.json',
  'i18n/es.json',
  'js/ace.js',
  'js/blockly_compressed.js',
  'js/blockly_project_dependencies.js',
  'js/blocks_compressed.js',
  'js/cs.js',
  'js/de.js',
  'js/es.js',
  'js/display_designer/bitmap_font_importer.js',
  'js/display_designer/bitmap_codec.js',
  'js/display_designer/display_designer.js',
  'js/display_designer/scene_compiler.js',
  'js/display_designer/font_editor.js',
  'js/display_designer/font_rasterizer.js',
  'js/display_designer/live_preview.js',
  'js/display_designer/display_targets.js',
  'js/display_designer/mfnt_codec.js',
  'js/en.js',
  'js/custom-dialog.js',
  'js/ext-language_tools.js',
  'js/espide_ai_api.js',
  'js/espide_ai_mcp_bridge.js',
  'js/examples_catalog.js',
  'js/filemanager.js',
  'js/html2canvas.min.js',
  'js/new_menu.js',
  'js/blockly_debug.js',
  'js/blockly_debug_panel.js',
  'js/blockly_debug_runtime.js',
  'js/blockly_breakpoints.js',
  'js/pako.min.js',
  'js/python_compressed.js',
  'js/repl_web_bluetooth_serial.js',
  'js/repl_web_usb_serial.js',
  'js/repl_web_websocket.js',
  'js/dashboard_repl.js',
  'js/split.min.js',
  'js/sweetalert2.all.min.js',
  'js/xterm.js',
]);

function toPrecacheUrl(path) {
  const url = new URL(path, BASE);
  if (VERSIONED_PRECACHE_PATHS.has(path)) url.searchParams.set('v', APP_VERSION);
  return url.href;
}

// Normalizace na absolutni URL a deduplikace.
const PRECACHE = Array.from(new Set(PRECACHE_PATHS))
  .map(toPrecacheUrl);
const PRECACHE_COMPLETE_URL = new URL(`.precache-complete?v=${encodeURIComponent(APP_VERSION)}`, BASE).href;
let precacheProgressClientsPromise = null;

async function publishPrecacheProgress(percent) {
  try {
    if (!precacheProgressClientsPromise) {
      precacheProgressClientsPromise = self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true
      });
    }
    const clients = await precacheProgressClientsPromise;
    const payload = {
      type: 'PRECACHE_PROGRESS',
      appVersion: APP_VERSION,
      percent
    };
    for (const client of clients) client.postMessage(payload);
  } catch (_) {
    // Progress is informational and must never make installation fail.
  }
}

function assertSafeAssetPath(path, packPath) {
  if (typeof path !== 'string' || !path || path.includes('\\') || /[?#]/.test(path)) {
    throw new Error(`Invalid asset path in ${packPath}`);
  }
  const parts = path.split('/');
  if (path.startsWith('/') || parts.some(part => !part || part === '.' || part === '..')) {
    throw new Error(`Unsafe asset path in ${packPath}: ${path}`);
  }

  const isAllowed = packPath === 'media.pak'
    ? path.startsWith('media/') && /\.(?:gif|png|svg)$/i.test(path)
    : path.startsWith('js/display_designer/') && /\.(?:mfnt|png)$/i.test(path);
  if (!isAllowed) throw new Error(`Unexpected asset path in ${packPath}: ${path}`);

  const url = new URL(path, BASE);
  if (!inScope(url)) throw new Error(`Asset escaped service-worker scope: ${path}`);
  return url.href;
}

function validateAssetPackIndex(index) {
  if (!index || index.version !== ASSET_PACK_FORMAT_VERSION || !Array.isArray(index.packs)) {
    throw new Error('Unsupported asset-pack index');
  }
  if (index.packs.length !== EXPECTED_ASSET_PACKS.size) {
    throw new Error('Asset-pack index has an unexpected pack count');
  }

  const seenPacks = new Set();
  const seenAssets = new Set();
  for (const pack of index.packs) {
    if (!pack || !EXPECTED_ASSET_PACKS.has(pack.path) || seenPacks.has(pack.path)) {
      throw new Error('Asset-pack index has an unexpected or duplicate pack');
    }
    if (!/^[a-f0-9]{64}$/.test(pack.sha256) || !Array.isArray(pack.files) || !pack.files.length) {
      throw new Error(`Invalid descriptor for ${pack.path}`);
    }
    seenPacks.add(pack.path);

    let expectedOffset = 0;
    let previousPath = '';
    for (const file of pack.files) {
      if (!file || !Number.isSafeInteger(file.offset) || file.offset !== expectedOffset ||
          !Number.isSafeInteger(file.length) || file.length < 0 ||
          typeof file.type !== 'string' || !file.type) {
        throw new Error(`Invalid file descriptor in ${pack.path}`);
      }
      assertSafeAssetPath(file.path, pack.path);
      if (file.path <= previousPath || seenAssets.has(file.path)) {
        throw new Error(`Unsorted or duplicate asset in ${pack.path}: ${file.path}`);
      }
      seenAssets.add(file.path);
      previousPath = file.path;
      expectedOffset += file.length;
      if (expectedOffset > MAX_ASSET_PACK_BYTES) {
        throw new Error(`${pack.path} is too large`);
      }
    }
  }

  for (const expectedPack of EXPECTED_ASSET_PACKS) {
    if (!seenPacks.has(expectedPack)) throw new Error(`Missing asset pack: ${expectedPack}`);
  }
  return index.packs;
}

async function fetchAssetPackIndex(signal) {
  const url = new URL(ASSET_PACK_INDEX_PATH, BASE);
  url.searchParams.set('v', APP_VERSION);
  const response = await fetchWithTimeout(url.href, signal, ASSET_PACK_INDEX_TIMEOUT_MS);
  if (!canCacheResponse(response) || response.type === 'opaque') {
    throw new Error(`Asset-pack index HTTP ${response && response.status}`);
  }
  const bytes = await response.arrayBuffer();
  if (!bytes.byteLength || bytes.byteLength > MAX_ASSET_PACK_MANIFEST_BYTES) {
    throw new Error('Asset-pack index has an invalid size');
  }
  return validateAssetPackIndex(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
}

async function sha256Hex(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function fetchWithTimeout(url, installSignal, timeoutMs) {
  const requestController = new AbortController();
  const abortRequest = () => requestController.abort();
  if (installSignal.aborted) abortRequest();
  else installSignal.addEventListener('abort', abortRequest, { once: true });
  const timer = setTimeout(abortRequest, timeoutMs);
  try {
    return await fetch(url, { cache: 'no-cache', signal: requestController.signal });
  } finally {
    clearTimeout(timer);
    installSignal.removeEventListener('abort', abortRequest);
  }
}

function getGeneratedFallbackUrls() {
  const packPaths = Object.keys(ASSET_PACK_FALLBACK_PATHS);
  if (packPaths.length !== EXPECTED_ASSET_PACKS.size) {
    throw new Error('Generated asset-pack fallback list has an unexpected pack count');
  }
  const urls = [];
  const seen = new Set();
  for (const packPath of EXPECTED_ASSET_PACKS) {
    const paths = ASSET_PACK_FALLBACK_PATHS[packPath];
    if (!Array.isArray(paths) || !paths.length) {
      throw new Error(`Generated asset-pack fallback list is missing ${packPath}`);
    }
    for (const path of paths) {
      const url = assertSafeAssetPath(path, packPath);
      if (seen.has(url)) throw new Error(`Duplicate generated fallback asset: ${path}`);
      seen.add(url);
      urls.push(url);
    }
  }
  return urls;
}

function parseAndValidateAssetPack(bytes, descriptor) {
  if (!(bytes instanceof ArrayBuffer) || bytes.byteLength < 5 || bytes.byteLength > MAX_ASSET_PACK_BYTES) {
    throw new Error(`${descriptor.path} has an invalid size`);
  }
  const manifestLength = new DataView(bytes, 0, 4).getUint32(0, true);
  if (!manifestLength || manifestLength > MAX_ASSET_PACK_MANIFEST_BYTES || 4 + manifestLength > bytes.byteLength) {
    throw new Error(`${descriptor.path} has an invalid manifest length`);
  }

  const manifestText = new TextDecoder('utf-8', { fatal: true })
    .decode(new Uint8Array(bytes, 4, manifestLength));
  const manifest = JSON.parse(manifestText);
  if (!manifest || manifest.version !== ASSET_PACK_FORMAT_VERSION || !Array.isArray(manifest.files) ||
      manifest.files.length !== descriptor.files.length) {
    throw new Error(`${descriptor.path} has an invalid manifest`);
  }

  let dataLength = 0;
  for (let index = 0; index < manifest.files.length; index++) {
    const actual = manifest.files[index];
    const expected = descriptor.files[index];
    if (!actual || actual.path !== expected.path || actual.offset !== expected.offset ||
        actual.length !== expected.length || actual.type !== expected.type) {
      throw new Error(`${descriptor.path} manifest does not match its index`);
    }
    dataLength = actual.offset + actual.length;
  }
  const dataStart = 4 + manifestLength;
  if (dataStart + dataLength !== bytes.byteLength) {
    throw new Error(`${descriptor.path} data length does not match its manifest`);
  }
  return { dataStart, files: manifest.files };
}

async function runConcurrent(items, operation) {
  let nextIndex = 0;
  const failures = [];
  async function worker() {
    while (nextIndex < items.length) {
      const index = nextIndex++;
      try {
        await operation(items[index]);
      } catch (error) {
        failures.push([items[index], String(error)]);
      }
    }
  }
  const workerCount = Math.min(PRECACHE_CONCURRENCY, items.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return failures;
}

async function precacheCurrentVersion() {
  const cache = await caches.open(STATIC_CACHE);

  // Opakovany update stejne verze nesmi znovu stahovat hotovou cache.
  if (await cache.match(PRECACHE_COMPLETE_URL)) return;

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, PRECACHE_TIMEOUT_MS);
  let fetched = 0;
  let reused = 0;
  let packDownloads = 0;
  let packFallbacks = 0;
  const completedUrls = new Set();
  let lastPercent = -1;
  let progressQueue = Promise.resolve();
  let totalAssets = PRECACHE.length;

  function reportProgress() {
    const percent = totalAssets
      ? Math.min(100, Math.floor(completedUrls.size * 100 / totalAssets))
      : 100;
    if (percent === lastPercent) return;
    lastPercent = percent;
    progressQueue = progressQueue
      .then(() => publishPrecacheProgress(percent))
      .catch(() => {});
  }

  function markComplete(url) {
    if (completedUrls.has(url)) return;
    completedUrls.add(url);
    reportProgress();
  }

  async function cacheOriginalAssets(urls) {
    return runConcurrent(urls, async url => {
      // Po neuspesnem predchozim pokusu pouzij uz dokoncene polozky stejne verze.
      if (await cache.match(url)) {
        reused++;
        markComplete(url);
        return;
      }
      const response = await fetch(url, { cache: 'no-cache', signal: controller.signal });
      if (!canCacheResponse(response)) throw new Error(`HTTP ${response && response.status}`);
      await cache.put(url, response.clone());
      fetched++;
      markComplete(url);
    });
  }

  async function cacheAssetPack(descriptor) {
    const assetUrls = descriptor.files.map(file => assertSafeAssetPath(file.path, descriptor.path));
    const existing = await Promise.all(assetUrls.map(url => cache.match(url)));
    if (existing.every(Boolean)) {
      reused += assetUrls.length;
      assetUrls.forEach(markComplete);
      return;
    }

    try {
      const packUrl = new URL(descriptor.path, BASE);
      packUrl.searchParams.set('v', APP_VERSION);
      const response = await fetchWithTimeout(
        packUrl.href,
        controller.signal,
        ASSET_PACK_DOWNLOAD_TIMEOUT_MS
      );
      if (!canCacheResponse(response) || response.type === 'opaque') {
        throw new Error(`HTTP ${response && response.status}`);
      }
      const bytes = await response.arrayBuffer();
      if (await sha256Hex(bytes) !== descriptor.sha256) {
        throw new Error(`${descriptor.path} checksum mismatch`);
      }
      const parsed = parseAndValidateAssetPack(bytes, descriptor);
      const failures = await runConcurrent(parsed.files, async file => {
        const url = assertSafeAssetPath(file.path, descriptor.path);
        const body = bytes.slice(
          parsed.dataStart + file.offset,
          parsed.dataStart + file.offset + file.length
        );
        await cache.put(url, new Response(body, {
          status: 200,
          headers: {
            'Content-Type': file.type,
            'Content-Length': String(file.length),
          },
        }));
        markComplete(url);
      });
      if (failures.length) throw new Error(`Cache write failed for ${failures.length} packed asset(s)`);
      packDownloads++;
    } catch (packError) {
      // Balik je pouze optimalizace. Pri chybe overeni, stazeni nebo rozbaleni
      // se vsechny jeho soubory nactou z puvodnich URL.
      console.warn('ASSET_PACK_FALLBACK', descriptor.path, String(packError));
      packFallbacks++;
      const failures = await cacheOriginalAssets(assetUrls);
      if (failures.length) {
        throw new Error(`${descriptor.path} fallback failed for ${failures.length} asset(s)`);
      }
    }
  }

  try {
    let assetPacks = null;
    let generatedFallbackUrls = null;
    try {
      assetPacks = await fetchAssetPackIndex(controller.signal);
      totalAssets += assetPacks.reduce((count, pack) => count + pack.files.length, 0);
    } catch (indexError) {
      // Ani index neni jedinym bodem selhani. Pokud chybi nebo je poskozeny,
      // pouzije se buildem vlozeny seznam puvodnich URL.
      console.warn('ASSET_PACK_INDEX_FALLBACK', String(indexError));
      generatedFallbackUrls = getGeneratedFallbackUrls();
      totalAssets += generatedFallbackUrls.length;
      packFallbacks += EXPECTED_ASSET_PACKS.size;
    }
    reportProgress();

    const regularPrecachePromise = cacheOriginalAssets(PRECACHE);
    const packPromises = assetPacks
      ? assetPacks.map(cacheAssetPack)
      : [cacheOriginalAssets(generatedFallbackUrls).then(failures => {
          if (failures.length) {
            throw new Error(`Asset-pack index fallback failed for ${failures.length} asset(s)`);
          }
        })];
    const results = await Promise.allSettled([
      regularPrecachePromise.then(failures => {
        if (failures.length) throw new Error(`Precache failed for ${failures.length} regular asset(s)`);
      }),
      ...packPromises,
    ]);
    await progressQueue;
    const failures = results.filter(result => result.status === 'rejected');
    if (failures.length) {
      console.error('PRECACHE_FAILED', { timedOut, failures });
      throw new Error(timedOut
        ? `Precache timeout after ${PRECACHE_TIMEOUT_MS} ms`
        : `Precache failed in ${failures.length} operation(s)`);
    }
    if (completedUrls.size !== totalAssets) throw new Error('Precache completed with missing assets');
    await cache.put(PRECACHE_COMPLETE_URL, new Response(JSON.stringify({
      version: APP_VERSION,
      assets: totalAssets,
      fetched,
      reused,
      packDownloads,
      packFallbacks
    }), { headers: { 'Content-Type': 'application/json' } }));
  } finally {
    clearTimeout(timer);
  }
}

// ------- INSTALL: paralelni, uplny a casove omezeny precache -------
self.addEventListener('install', (e) => {
  // Zadne automaticke skipWaiting: aktivaci povoli stranka az pod loadingem.
  e.waitUntil(precacheCurrentVersion());
});

// ------- ACTIVATE: úklid starých verzí + claim + navigationPreload -------
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys.map(k => (k !== STATIC_CACHE && k.startsWith('espide-static-')) && caches.delete(k))
    );
    try { await self.registration.navigationPreload.enable(); } catch (_) {}
    await self.clients.claim();
  })());
});

function inScope(u) {
  const scopePath = new URL('.', BASE).pathname;
  return u.origin === location.origin && u.pathname.startsWith(scopePath);
}

function isXML(u) {
  return /\.(xml|blk)(\?.*)?$/i.test(u.pathname);
}

function isExampleProject(u) {
  const examplesPath = new URL('examples/', BASE).pathname;
  return u.pathname.startsWith(examplesPath) && /\.blk$/i.test(u.pathname);
}


self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (!inScope(url)) return;

  e.respondWith((async () => {
    const cache = await caches.open(STATIC_CACHE);

    // 1) Navigace → network-first s fallbackem na index.html
    if (req.mode === 'navigate' || (req.headers.get('accept') || '').includes('text/html')) {
      // The dashboard iframe is its own document, never an offline IDE shell.
      const documentKey = ['dashboard.html', 'tools/dashboard/usb-demo.html', 'js/dashboard_panel.html']
        .some(path => url.pathname === new URL(path, BASE).pathname)
        ? req : new URL('index.html', BASE).href;
      try {
        const preload = await e.preloadResponse;
        const res = preload || await fetch(req);
        if (canCacheResponse(res)) {
          cache.put(documentKey, res.clone());
        }
        return res;
      } catch {
        return (await cache.match(documentKey, { ignoreSearch: true })) || Response.error();
      }
    }

    // 2) Examples → freshest server copy, cached copy only when offline.
    if (isExampleProject(url)) {
      try {
        const res = await fetch(req, { cache: 'no-cache' });
        if (canCacheResponse(res)) await cache.put(req, res.clone());
        return res;
      } catch {
        return (await cache.match(req, { ignoreSearch: true }))
          || new Response('', { status: 404, statusText: 'Offline example not in cache' });
      }
    }

    // 3) Other XML/BLK → cache-first, without fallback to index.html.
    if (isXML(url)) {
      const hit = await cache.match(req, { ignoreSearch: true });
      if (hit) return hit;
      try {
      const res = await fetch(req);
      if (canCacheResponse(res)) {
          await cache.put(req, res.clone());
      }
      return res;
      } catch {
        // vrať 404, ať to klient správně zachytí
        return new Response('', { status: 404, statusText: 'Offline XML not in cache' });
      }
    }


    // 4) Ostatni statika -> nemenny cache-first v ramci aktualni APP_VERSION.
    // Po zmene souboru se musi zvysit APP_VERSION; pak vznikne nova cache.
    const isStatic = /\.(?:js|css|png|jpg|jpeg|gif|svg|webp|ico|json|wasm|mfnt|mp3|ogg|wav|cur)(\?.*)?$/i.test(url.pathname);
    if (isStatic) {
      const hit = (await cache.match(req)) || (await cache.match(req, { ignoreSearch: true }));
      if (hit) return hit;

      try {
        const res = await fetch(req);
        if (canCacheResponse(res)) {
          try {
            await cache.put(req, res.clone());
          } catch (e) {
            // sem max. log do console v SW, ale hlavně nepropagovat výjimku
            // console.warn('cache put failed', e);
          }
        }
        return res;           // i 206 vrátíme klientovi, jen ho necacheujeme
      } catch {
        // pro statiku (včetně audio) už NEVRACEJ index.html
        return (await cache.match(req, { ignoreSearch: true })) || Response.error();
      }
    }




    // 5) Default → network-first, fallback cache
    try {
      const res = await fetch(req);
      if (canCacheResponse(res)) {
        try {
          await cache.put(req, res.clone());
        } catch (e) {
          // ignoruj chybu cache.put
        }
      }
      return res;
    } catch {
      return (await cache.match(req, { ignoreSearch: true }))
          || (await cache.match(new URL('index.html', BASE).href));
    }

  })());
});

// SW client messaging: activation + version query.
self.addEventListener('message', (e) => {
  const data = e && e.data;
  if (data === 'skipWaiting') {
    self.skipWaiting();
    return;
  }
  if (data && data.type === 'GET_VERSION') {
    const payload = { type: 'SW_VERSION', version: STATIC_CACHE, appVersion: APP_VERSION };
    try {
      if (e.ports && e.ports[0]) e.ports[0].postMessage(payload);
      else if (e.source && typeof e.source.postMessage === 'function') e.source.postMessage(payload);
    } catch (_) {}
  }
});

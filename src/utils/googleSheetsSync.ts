import * as XLSX from 'xlsx';
import type { DivisionOpsRecord, InspectionRecord, SlaRecord } from '../types/erp';
import {
  DIVISION_CHECKLIST_TEMPLATES,
  loadDivisionChecklistState,
  saveDivisionChecklistState,
  type ChecklistDivisionId,
  type ChecklistShiftKey,
  type DivisionDailyChecklistState,
} from './divisionChecklistTemplates';
import { getLocalIsoDate } from './erpLogic';
import {
  loadLocalErpDb,
  saveLocalErpDb,
  type LocalErpDatabase,
} from './localErpStore';
import {
  loadPdfSignatureConfig,
  PDF_SIGNATURE_STORAGE_KEY,
  savePdfSignatureConfig,
  type PdfSignatureConfig,
} from './pdfSignatureSettings';
import { canonicalHash, getSyncStatus, syncKvValueToCloud, waitForInitialSync } from './realtimeSync';

export const GSHEETS_CONFIG_STORAGE_KEY = 'mhkn_ga_gsheets_config_v1';
export const GSHEETS_LOGS_STORAGE_KEY = 'mhkn_ga_gsheets_logs_v1';
export const GSHEETS_MAX_LOGS = 20;

export interface GoogleSheetsSyncConfig {
  scriptUrl: string;
  autoSync: boolean;
  lastSyncAt: string | null;
  lastSyncTimeLabel: string | null;
  lastMessage: string | null;
  lastOk: boolean | null;
}

export interface GoogleSheetsSyncLogEntry {
  id: string;
  status: 'OK' | 'ERR';
  actionTitle: string;
  summary: string;
  endpointHint: string;
  durationMs: number;
  timestampLabel: string;
  createdAt: string;
}

export interface SyncActionResult {
  ok: boolean;
  message: string;
  durationMs: number;
  syncedRows: number;
  timestampLabel: string;
  logEntry: GoogleSheetsSyncLogEntry;
  /** Sebagian edit/hapus Sheets tidak diterapkan; ok=false, data lain tetap diterapkan. */
  partial?: boolean;
  /** Auto-sync ditahan (belum terbukti versi terbaru); bukan kegagalan permanen. */
  held?: boolean;
  issues?: string[];
}

export function isValidAppsScriptUrl(url: string): boolean {
  const clean = (url || '').trim();
  if (!clean) return false;
  try {
    const parsed = new URL(clean);
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname === 'script.google.com' &&
      /\/macros\/s\/[^/]+\/exec\/?$/i.test(parsed.pathname)
    );
  } catch {
    return false;
  }
}

export function formatIndonesianTimeDots(d: Date = new Date()): string {
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}.${mm}.${ss}`;
}

export function formatIndonesianLogTimestamp(d: Date = new Date()): string {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  const day = d.getDate();
  const mon = months[d.getMonth()];
  return `${day} ${mon}, ${formatIndonesianTimeDots(d)}`;
}

export function truncateEndpointHint(url: string): string {
  const clean = (url || '').trim();
  if (!clean) return '(URL belum diatur)';
  if (clean.length <= 46) return clean;
  return `${clean.slice(0, 28)}...${clean.slice(-14)}`;
}

export function loadGoogleSheetsConfig(): GoogleSheetsSyncConfig {
  const fallback: GoogleSheetsSyncConfig = {
    scriptUrl: '',
    autoSync: true,
    lastSyncAt: null,
    lastSyncTimeLabel: null,
    lastMessage: null,
    lastOk: null,
  };
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(GSHEETS_CONFIG_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<GoogleSheetsSyncConfig>;
    return { ...fallback, ...parsed };
  } catch {
    return fallback;
  }
}

export function saveGoogleSheetsConfig(
  cfg: GoogleSheetsSyncConfig,
  options: { syncToCloud?: boolean } = {},
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(GSHEETS_CONFIG_STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // kuota lokal penuh: tetap sinkronkan ke cloud di bawah
  }
  // Config tersinkron antarperangkat via KV agar URL/autoSync yang diatur
  // admin di satu perangkat berlaku di perangkat lain. Guard: config tanpa
  // URL valid (mis. toggle autoSync di perangkat yang belum diatur) tidak
  // boleh menimpa URL perangkat lain; pengosongan URL yang disengaja
  // memakai syncToCloud eksplisit dari modal.
  if (options.syncToCloud ?? isValidAppsScriptUrl(cfg.scriptUrl)) {
    syncKvValueToCloud(GSHEETS_CONFIG_STORAGE_KEY, cfg, 'gsheets-config');
  }
}

export function loadGoogleSheetsLogs(): GoogleSheetsSyncLogEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(GSHEETS_LOGS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as GoogleSheetsSyncLogEntry[]).slice(0, GSHEETS_MAX_LOGS) : [];
  } catch {
    return [];
  }
}

export function appendGoogleSheetsLog(entry: GoogleSheetsSyncLogEntry): GoogleSheetsSyncLogEntry[] {
  const next = [entry, ...loadGoogleSheetsLogs()].slice(0, GSHEETS_MAX_LOGS);
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(GSHEETS_LOGS_STORAGE_KEY, JSON.stringify(next));
  }
  return next;
}

export function clearGoogleSheetsLogs(): void {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(GSHEETS_LOGS_STORAGE_KEY);
}


// ---------------------------------------------------------------------------
// Baseline Sheets per perangkat: versi snapshot terakhir yang TERBUKTI sudah
// dilihat perangkat ini (push/pull berhasil), beserta id+hash record saat
// itu. Tanpa baseline, perangkat basi tidak bisa membedakan "record dihapus
// di Sheets" dari "record lokal baru yang belum pernah ke Sheets", dan
// auto-push tidak bisa membuktikan spreadsheet belum berubah di perangkat
// lain. Baseline hanya maju setelah push/pull tuntas tanpa isu parsial.
// ---------------------------------------------------------------------------
export const GSHEETS_BASELINE_STORAGE_KEY = 'mhkn_ga_gsheets_baseline_v1';

export interface SheetsSyncBaseline {
  scriptUrl: string;
  /** Versi CAS dari Code.gs baru; null bila deployment lama belum punya. */
  syncVersion: number | null;
  /** stateSnapshot.updatedAt terakhir yang terbukti dilihat perangkat ini. */
  stateUpdatedAt: string | null;
  recordHashes: Record<string, Record<string, string>>;
  checklistHashes: Record<string, string>;
  savedAt: string;
}

export function loadSheetsBaseline(scriptUrl: string): SheetsSyncBaseline | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(GSHEETS_BASELINE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SheetsSyncBaseline;
    if (!parsed || parsed.scriptUrl !== scriptUrl) return null;
    return {
      ...parsed,
      syncVersion: typeof parsed.syncVersion === 'number' ? parsed.syncVersion : null,
      stateUpdatedAt: parsed.stateUpdatedAt ?? null,
      recordHashes: parsed.recordHashes ?? {},
      checklistHashes: parsed.checklistHashes ?? {},
    };
  } catch {
    return null;
  }
}

export function saveSheetsBaseline(baseline: SheetsSyncBaseline): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(GSHEETS_BASELINE_STORAGE_KEY, JSON.stringify(baseline));
  } catch {
    // Kuota penuh: baseline tidak tersimpan berarti auto-push berikutnya
    // ditahan (aman), bukan menimpa spreadsheet membabi buta.
  }
}

export interface AutoPushGateInput {
  cloud: {
    initialSyncComplete: boolean;
    dataCompleteness: 'loading' | 'complete' | 'partial' | 'error' | 'local-only';
    incompleteSources?: string[];
  };
  baseline: Pick<SheetsSyncBaseline, 'syncVersion' | 'stateUpdatedAt'> | null;
  remote: {
    /** undefined = deployment Code.gs lama (belum melaporkan versi CAS). */
    syncVersion?: number | null;
    stateUpdatedAt?: string | null;
    hasSnapshot: boolean;
  };
}

/**
 * Gerbang auto-push: hanya boleh menimpa seluruh spreadsheet bila (1)
 * snapshot cloud selesai diterapkan dan terbukti lengkap (data lokal =
 * versi terbaru, bukan basis kosong/basi) dan (2) versi Sheets saat ini
 * sama dengan baseline yang sudah dilihat perangkat ini. Selain itu tahan
 * dan tampilkan sebagai sync tertahan/gagal, jangan menimpa.
 */
export function decideAutoPushGate(input: AutoPushGateInput): { allowed: boolean; reason: string } {
  const { cloud, baseline, remote } = input;
  if (cloud.dataCompleteness !== 'complete' && cloud.dataCompleteness !== 'local-only') {
    const detail = cloud.incompleteSources?.length ? ` (${cloud.incompleteSources.join(', ')})` : '';
    return {
      allowed: false,
      reason: `snapshot cloud belum terbukti lengkap${detail}; auto-push ditahan agar data basi/kosong tidak menimpa Google Sheets`,
    };
  }
  if (!cloud.initialSyncComplete && cloud.dataCompleteness !== 'local-only') {
    return { allowed: false, reason: 'snapshot cloud awal belum selesai diterapkan; auto-push ditahan' };
  }
  if (typeof remote.syncVersion === 'number') {
    if (remote.syncVersion === 0 && !remote.hasSnapshot) return { allowed: true, reason: 'spreadsheet masih kosong' };
    if (baseline && baseline.syncVersion === remote.syncVersion) {
      return { allowed: true, reason: 'versi Sheets sama dengan baseline perangkat ini' };
    }
    return {
      allowed: false,
      reason: `versi Google Sheets (${remote.syncVersion}) belum pernah dimuat perangkat ini (baseline ${baseline?.syncVersion ?? 'tidak ada'}); auto-push ditahan, tarik data (pull) terlebih dahulu`,
    };
  }
  // Deployment Code.gs lama: bandingkan updatedAt snapshot.
  if (!remote.hasSnapshot) {
    if (baseline?.stateUpdatedAt) {
      return { allowed: false, reason: 'snapshot Google Sheets yang sebelumnya ada kini hilang; auto-push ditahan, periksa spreadsheet / pull manual' };
    }
    return { allowed: true, reason: 'spreadsheet belum punya snapshot' };
  }
  if (baseline && remote.stateUpdatedAt && baseline.stateUpdatedAt === remote.stateUpdatedAt) {
    return { allowed: true, reason: 'snapshot Sheets sama dengan baseline perangkat ini' };
  }
  return {
    allowed: false,
    reason: 'snapshot Google Sheets berubah sejak terakhir dimuat perangkat ini; auto-push ditahan, tarik data (pull) terlebih dahulu',
  };
}

/**
 * Penghapusan manual-pull berbasis baseline: record yang ada di baseline
 * tetapi absen di Sheets dihapus lokal HANYA bila isinya belum berubah
 * lokal sejak baseline. Berubah lokal + dihapus di Sheets = konflik:
 * record dipertahankan dan dilaporkan sebagai kegagalan parsial, bukan
 * dihapus diam-diam dan bukan diklaim berhasil. Record lokal yang tidak
 * ada di baseline (baru, belum pernah ke Sheets) selalu dipertahankan.
 */
export function applyManualCollectionDeletes<T extends { id: string }>(
  local: T[],
  incomingIds: ReadonlySet<string>,
  baselineHashes: Record<string, string> | undefined,
  hashOf: (record: T) => string = (r) => canonicalHash(r),
): { records: T[]; deletedIds: string[]; conflictIds: string[] } {
  if (!baselineHashes) return { records: local, deletedIds: [], conflictIds: [] };
  const deletedIds: string[] = [];
  const conflictIds: string[] = [];
  const records = local.filter((r) => {
    if (!r || typeof r.id !== 'string' || incomingIds.has(r.id)) return true;
    const baseHash = baselineHashes[r.id];
    if (baseHash === undefined) return true;
    if (hashOf(r) === baseHash) {
      deletedIds.push(r.id);
      return false;
    }
    conflictIds.push(r.id);
    return true;
  });
  return { records, deletedIds, conflictIds };
}

function collectAllSavedDivisionChecklists(divisionId: ChecklistDivisionId): DivisionDailyChecklistState[] {
  const today = getLocalIsoDate();
  const prefix = `mhkn_ga_div_checklist_v1_${divisionId}_`;
  const results: DivisionDailyChecklistState[] = [];
  const seenDates = new Set<string>();

  if (typeof window !== 'undefined') {
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (key && key.startsWith(prefix)) {
        const dateIso = key.slice(prefix.length);
        if (dateIso) {
          seenDates.add(dateIso);
          results.push(loadDivisionChecklistState(divisionId, dateIso, 'Petugas GA'));
        }
      }
    }
  }

  if (!seenDates.has(today)) {
    results.push(loadDivisionChecklistState(divisionId, today, 'Petugas GA'));
  }

  return results.sort((a, b) => b.dateIso.localeCompare(a.dateIso));
}

function buildChecklistSheetRows(divisionId: ChecklistDivisionId): Array<Record<string, string | number>> {
  const tpl = DIVISION_CHECKLIST_TEMPLATES[divisionId];
  const states = collectAllSavedDivisionChecklists(divisionId);
  const rows: Array<Record<string, string | number>> = [];

  for (const st of states) {
    for (const grp of tpl.groups) {
      const custom = st.customItems?.[grp.id] ?? [];
      const items = [...grp.items, ...custom];
      for (const item of items) {
        const aPagi = st.answers?.pagi?.[item.id];
        const aSiang = st.answers?.siang?.[item.id];
        const aMalam = st.answers?.malam?.[item.id];
        const notes = [
          aPagi?.note ? `Pagi: ${aPagi.note}` : '',
          aSiang?.note ? `Siang: ${aSiang.note}` : '',
          aMalam?.note ? `Malam: ${aMalam.note}` : '',
        ]
          .filter(Boolean)
          .join(' | ');
        rows.push({
          Tanggal: st.dateIso,
          Bagian: tpl.divisionName,
          Kelompok: grp.title,
          Item_ID: item.id,
          Item_Pemeriksaan: item.label,
          Area_Unit: st.areaOrUnit || '-',
          Petugas_Pagi: st.officers.pagi || '-',
          Status_Pagi: aPagi?.status || '-',
          Petugas_Siang: st.officers.siang || '-',
          Status_Siang: aSiang?.status || '-',
          Petugas_Malam: st.officers.malam || '-',
          Status_Malam: aMalam?.status || '-',
          Catatan_Temuan: notes || '-',
          Diperbarui: st.updatedAt,
        });
      }
    }
  }

  return rows;
}

export function generateAppsScriptCode(): string {
  return `/**
 * ============================================================================
 * DASHBOARD GA MHKN — Google Apps Script Web App (Sinkronisasi 2 Arah)
 * Mayapada Hospital Kuningan · General Affairs Operations
 * ============================================================================
 * CARA PASANG:
 * 1. Unggah file MASTER_DASHBOARD_GA_MHKN_SHEETS.xlsx ke Google Drive lalu Buka dengan Google Sheets.
 * 2. Klik menu Ekstensi (Extensions) -> Apps Script.
 * 3. Hapus semua kode bawaan lalu tempel seluruh isi file Code.gs ini.
 * 4. Klik Simpan (Ctrl+S), lalu klik Terapkan (Deploy) -> Deployment Baru (New deployment).
 * 5. Pilih jenis: Aplikasi Web (Web app).
 *    - Jalankan sebagai (Execute as): Saya (Me)
 *    - Yang memiliki akses (Who has access): Siapa saja (Anyone)
 * 6. Klik Terapkan, izinkan akses, lalu salin URL /exec ke menu "Database Sheets" pada Dashboard GA MHKN.
 */

var APP_ID = 'DASHBOARD_GA_MHKN';
var APP_VERSION = '2.1';
var SHEET_NAMES = [
  'Checklist_Security',
  'Checklist_Patroli_Keamanan',
  'Checklist_Linen',
  'Checklist_Cleaning',
  'Data_9_Bagian',
  'SLA_Periode',
  'Pelaporan_Bagian',
  'Inspeksi_GA',
  'Setting_PDF_TTD',
  'Panduan_Kode_Sync'
];
var STATE_SHEET_NAME = '_MHKN_Sync_State';
var META_SHEET_NAME = '_MHKN_Sync_Meta';

// Versi CAS spreadsheet: naik setiap push berhasil. Client auto-push wajib
// mengirim expectedSyncVersion = versi yang sudah dimuatnya; bila
// spreadsheet sudah berubah (perangkat lain lebih dulu masuk), push ditolak
// sebagai konflik, bukan menimpa seluruh isi spreadsheet.
function getSyncMeta(ss) {
  var sheet = ss.getSheetByName(META_SHEET_NAME);
  if (!sheet || sheet.getLastRow() < 2) return { syncVersion: 0, stateUpdatedAt: null };
  var values = sheet.getRange(2, 1, 1, 2).getValues()[0];
  return {
    syncVersion: Number(values[0]) || 0,
    stateUpdatedAt: values[1] ? String(values[1]) : null
  };
}

function setSyncMeta(ss, syncVersion, stateUpdatedAt) {
  var sheet = getOrCreateSheet(ss, META_SHEET_NAME);
  sheet.clearContents();
  sheet.getRange(1, 1, 2, 2).setValues([
    ['SyncVersion', 'StateUpdatedAt'],
    [syncVersion, stateUpdatedAt || '']
  ]);
  try { sheet.hideSheet(); } catch (err) { /* abaikan */ }
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function getOrCreateSheet(ss, sheetName) {
  var sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
  }
  return sheet;
}

function normalizeCellValue(val) {
  if (val === null || val === undefined) return '';
  if (Object.prototype.toString.call(val) === '[object Date]' && !isNaN(val.getTime())) {
    return val.toISOString();
  }
  return val;
}

function readSheetObjects(ss, sheetName) {
  var sheet = ss.getSheetByName(sheetName);
  if (!sheet) return [];
  var lastRow = sheet.getLastRow();
  var lastCol = sheet.getLastColumn();
  if (lastRow < 2 || lastCol < 1) return [];
  var values = sheet.getRange(1, 1, lastRow, lastCol).getValues();
  var headers = values[0].map(function (h) { return String(h || '').trim(); });
  var rows = [];
  for (var r = 1; r < values.length; r++) {
    var rowObj = {};
    var hasValue = false;
    for (var c = 0; c < headers.length; c++) {
      var key = headers[c] || ('Col_' + (c + 1));
      var cell = normalizeCellValue(values[r][c]);
      if (cell !== '') hasValue = true;
      rowObj[key] = cell;
    }
    if (hasValue) rows.push(rowObj);
  }
  return rows;
}

function writeSheetObjects(ss, sheetName, rows) {
  var sheet = getOrCreateSheet(ss, sheetName);
  sheet.clearContents();
  if (!rows || !rows.length) {
    return 0;
  }
  var headerMap = {};
  var headers = [];
  for (var i = 0; i < rows.length; i++) {
    var keys = Object.keys(rows[i] || {});
    for (var k = 0; k < keys.length; k++) {
      if (!headerMap[keys[k]]) {
        headerMap[keys[k]] = true;
        headers.push(keys[k]);
      }
    }
  }
  if (!headers.length) return 0;

  var matrix = [headers];
  for (var r = 0; r < rows.length; r++) {
    var line = [];
    for (var c = 0; c < headers.length; c++) {
      var v = rows[r][headers[c]];
      if (v === null || v === undefined) line.push('');
      else if (typeof v === 'object') line.push(JSON.stringify(v));
      else line.push(v);
    }
    matrix.push(line);
  }
  sheet.getRange(1, 1, matrix.length, headers.length).setValues(matrix);
  sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
  return rows.length;
}

function saveStateSnapshot(ss, snapshotObj) {
  if (!snapshotObj) return;
  var sheet = getOrCreateSheet(ss, STATE_SHEET_NAME);
  sheet.clearContents();
  var raw = JSON.stringify(snapshotObj);
  var chunkSize = 45000;
  var rows = [['ChunkIndex', 'Payload', 'UpdatedAt']];
  var nowIso = new Date().toISOString();
  for (var i = 0; i < raw.length; i += chunkSize) {
    rows.push([Math.floor(i / chunkSize), raw.substring(i, i + chunkSize), nowIso]);
  }
  sheet.getRange(1, 1, rows.length, 3).setValues(rows);
  try {
    sheet.hideSheet();
  } catch (err) {
    // ignore hide permission warning
  }
}

function loadStateSnapshot(ss) {
  var sheet = ss.getSheetByName(STATE_SHEET_NAME);
  if (!sheet) return null;
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return null;
  var values = sheet.getRange(2, 1, lastRow - 1, 2).getValues();
  values.sort(function (a, b) { return Number(a[0]) - Number(b[0]); });
  var joined = values.map(function (r) { return String(r[1] || ''); }).join('');
  if (!joined) return null;
  try {
    return JSON.parse(joined);
  } catch (err) {
    return null;
  }
}

function doGet(e) {
  try {
    var params = (e && e.parameter) ? e.parameter : {};
    var action = String(params.action || 'ping').toLowerCase();
    var ss = SpreadsheetApp.getActiveSpreadsheet();

    if (action === 'ping') {
      var pingMeta = getSyncMeta(ss);
      return jsonResponse({
        ok: true,
        app: APP_ID,
        version: APP_VERSION,
        spreadsheetName: ss.getName(),
        sheets: ss.getSheets().map(function (s) { return s.getName(); }),
        syncVersion: pingMeta.syncVersion,
        stateUpdatedAt: pingMeta.stateUpdatedAt,
        hasSnapshot: pingMeta.syncVersion > 0 || !!ss.getSheetByName(STATE_SHEET_NAME),
        serverTime: new Date().toISOString()
      });
    }

    if (action === 'pull') {
      var dataSheets = {};
      var totalRows = 0;
      for (var i = 0; i < SHEET_NAMES.length; i++) {
        var name = SHEET_NAMES[i];
        if (name === 'Panduan_Kode_Sync') continue;
        var list = readSheetObjects(ss, name);
        dataSheets[name] = list;
        totalRows += list.length;
      }
      var stateSnapshot = loadStateSnapshot(ss);
      var pullMeta = getSyncMeta(ss);
      return jsonResponse({
        ok: true,
        app: APP_ID,
        version: APP_VERSION,
        pulledAt: new Date().toISOString(),
        totalRows: totalRows,
        sheets: dataSheets,
        stateSnapshot: stateSnapshot,
        syncVersion: pullMeta.syncVersion,
        stateUpdatedAt: pullMeta.stateUpdatedAt ||
          (stateSnapshot && stateSnapshot.updatedAt ? String(stateSnapshot.updatedAt) : null)
      });
    }

    return jsonResponse({
      ok: false,
      app: APP_ID,
      error: 'Action GET tidak dikenali: ' + action
    });
  } catch (err) {
    return jsonResponse({
      ok: false,
      app: APP_ID,
      error: String(err && err.message ? err.message : err)
    });
  }
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
    var rawBody = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    var payload = JSON.parse(rawBody);
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var metaBefore = getSyncMeta(ss);
    if (payload.expectedSyncVersion !== undefined &&
        payload.expectedSyncVersion !== null &&
        Number(payload.expectedSyncVersion) !== metaBefore.syncVersion) {
      return jsonResponse({
        ok: false,
        app: APP_ID,
        conflict: true,
        syncVersion: metaBefore.syncVersion,
        stateUpdatedAt: metaBefore.stateUpdatedAt,
        error: 'Konflik versi: Google Sheets sudah berubah (versi ' + metaBefore.syncVersion +
          ') sejak terakhir dimuat perangkat ini. Tarik data (pull) terlebih dahulu; push ditolak agar tidak menimpa.'
      });
    }
    var sheetsPayload = payload.sheets || {};
    var syncedRows = 0;

    for (var i = 0; i < SHEET_NAMES.length; i++) {
      var sheetName = SHEET_NAMES[i];
      if (Array.isArray(sheetsPayload[sheetName])) {
        syncedRows += writeSheetObjects(ss, sheetName, sheetsPayload[sheetName]);
      }
    }

    if (payload.stateSnapshot) {
      saveStateSnapshot(ss, payload.stateSnapshot);
    }

    var nextVersion = metaBefore.syncVersion + 1;
    var snapshotUpdatedAt = (payload.stateSnapshot && payload.stateSnapshot.updatedAt)
      ? String(payload.stateSnapshot.updatedAt) : new Date().toISOString();
    setSyncMeta(ss, nextVersion, snapshotUpdatedAt);
    SpreadsheetApp.flush();

    return jsonResponse({
      ok: true,
      app: APP_ID,
      version: APP_VERSION,
      syncedRows: syncedRows,
      syncVersion: nextVersion,
      stateUpdatedAt: snapshotUpdatedAt,
      updatedAt: new Date().toISOString()
    });
  } catch (err) {
    return jsonResponse({
      ok: false,
      app: APP_ID,
      error: String(err && err.message ? err.message : err)
    });
  } finally {
    try {
      lock.releaseLock();
    } catch (e2) {
      // ignore
    }
  }
}
`;
}

export function buildNineSheetsDataset(): {
  sheets: Record<string, Array<Record<string, string | number>>>;
  totalRows: number;
  stateSnapshot: {
    updatedAt: string;
    pdfConfig: PdfSignatureConfig;
    divisionChecklists: Record<ChecklistDivisionId, DivisionDailyChecklistState[]>;
    dbCore: Pick<LocalErpDatabase, 'divisionOps' | 'slas' | 'inspections' | 'facilityTours' | 'assets' | 'licenses' | 'budgets' | 'mortuary' | 'settings'>;
  };
} {
  const db = loadLocalErpDb();
  const pdfCfg = loadPdfSignatureConfig();

  const checklistSecurity = buildChecklistSheetRows('security');
  const checklistLinen = buildChecklistSheetRows('linen');
  const checklistCleaning = buildChecklistSheetRows('cleaning');

  const data9Bagian: Array<Record<string, string | number>> = [
    { No: 1, Kelompok: 'Operasional', Bagian: 'Security', Sub_Modul: 'Patroli, Visitor & Monitoring Pos (Non-CCTV)', Jumlah_Laporan: db.divisionOps.filter((d) => d.division === 'security').length, Jumlah_Checklist: checklistSecurity.length, Status: 'Aktif' },
    { No: 2, Kelompok: 'Operasional', Bagian: 'Cleaning Service', Sub_Modul: 'Area Klinis, Toilet & Limbah Awal', Jumlah_Laporan: db.divisionOps.filter((d) => d.division === 'cleaning').length, Jumlah_Checklist: checklistCleaning.length, Status: 'Aktif' },
    { No: 3, Kelompok: 'Operasional', Bagian: 'Linen & Laundry', Sub_Modul: 'Pemilahan, Pencucian & Distribusi Linen', Jumlah_Laporan: db.divisionOps.filter((d) => d.division === 'linen').length, Jumlah_Checklist: checklistLinen.length, Status: 'Aktif' },
    { No: 4, Kelompok: 'Operasional', Bagian: 'Driver', Sub_Modul: 'Armada, Perawatan & SLA Ambulance', Jumlah_Laporan: db.divisionOps.filter((d) => d.division === 'driver').length, Jumlah_Checklist: db.vehicles.length, Status: 'Aktif' },
    { No: 5, Kelompok: 'Operasional', Bagian: 'Hygiene', Sub_Modul: 'Sanitasi, Sabun/Tisu, Limbah B3 & Pest Control', Jumlah_Laporan: db.divisionOps.filter((d) => d.division === 'hygiene').length, Jumlah_Checklist: db.hygieneItems.length, Status: 'Aktif' },
    { No: 6, Kelompok: 'Administrasi', Bagian: 'Mortuary', Sub_Modul: 'Logbook Kamar Jenazah & Checklist APD', Jumlah_Laporan: db.mortuary.length, Jumlah_Checklist: db.mortuaryApdChecklists.length, Status: 'Aktif' },
    { No: 7, Kelompok: 'Administrasi', Bagian: 'Aset', Sub_Modul: 'Inventaris Aset Non Medis & Mutasi', Jumlah_Laporan: db.assets.length, Jumlah_Checklist: db.assetMaintenance.length, Status: 'Aktif' },
    { No: 8, Kelompok: 'Administrasi', Bagian: 'Ijin', Sub_Modul: 'Perizinan Kendaraan, Outsource & Tenant', Jumlah_Laporan: db.licenses.length, Jumlah_Checklist: db.vehicleTax.length, Status: 'Aktif' },
    { No: 9, Kelompok: 'Administrasi', Bagian: 'Budget', Sub_Modul: 'Alokasi vs Realisasi & RAB Perbaikan', Jumlah_Laporan: db.budgets.length, Jumlah_Checklist: db.budgets.length, Status: 'Aktif' },
  ];

  const slaPeriode: Array<Record<string, string | number>> = db.slas.map((s) => ({
    ID: s.id,
    Kode_SLA: s.slaCode,
    Bagian: s.category,
    Departemen: s.departmentName,
    Tanggal_Mulai: s.requestDate,
    Tanggal_Target: s.targetDate,
    Tanggal_Aktual: s.actualDate || '-',
    PIC: s.responsiblePerson,
    Status: s.status,
    Catatan_Periode: s.notes,
  }));

  const pelaporanBagian: Array<Record<string, string | number>> = db.divisionOps.map((d) => ({
    ID: d.id,
    Kode: d.recordCode,
    Bagian: d.division,
    Sub_Modul: d.subModule,
    Tanggal: d.recordDate,
    Shift: d.shift,
    Area: d.area,
    Judul: d.title,
    PIC: d.pic,
    Capaian_Metrik: d.metricValue,
    Status: d.status,
    Catatan: d.notes,
  }));

  const inspeksiGa: Array<Record<string, string | number>> = db.inspections.map((i) => ({
    ID: i.id,
    Kode_Inspeksi: i.inspectionCode,
    Frekuensi: i.inspectionType,
    Tanggal: i.inspectionDate,
    Inspektor: i.inspector,
    Lokasi: i.location,
    Skor_Persen: i.score,
    Status: i.status,
    Temuan: i.findings,
    Tindak_Lanjut: i.correctiveAction,
    PIC: i.pic,
    Batas_Waktu: i.dueDate,
  }));

  const settingPdfTtd: Array<Record<string, string | number>> = [
    { Parameter: 'hospitalName', Nilai: pdfCfg.hospitalName },
    { Parameter: 'unitName', Nilai: pdfCfg.unitName },
    { Parameter: 'address', Nilai: pdfCfg.address },
    { Parameter: 'reportTitle', Nilai: pdfCfg.reportTitle },
    { Parameter: 'documentNumber', Nilai: pdfCfg.documentNumber },
    { Parameter: 'footerNote', Nilai: pdfCfg.footerNote },
    { Parameter: 'inspectorName', Nilai: pdfCfg.inspectorName },
    { Parameter: 'inspectorTitle', Nilai: pdfCfg.inspectorTitle },
    { Parameter: 'approverName', Nilai: pdfCfg.approverName },
    { Parameter: 'approverTitle', Nilai: pdfCfg.approverTitle },
    { Parameter: 'signCityDate', Nilai: pdfCfg.signCityDate },
    { Parameter: 'paperSize', Nilai: pdfCfg.paperSize },
    { Parameter: 'orientation', Nilai: pdfCfg.orientation },
    { Parameter: 'showQrVerification', Nilai: String(pdfCfg.showQrVerification) },
    { Parameter: 'showComplianceSummary', Nilai: String(pdfCfg.showComplianceSummary) },
    { Parameter: 'showEvidencePhotos', Nilai: String(pdfCfg.showEvidencePhotos) },
  ];

  const codeGsLines = generateAppsScriptCode().split('\n');
  const panduanKodeSync: Array<Record<string, string | number>> = [
    { Langkah: '1', Panduan_Setup: 'Unggah file MASTER_DASHBOARD_GA_MHKN_SHEETS.xlsx ini ke Google Drive Anda.' },
    { Langkah: '2', Panduan_Setup: 'Klik kanan file di Google Drive -> Buka dengan (Open with) -> Google Sheets.' },
    { Langkah: '3', Panduan_Setup: 'Di Google Sheets, buka menu Ekstensi (Extensions) -> Apps Script.' },
    { Langkah: '4', Panduan_Setup: 'Hapus kode default, lalu tempel kode Code.gs di bawah (atau unduh melalui tombol Unduh Code.gs di aplikasi).' },
    { Langkah: '5', Panduan_Setup: 'Klik Terapkan (Deploy) -> Deployment Baru -> Jenis: Web App -> Jalankan sebagai: Saya -> Akses: Siapa saja (Anyone).' },
    { Langkah: '6', Panduan_Setup: 'Salin URL Web App (.../exec) dan tempelkan ke menu Database Sheets di DASHBOARD GA MHKN lalu klik Simpan URL & Tes Validasi.' },
    { Langkah: '---', Panduan_Setup: '=== KODE LENGKAP Code.gs (SIAP SALIN) ===' },
    ...codeGsLines.map((line, idx) => ({
      Langkah: `L${idx + 1}`,
      Panduan_Setup: line,
    })),
  ];

  const sheets: Record<string, Array<Record<string, string | number>>> = {
    Checklist_Security: checklistSecurity,
    Checklist_Linen: checklistLinen,
    Checklist_Cleaning: checklistCleaning,
    Data_9_Bagian: data9Bagian,
    SLA_Periode: slaPeriode,
    Pelaporan_Bagian: pelaporanBagian,
    Inspeksi_GA: inspeksiGa,
    Setting_PDF_TTD: settingPdfTtd,
    Panduan_Kode_Sync: panduanKodeSync,
  };

  const totalRows =
    checklistSecurity.length +
    checklistLinen.length +
    checklistCleaning.length +
    data9Bagian.length +
    slaPeriode.length +
    pelaporanBagian.length +
    inspeksiGa.length +
    settingPdfTtd.length;

  return {
    sheets,
    totalRows,
    stateSnapshot: {
      updatedAt: new Date().toISOString(),
      pdfConfig: pdfCfg,
      divisionChecklists: {
        security: collectAllSavedDivisionChecklists('security'),
        linen: collectAllSavedDivisionChecklists('linen'),
        cleaning: collectAllSavedDivisionChecklists('cleaning'),
      },
      dbCore: {
        divisionOps: db.divisionOps,
        slas: db.slas,
        inspections: db.inspections,
        facilityTours: db.facilityTours,
        assets: db.assets,
        licenses: db.licenses,
        budgets: db.budgets,
        mortuary: db.mortuary,
        settings: db.settings,
      },
    },
  };
}

export function downloadMasterExcelWorkbook(): { fileName: string; sheetCount: number; totalRows: number } {
  const { sheets, totalRows } = buildNineSheetsDataset();
  const wb = XLSX.utils.book_new();

  const orderedNames = [
    'Checklist_Security',
    'Checklist_Linen',
    'Checklist_Cleaning',
    'Data_9_Bagian',
    'SLA_Periode',
    'Pelaporan_Bagian',
    'Inspeksi_GA',
    'Setting_PDF_TTD',
    'Panduan_Kode_Sync',
  ];

  for (const name of orderedNames) {
    const rows = sheets[name] ?? [];
    const ws = XLSX.utils.json_to_sheet(rows.length > 0 ? rows : [{ Info: 'Belum ada data' }]);
    ws['!cols'] = Object.keys(rows[0] ?? { Info: '' }).map((k) => ({
      wch: Math.min(54, Math.max(14, k.length + 6)),
    }));
    XLSX.utils.book_append_sheet(wb, ws, name);
  }

  const fileName = `MASTER_DASHBOARD_GA_MHKN_SHEETS_${getLocalIsoDate()}.xlsx`;
  XLSX.writeFile(wb, fileName);
  return { fileName, sheetCount: orderedNames.length, totalRows };
}

function triggerFileDownload(content: string, fileName: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function downloadCodeGsFile(): string {
  const code = generateAppsScriptCode();
  const fileName = 'Code.gs';
  triggerFileDownload(code, fileName, 'text/javascript;charset=utf-8');
  return fileName;
}

export function downloadStandaloneHtmlBackup(): string {
  const { sheets, totalRows } = buildNineSheetsDataset();
  const cfg = loadPdfSignatureConfig();
  const today = getLocalIsoDate();
  const escapeHtml = (v: unknown) =>
    String(v ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

  const sectionsHtml = Object.entries(sheets)
    .filter(([name]) => name !== 'Panduan_Kode_Sync')
    .map(([name, rows]) => {
      const cols = rows.length > 0 ? Object.keys(rows[0]) : ['Info'];
      const thead = `<tr>${cols.map((c) => `<th>${escapeHtml(c)}</th>`).join('')}</tr>`;
      const tbody =
        rows.length > 0
          ? rows
              .map((r) => `<tr>${cols.map((c) => `<td>${escapeHtml(r[c])}</td>`).join('')}</tr>`)
              .join('')
          : `<tr><td>Belum ada data</td></tr>`;
      return `<section class="card"><h2>${escapeHtml(name)} (${rows.length} baris)</h2><div class="table-wrap"><table><thead>${thead}</thead><tbody>${tbody}</tbody></table></div></section>`;
    })
    .join('\n');

  const html = `<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Snapshot Data — ${escapeHtml(cfg.hospitalName)} (${today})</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: linear-gradient(135deg, #e0f2fe, #f8fafc, #ecfdf5); color: #0f172a; margin: 0; padding: 24px; }
  .hero { background: linear-gradient(135deg, #0b2c5f, #0077b6, #00a859); color: #fff; padding: 24px 28px; border-radius: 28px; margin-bottom: 20px; }
  .hero h1 { margin: 0 0 6px; font-size: 20px; }
  .hero p { margin: 0; opacity: 0.9; font-size: 13px; }
  .card { background: rgba(255,255,255,0.82); border: 1.5px solid #fff; border-radius: 24px; padding: 18px 20px; margin-bottom: 16px; box-shadow: 0 10px 28px rgba(11,44,95,0.08); }
  .card h2 { margin: 0 0 12px; font-size: 15px; color: #0b2c5f; }
  .table-wrap { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th { background: #0b2c5f; color: #fff; text-align: left; padding: 8px 10px; }
  td { border-bottom: 1px solid #e2e8f0; padding: 7px 10px; }
  tr:nth-child(even) td { background: #f8fafc; }
</style>
</head>
<body>
  <div class="hero">
    <h1>DASHBOARD GA MHKN — Arsip Snapshot Operasional</h1>
    <p>${escapeHtml(cfg.hospitalName)} · ${escapeHtml(cfg.address)} · Tanggal Backup: ${today} · Total Data: ${totalRows} baris</p>
  </div>
  ${sectionsHtml}
</body>
</html>`;

  const fileName = `SNAPSHOT_DASHBOARD_GA_MHKN_${today}.html`;
  triggerFileDownload(html, fileName, 'text/html;charset=utf-8');
  return fileName;
}

export async function copyCodeGsToClipboard(): Promise<boolean> {
  const code = generateAppsScriptCode();
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(code);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = code;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    return true;
  } catch {
    return false;
  }
}

export async function testAndValidateScriptUrl(rawUrl: string): Promise<SyncActionResult> {
  const cleanUrl = (rawUrl || '').trim();
  const started = performance.now();
  const now = new Date();
  const tsLabel = formatIndonesianLogTimestamp(now);

  if (!isValidAppsScriptUrl(cleanUrl)) {
    const durationMs = Math.max(1, Math.round(performance.now() - started));
    const entry: GoogleSheetsSyncLogEntry = {
      id: `log-${Date.now()}`,
      status: 'ERR',
      actionTitle: 'Tes & Validasi URL',
      summary: 'Format URL harus https://script.google.com/macros/s/.../exec',
      endpointHint: truncateEndpointHint(cleanUrl),
      durationMs,
      timestampLabel: tsLabel,
      createdAt: now.toISOString(),
    };
    appendGoogleSheetsLog(entry);
    return {
      ok: false,
      message: 'URL tidak valid. Pastikan memakai URL Web App Apps Script yang berakhiran /exec.',
      durationMs,
      syncedRows: 0,
      timestampLabel: tsLabel,
      logEntry: entry,
    };
  }

  try {
    const pingUrl = `${cleanUrl}?action=ping&t=${Date.now()}`;
    const res = await fetch(pingUrl, {
      method: 'GET',
      redirect: 'follow',
      cache: 'no-store',
    });
    const text = await res.text();
    const durationMs = Math.max(1, Math.round(performance.now() - started));

    let parsed: { ok?: boolean; app?: string; spreadsheetName?: string; error?: string } | null = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }

    if (!res.ok || !parsed || parsed.ok !== true || parsed.app !== 'DASHBOARD_GA_MHKN') {
      const errDetail = parsed?.error || 'Respons JSON tidak sesuai (pastikan akses Web App disetel ke Anyone / Siapa saja).';
      const entry: GoogleSheetsSyncLogEntry = {
        id: `log-${Date.now()}`,
        status: 'ERR',
        actionTitle: 'Tes & Validasi URL',
        summary: errDetail,
        endpointHint: truncateEndpointHint(cleanUrl),
        durationMs,
        timestampLabel: tsLabel,
        createdAt: now.toISOString(),
      };
      appendGoogleSheetsLog(entry);
      return {
        ok: false,
        message: `Validasi gagal: ${errDetail}`,
        durationMs,
        syncedRows: 0,
        timestampLabel: tsLabel,
        logEntry: entry,
      };
    }

    const msg = `Koneksi valid (${durationMs}ms) · Terhubung ke "${parsed.spreadsheetName || 'Google Sheets GA MHKN'}".`;
    const entry: GoogleSheetsSyncLogEntry = {
      id: `log-${Date.now()}`,
      status: 'OK',
      actionTitle: 'Tes & Validasi URL',
      summary: `App DASHBOARD_GA_MHKN terverifikasi (${parsed.spreadsheetName || 'Sheets Aktif'})`,
      endpointHint: truncateEndpointHint(cleanUrl),
      durationMs,
      timestampLabel: tsLabel,
      createdAt: now.toISOString(),
    };
    appendGoogleSheetsLog(entry);
    const cfg = loadGoogleSheetsConfig();
    saveGoogleSheetsConfig({
      ...cfg,
      scriptUrl: cleanUrl,
      lastSyncAt: now.toISOString(),
      lastSyncTimeLabel: formatIndonesianTimeDots(now),
      lastMessage: msg,
      lastOk: true,
    });
    return { ok: true, message: msg, durationMs, syncedRows: 0, timestampLabel: tsLabel, logEntry: entry };
  } catch (err) {
    const durationMs = Math.max(1, Math.round(performance.now() - started));
    const errText = err instanceof Error ? err.message : 'Koneksi gagal / diblokir jaringan.';
    const entry: GoogleSheetsSyncLogEntry = {
      id: `log-${Date.now()}`,
      status: 'ERR',
      actionTitle: 'Tes & Validasi URL',
      summary: `Gagal menghubungi endpoint: ${errText}`,
      endpointHint: truncateEndpointHint(cleanUrl),
      durationMs,
      timestampLabel: tsLabel,
      createdAt: now.toISOString(),
    };
    appendGoogleSheetsLog(entry);
    return {
      ok: false,
      message: `Gagal menghubungi Google Apps Script: ${errText}`,
      durationMs,
      syncedRows: 0,
      timestampLabel: tsLabel,
      logEntry: entry,
    };
  }
}

// ---------------------------------------------------------------------------
// Gerbang basis cloud + serialisasi operasi Sheets.
// Edit/pull/push sebelum snapshot cloud selesai diterapkan berangkat dari
// basis kosong/basi: hasilnya tidak boleh menimpa data yang lebih dulu
// masuk cloud/Sheets. Auto-sync ditahan (held, terlihat gagal/tertahan di
// log+config, dicoba lagi terkoalesi setelah snapshot terbukti lengkap);
// operasi manual menunggu snapshot, dan gagal jujur bila tidak kunjung
// selesai, bukan menerapkan dari basis kosong.
// ---------------------------------------------------------------------------
let sheetsOpChain: Promise<unknown> = Promise.resolve();
function withSheetsLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = sheetsOpChain.then(fn, fn);
  sheetsOpChain = run.then(() => undefined, () => undefined);
  return run;
}

let heldRetryTimer: ReturnType<typeof setTimeout> | null = null;
let heldRetryRequest: { url: string; title: string; kind: 'push' | 'pull' } | null = null;
let heldLoggedKey = '';
// Auto-push yang tertahan karena versi Sheets: dilanjutkan sekali setelah
// pull berhasil memajukan baseline, tanpa menunggu mutasi berikutnya.
let pendingAutoPushAfterPull: { url: string; title: string } | null = null;

function cloudSettledForAuto(): { settled: boolean; reason: string } {
  const status = getSyncStatus();
  const gate = decideAutoPushGate({
    cloud: status,
    baseline: { syncVersion: 0, stateUpdatedAt: null },
    remote: { syncVersion: 0, hasSnapshot: false },
  });
  return { settled: gate.allowed, reason: gate.reason };
}

function scheduleHeldAutoRetry(url: string, title: string, kind: 'push' | 'pull'): void {
  heldRetryRequest = { url, title, kind };
  if (heldRetryTimer) return;
  const tick = () => {
    heldRetryTimer = null;
    const req = heldRetryRequest;
    if (!req) return;
    const cfg = loadGoogleSheetsConfig();
    if (!cfg.autoSync || cfg.scriptUrl !== req.url) {
      heldRetryRequest = null;
      return;
    }
    if (!cloudSettledForAuto().settled) {
      heldRetryTimer = setTimeout(tick, 5000);
      return;
    }
    heldRetryRequest = null;
    if (req.kind === 'push') {
      void pushAllDataToGoogleSheets(req.url, req.title, { autoPush: true }).catch(() => {});
    } else {
      void pullAllDataFromGoogleSheets(req.url, {
        actionTitle: req.title,
        autoPull: true,
      }).catch(() => {});
    }
  };
  heldRetryTimer = setTimeout(tick, 5000);
}

async function waitCloudSnapshotApplied(timeoutMs = 20000): Promise<boolean> {
  const status = getSyncStatus();
  if (status.dataCompleteness === 'local-only' || status.initialSyncComplete) return true;
  return Promise.race([
    waitForInitialSync(),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), timeoutMs)),
  ]);
}

function makeSyncResult(args: {
  ok: boolean;
  message: string;
  actionTitle: string;
  url: string;
  started: number;
  now: Date;
  syncedRows?: number;
  partial?: boolean;
  held?: boolean;
  issues?: string[];
  logStatus?: 'OK' | 'ERR';
  updateConfig?: boolean;
  syncConfigToCloud?: boolean;
}): SyncActionResult {
  const durationMs = Math.max(1, Math.round(performance.now() - args.started));
  const tsLabel = formatIndonesianLogTimestamp(args.now);
  const entry: GoogleSheetsSyncLogEntry = {
    id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    status: args.logStatus ?? (args.ok ? 'OK' : 'ERR'),
    actionTitle: args.actionTitle,
    summary: args.message,
    endpointHint: truncateEndpointHint(args.url),
    durationMs,
    timestampLabel: tsLabel,
    createdAt: args.now.toISOString(),
  };
  appendGoogleSheetsLog(entry);
  if (args.updateConfig !== false && isValidAppsScriptUrl(args.url)) {
    const cfg = loadGoogleSheetsConfig();
    saveGoogleSheetsConfig(
      {
        ...cfg,
        scriptUrl: args.url,
        lastSyncAt: args.now.toISOString(),
        lastSyncTimeLabel: formatIndonesianTimeDots(args.now),
        lastMessage: args.message,
        lastOk: args.ok,
      },
      { syncToCloud: args.syncConfigToCloud ?? args.ok },
    );
  }
  return {
    ok: args.ok,
    message: args.message,
    durationMs,
    syncedRows: args.syncedRows ?? 0,
    timestampLabel: tsLabel,
    logEntry: entry,
    partial: args.partial,
    held: args.held,
    issues: args.issues,
  };
}

function heldResult(args: {
  url: string;
  title: string;
  started: number;
  now: Date;
  reason: string;
  retryWhenCloudSettles: boolean;
  kind: 'push' | 'pull';
}): SyncActionResult {
  const message = `Sinkronisasi ditahan: ${args.reason}. Data lokal tidak ditimpa dan Google Sheets tidak diubah.`;
  if (args.retryWhenCloudSettles) scheduleHeldAutoRetry(args.url, args.title, args.kind);
  else if (args.kind === 'push') pendingAutoPushAfterPull = { url: args.url, title: args.title };
  // Log sekali per episode penahanan agar mutasi beruntun tidak membanjiri
  // riwayat; status tertahan tetap terlihat di config/log terakhir.
  const key = `${args.kind}:${args.url}:${args.reason}`;
  if (heldLoggedKey === key) {
    const durationMs = Math.max(1, Math.round(performance.now() - args.started));
    return {
      ok: false,
      message,
      durationMs,
      syncedRows: 0,
      timestampLabel: formatIndonesianLogTimestamp(args.now),
      logEntry: loadGoogleSheetsLogs()[0] ?? {
        id: `log-${Date.now()}`,
        status: 'ERR',
        actionTitle: args.title,
        summary: message,
        endpointHint: truncateEndpointHint(args.url),
        durationMs,
        timestampLabel: formatIndonesianLogTimestamp(args.now),
        createdAt: args.now.toISOString(),
      },
      held: true,
      issues: [args.reason],
    };
  }
  heldLoggedKey = key;
  return makeSyncResult({
    ok: false,
    message,
    actionTitle: args.title,
    url: args.url,
    started: args.started,
    now: args.now,
    held: true,
    issues: [args.reason],
    syncConfigToCloud: false,
  });
}

async function fetchRemoteSheetsVersion(url: string): Promise<{
  syncVersion?: number | null;
  stateUpdatedAt: string | null;
  hasSnapshot: boolean;
}> {
  const pingRes = await fetch(`${url}?action=ping&t=${Date.now()}`, {
    method: 'GET',
    redirect: 'follow',
    cache: 'no-store',
  });
  const pingText = await pingRes.text();
  let ping: {
    ok?: boolean;
    syncVersion?: number;
    stateUpdatedAt?: string | null;
    hasSnapshot?: boolean;
    error?: string;
  } | null = null;
  try { ping = JSON.parse(pingText); } catch { ping = null; }
  if (!pingRes.ok || !ping || ping.ok !== true) {
    throw new Error(ping?.error || `Gagal memeriksa versi Google Sheets (HTTP ${pingRes.status}).`);
  }
  if (typeof ping.syncVersion === 'number') {
    return {
      syncVersion: ping.syncVersion,
      stateUpdatedAt: ping.stateUpdatedAt ?? null,
      hasSnapshot: Boolean(ping.hasSnapshot) || ping.syncVersion > 0,
    };
  }
  // Deployment Code.gs lama belum melaporkan versi: baca snapshot untuk
  // membandingkan updatedAt dengan baseline sebelum menimpa apa pun.
  const pullRes = await fetch(`${url}?action=pull&t=${Date.now()}`, {
    method: 'GET',
    redirect: 'follow',
    cache: 'no-store',
  });
  const pullText = await pullRes.text();
  let pull: {
    ok?: boolean;
    syncVersion?: number;
    stateUpdatedAt?: string | null;
    stateSnapshot?: { updatedAt?: string } | null;
    error?: string;
  } | null = null;
  try { pull = JSON.parse(pullText); } catch { pull = null; }
  if (!pullRes.ok || !pull || pull.ok !== true) {
    throw new Error(pull?.error || `Gagal memeriksa snapshot Google Sheets (HTTP ${pullRes.status}).`);
  }
  return {
    syncVersion: typeof pull.syncVersion === 'number' ? pull.syncVersion : undefined,
    stateUpdatedAt: pull.stateUpdatedAt ?? pull.stateSnapshot?.updatedAt ?? null,
    hasSnapshot: Boolean(pull.stateSnapshot),
  };
}

function baselineFromDataset(
  url: string,
  dataset: ReturnType<typeof buildNineSheetsDataset>,
  syncVersion: number | null,
): SheetsSyncBaseline {
  const recordHashes: Record<string, Record<string, string>> = {};
  for (const [col, records] of Object.entries(dataset.stateSnapshot.dbCore)) {
    if (!Array.isArray(records)) continue;
    recordHashes[col] = {};
    for (const r of records as Array<{ id?: unknown }>) {
      if (r && typeof r.id === 'string' && r.id) recordHashes[col][r.id] = canonicalHash(r);
    }
  }
  const checklistHashes: Record<string, string> = {};
  for (const [divId, list] of Object.entries(dataset.stateSnapshot.divisionChecklists)) {
    for (const st of list) checklistHashes[`${divId}:${st.dateIso}`] = checklistContentHash(st);
  }
  return {
    scriptUrl: url,
    syncVersion,
    stateUpdatedAt: dataset.stateSnapshot.updatedAt,
    recordHashes,
    checklistHashes,
    savedAt: new Date().toISOString(),
  };
}

function baselineFromLocalAfterPull(
  url: string,
  outcome: HydrateOutcome,
  syncVersion: number | null,
  stateUpdatedAt: string | null,
): SheetsSyncBaseline {
  const db = loadLocalErpDb();
  const recordHashes: Record<string, Record<string, string>> = {};
  for (const [col, ids] of Object.entries(outcome.recordIds)) {
    const records = (db as unknown as Record<string, Array<{ id: string }>>)[col] ?? [];
    const byId = new Map(records.map((r) => [r.id, r]));
    recordHashes[col] = {};
    for (const id of ids) {
      const record = byId.get(id);
      if (record) recordHashes[col][id] = canonicalHash(record);
    }
  }
  const checklistHashes: Record<string, string> = {};
  for (const key of outcome.checklistKeys) {
    const [divId, dateIso] = key.split(':') as [ChecklistDivisionId, string];
    if (divId && dateIso) {
      checklistHashes[key] = checklistContentHash(loadDivisionChecklistState(divId, dateIso, ''));
    }
  }
  return {
    scriptUrl: url,
    syncVersion,
    stateUpdatedAt,
    recordHashes,
    checklistHashes,
    savedAt: new Date().toISOString(),
  };
}

export async function pushAllDataToGoogleSheets(
  rawUrl: string,
  actionTitle = 'Push ke Sheets',
  options?: { autoPush?: boolean },
): Promise<SyncActionResult> {
  const cleanUrl = (rawUrl || '').trim();
  const autoPush = options?.autoPush ?? actionTitle.startsWith('Auto-Sync');
  const started = performance.now();
  const now = new Date();

  if (!isValidAppsScriptUrl(cleanUrl)) {
    return makeSyncResult({
      ok: false,
      message: 'Simpan URL Web App Google Apps Script (/exec) yang valid terlebih dahulu.',
      actionTitle,
      url: cleanUrl,
      started,
      now,
      updateConfig: false,
    });
  }

  return withSheetsLock(async () => {
    try {
      const status = getSyncStatus();
      if (autoPush) {
        const cloudGate = decideAutoPushGate({
          cloud: status,
          baseline: { syncVersion: 0, stateUpdatedAt: null },
          remote: { syncVersion: 0, hasSnapshot: false },
        });
        if (!cloudGate.allowed) {
          return heldResult({
            url: cleanUrl, title: actionTitle, started, now,
            reason: cloudGate.reason, retryWhenCloudSettles: true, kind: 'push',
          });
        }
      } else if (!(await waitCloudSnapshotApplied())) {
        return makeSyncResult({
          ok: false,
          message: 'Push dibatalkan: snapshot cloud awal belum selesai diterapkan, data lokal belum terbukti versi terbaru. Tunggu sinkronisasi cloud selesai lalu coba lagi; Google Sheets tidak diubah.',
          actionTitle, url: cleanUrl, started, now, held: true, syncConfigToCloud: false,
        });
      }

      const baseline = loadSheetsBaseline(cleanUrl);
      let expectedSyncVersion: number | undefined;
      if (autoPush) {
        // Bukti versi Sheets terbaru sudah dimuat perangkat ini, diperiksa
        // tepat sebelum menimpa seluruh spreadsheet.
        const remote = await fetchRemoteSheetsVersion(cleanUrl);
        const gate = decideAutoPushGate({ cloud: getSyncStatus(), baseline, remote });
        if (!gate.allowed) {
          return heldResult({
            url: cleanUrl, title: actionTitle, started, now,
            reason: gate.reason, retryWhenCloudSettles: false, kind: 'push',
          });
        }
        expectedSyncVersion = typeof remote.syncVersion === 'number'
          ? remote.syncVersion
          : baseline?.syncVersion ?? undefined;
      } else {
        // Push manual = keputusan eksplisit pengguna, tetapi tetap CAS
        // terhadap versi yang terlihat saat ini agar push perangkat lain
        // yang masuk di tengah jalan tidak tertimpa diam-diam.
        try {
          const remote = await fetchRemoteSheetsVersion(cleanUrl);
          expectedSyncVersion = typeof remote.syncVersion === 'number' ? remote.syncVersion : undefined;
        } catch {
          expectedSyncVersion = baseline?.syncVersion ?? undefined;
        }
      }

      const dataset = buildNineSheetsDataset();
      const res = await fetch(cleanUrl, {
        method: 'POST',
        redirect: 'follow',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          app: 'DASHBOARD_GA_MHKN',
          action: 'push',
          pushedAt: now.toISOString(),
          expectedSyncVersion,
          sheets: dataset.sheets,
          stateSnapshot: dataset.stateSnapshot,
        }),
      });
      const text = await res.text();
      let parsed: {
        ok?: boolean;
        syncedRows?: number;
        syncVersion?: number;
        stateUpdatedAt?: string;
        conflict?: boolean;
        error?: string;
      } | null = null;
      try { parsed = JSON.parse(text); } catch { parsed = null; }

      if (!res.ok || !parsed || parsed.ok !== true) {
        const errDetail = parsed?.error || `HTTP ${res.status} saat mengirim data ke Google Sheets.`;
        if (parsed?.conflict) {
          return heldResult({
            url: cleanUrl, title: actionTitle, started, now,
            reason: errDetail, retryWhenCloudSettles: false, kind: 'push',
          });
        }
        return makeSyncResult({
          ok: false, message: errDetail, actionTitle, url: cleanUrl, started, now,
          syncConfigToCloud: false,
        });
      }

      heldLoggedKey = '';
      if (pendingAutoPushAfterPull?.url === cleanUrl) pendingAutoPushAfterPull = null;
      const syncVersion = typeof parsed.syncVersion === 'number' ? parsed.syncVersion : null;
      saveSheetsBaseline(baselineFromDataset(cleanUrl, dataset, syncVersion));
      const syncedRows = parsed.syncedRows ?? dataset.totalRows;
      const completenessWarning = !autoPush && status.dataCompleteness !== 'complete' &&
        status.dataCompleteness !== 'local-only'
        ? ` Peringatan: snapshot cloud berstatus ${status.dataCompleteness}` +
          (status.incompleteSources.length ? ` (${status.incompleteSources.join(', ')})` : '') +
          ', push manual tetap dijalankan atas permintaan pengguna.'
        : '';
      const msg = `Berhasil mengirim ${syncedRows} baris data (9 sheet GA MHKN) ke Google Sheets.${completenessWarning}`;
      return makeSyncResult({
        ok: true, message: msg, actionTitle, url: cleanUrl, started, now, syncedRows,
      });
    } catch (err) {
      const errText = err instanceof Error ? err.message : 'Gagal mengirim data ke Google Sheets.';
      if (autoPush) {
        return heldResult({
          url: cleanUrl, title: actionTitle, started, now,
          reason: `versi Google Sheets tidak bisa diverifikasi (${errText})`,
          retryWhenCloudSettles: false, kind: 'push',
        });
      }
      return makeSyncResult({
        ok: false, message: errText, actionTitle, url: cleanUrl, started, now,
        syncConfigToCloud: false,
      });
    }
  });
}


// Pull (terutama auto-pull awal sesi) tidak boleh mengosongkan data lokal:
// array kosong/bukan array dari Sheets tidak pernah menimpa data yang ada,
// dan record lokal yang belum ada di Sheets dipertahankan (merge union per
// id). Record id sama: versi dengan updatedAt/createdAt lebih baru menang;
// bila timestamp tidak bisa dibandingkan, preferIncoming menentukan pemenang
// (auto-pull: lokal menang agar snapshot Sheets basi tidak menimpa data
// Firestore yang lebih segar; pull manual: Sheets menang agar edit sel
// manual tetap diterapkan).
export function mergePulledRecords<T extends { id: string }>(
  local: T[],
  incoming: unknown,
  preferIncomingOnTie = true,
  options?: {
    /**
     * Field yang benar-benar terwakili di baris sheet: nilai kosongnya
     * berarti pengosongan manual dan harus diterapkan pada pull manual.
     * Field kosong di luar daftar dipertahankan dari lokal (field
     * lokal-saja: lampiran, checklist, dsb).
     */
    authoritativeFields?: readonly string[];
  },
): T[] {
  if (!Array.isArray(incoming)) return local;
  // Array kosong pada auto-pull tidak pernah mengosongkan lokal. Pada pull
  // manual, penghapusan ditangani applyManualCollectionDeletes berbasis
  // baseline (bukan di sini), jadi union di sini tetap aman.
  if (incoming.length === 0) return local;
  const byId = new Map<string, T>();
  const withoutId: T[] = [];
  const seenJson = new Set<string>();
  const addWithoutId = (r: T) => {
    const json = JSON.stringify(r);
    if (!seenJson.has(json)) {
      seenJson.add(json);
      withoutId.push(r);
    }
  };
  for (const r of local) {
    if (r && typeof r.id === 'string' && r.id) byId.set(r.id, r);
    else if (r) addWithoutId(r);
  }
  for (const raw of incoming) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as T;
    if (typeof r.id !== 'string' || !r.id) {
      addWithoutId(r);
      continue;
    }
    const prev = byId.get(r.id);
    if (!prev) {
      byId.set(r.id, r);
      continue;
    }
    if (!preferIncomingOnTie) {
      // Auto-pull: lokal selalu menang untuk id yang sudah ada, termasuk
      // bila snapshot Sheets tampak lebih baru tetapi lebih miskin field.
      // Pull tidak pernah menimpa data lokal yang lebih baru.
      continue;
    }
    // Pull manual: Sheets menang (termasuk edit/pengosongan sel dan versi
    // snapshot yang lebih lama dari lokal, karena pengguna memintanya),
    // field lokal-saja yang tidak terwakili dipertahankan.
    const authoritative = options?.authoritativeFields
      ? new Set(options.authoritativeFields)
      : null;
    const merged = { ...(prev as Record<string, unknown>) } as Record<string, unknown>;
    for (const [k, v] of Object.entries(r as Record<string, unknown>)) {
      const isEmpty = v === null || v === undefined || v === '' ||
        (Array.isArray(v) && v.length === 0);
      // Nilai kosong hanya berarti pengosongan manual pada field yang
      // terwakili di sel sheet (authoritative). Di snapshot, kosong juga
      // bisa berarti field lokal-saja yang ter-strip (foto/TTD), jadi
      // dipertahankan dari lokal.
      if (isEmpty && !(authoritative && authoritative.has(k))) continue;
      merged[k] = v;
    }
    byId.set(r.id, merged as T);
  }
  return [...byId.values(), ...withoutId];
}

const CHECKLIST_SHIFT_KEYS: ChecklistShiftKey[] = ['pagi', 'siang', 'malam'];

function checklistHasContent(st: Partial<DivisionDailyChecklistState> | null | undefined): boolean {
  if (!st) return false;
  if (CHECKLIST_SHIFT_KEYS.some((s) => Object.keys(st.answers?.[s] ?? {}).length > 0)) return true;
  if (CHECKLIST_SHIFT_KEYS.some((s) => (st.officers?.[s] ?? '').trim())) return true;
  if (Object.values(st.customItems ?? {}).some((list) => Array.isArray(list) && list.length > 0)) {
    return true;
  }
  return false;
}

// Checklist hasil pull digabung per shift/item, bukan ditimpa utuh: jawaban
// dan petugas lokal yang tidak ada di snapshot dipertahankan, snapshot
// kosong tidak menghapus isian lokal.
export function mergePulledChecklistState(
  local: DivisionDailyChecklistState,
  incoming: DivisionDailyChecklistState,
  preferIncomingOnTie = true,
): DivisionDailyChecklistState {
  if (preferIncomingOnTie) {
    // Pull manual: state Sheets menang utuh, termasuk pengosongan jawaban/
    // petugas/custom item. Field lokal-saja pada checklist tidak ada:
    // semua isian terwakili di snapshot/baris sheet.
    return incoming;
  }
  if (!checklistHasContent(incoming)) return local;
  if (!checklistHasContent(local)) return incoming;
  const localTs = Date.parse(local.updatedAt || '') || 0;
  const incomingTs = Date.parse(incoming.updatedAt || '') || 0;
  const incomingWins = preferIncomingOnTie &&
    !(incomingTs !== localTs && incomingTs > 0 && localTs > 0 && incomingTs < localTs);
  const pick = <V,>(localValue: V, incomingValue: V): V =>
    incomingWins ? incomingValue : localValue;
  const officers = { ...local.officers };
  const answers = {
    pagi: { ...local.answers?.pagi },
    siang: { ...local.answers?.siang },
    malam: { ...local.answers?.malam },
  } as DivisionDailyChecklistState['answers'];
  for (const shift of CHECKLIST_SHIFT_KEYS) {
    const incomingOfficer = (incoming.officers?.[shift] ?? '').trim();
    if (incomingOfficer) {
      officers[shift] = officers[shift]?.trim()
        ? pick(officers[shift], incomingOfficer)
        : incomingOfficer;
    }
    for (const [itemId, answer] of Object.entries(incoming.answers?.[shift] ?? {})) {
      if (!answer) continue;
      answers[shift][itemId] = answers[shift][itemId]
        ? pick(answers[shift][itemId], answer)
        : answer;
    }
  }
  const customItems: DivisionDailyChecklistState['customItems'] = { ...local.customItems };
  for (const [groupId, list] of Object.entries(incoming.customItems ?? {})) {
    if (!Array.isArray(list) || list.length === 0) continue;
    const merged = [...(customItems[groupId] ?? [])];
    const known = new Set(merged.map((item) => item.id));
    for (const item of list) {
      if (item && !known.has(item.id)) merged.push(item);
    }
    customItems[groupId] = merged;
  }
  return {
    ...local,
    areaOrUnit: incoming.areaOrUnit?.trim()
      ? pick(local.areaOrUnit, incoming.areaOrUnit)
      : local.areaOrUnit,
    officers,
    answers,
    customItems,
  };
}

const DB_CORE_COLLECTIONS = [
  'divisionOps',
  'slas',
  'inspections',
  'facilityTours',
  'assets',
  'licenses',
  'budgets',
  'mortuary',
] as const;
type DbCoreCollection = (typeof DB_CORE_COLLECTIONS)[number];

interface HydrateOutcome {
  rows: number;
  /** Edit/hapus yang tidak (bisa) diterapkan; pull tidak boleh klaim sukses penuh. */
  issues: string[];
  recordIds: Record<string, string[]>;
  checklistKeys: string[];
}

function checklistContentHash(st: DivisionDailyChecklistState): string {
  const { updatedAt: _ignored, ...rest } = st;
  return canonicalHash(rest);
}

function hydrateLocalDataFromPulledPayload(
  parsed: {
    sheets?: Record<string, Array<Record<string, unknown>>>;
    stateSnapshot?: {
      pdfConfig?: PdfSignatureConfig;
      divisionChecklists?: Partial<Record<ChecklistDivisionId, DivisionDailyChecklistState[]>>;
      dbCore?: Partial<LocalErpDatabase>;
    } | null;
  },
  // Auto-pull: data lokal menang (snapshot Sheets bisa basi), tanpa hapus.
  // Pull manual: Sheets menang, hapus/edit diterapkan berbasis baseline,
  // yang tidak bisa diterapkan dilaporkan sebagai isu parsial.
  preferIncomingOnTie = true,
  baseline: SheetsSyncBaseline | null = null,
): HydrateOutcome {
  const manual = preferIncomingOnTie;
  const issues: string[] = [];
  let hydratedRows = 0;
  const recordIds: Record<string, string[]> = {};
  const checklistKeys = new Set<string>();
  const snap = parsed.stateSnapshot;
  const sheets = parsed.sheets ?? {};

  // Hash lokal sebelum pull: pembanding konflik hapus (berubah lokal sejak
  // baseline) harus memakai keadaan sebelum snapshot/cell diterapkan.
  const preDb = loadLocalErpDb();
  const preHashes = new Map<string, string>();
  for (const col of DB_CORE_COLLECTIONS) {
    for (const r of preDb[col] as Array<{ id: string }>) {
      if (r && typeof r.id === 'string') preHashes.set(`${col}:${r.id}`, canonicalHash(r));
    }
  }
  const preChecklistHashes = new Map<string, string>();
  for (const key of Object.keys(baseline?.checklistHashes ?? {})) {
    const [divId, dateIso] = key.split(':') as [ChecklistDivisionId, string];
    if (divId && dateIso) {
      preChecklistHashes.set(key, checklistContentHash(loadDivisionChecklistState(divId, dateIso, '')));
    }
  }

  const applyDeletes = <T extends { id: string }>(
    collection: DbCoreCollection,
    records: T[],
    incomingIds: ReadonlySet<string>,
  ): T[] => {
    if (!manual) return records;
    const result = applyManualCollectionDeletes(
      records,
      incomingIds,
      baseline?.recordHashes[collection],
      (r) => preHashes.get(`${collection}:${r.id}`) ?? canonicalHash(r),
    );
    hydratedRows += result.deletedIds.length;
    if (result.conflictIds.length > 0) {
      issues.push(
        `${collection}: ${result.conflictIds.length} record dihapus di Google Sheets tetapi berubah lokal sejak sinkron terakhir, dipertahankan lokal (${result.conflictIds.slice(0, 5).join(', ')})`,
      );
    }
    return result.records;
  };

  // 1. Hydrate rich stateSnapshot if available
  if (snap) {
    const pdfCfg = snap.pdfConfig;
    if (pdfCfg && typeof pdfCfg === 'object' && pdfCfg.slot1 && pdfCfg.slot2) {
      const localPdf = loadPdfSignatureConfig();
      const localPdfExists = typeof window !== 'undefined' &&
        Boolean(window.localStorage.getItem(PDF_SIGNATURE_STORAGE_KEY));
      const shouldApply = manual
        ? true
        : !localPdfExists && !(localPdf.updatedAtMs);
      if (shouldApply) {
        savePdfSignatureConfig(pdfCfg, false);
        hydratedRows += 1;
        if (manual) {
          const applied = loadPdfSignatureConfig();
          const scalarKeys = [
            'hospitalName', 'unitName', 'address', 'reportTitle', 'documentNumber',
            'footerNote', 'inspectorName', 'inspectorTitle', 'approverName',
            'approverTitle', 'paperSize', 'orientation',
          ] as const;
          const mismatched = scalarKeys.filter((k) => applied[k] !== pdfCfg[k]);
          // Gambar TTD lokal dipertahankan bila Sheets kosong (field lokal-saja);
          // gambar Sheets yang tidak terpasang adalah kegagalan parsial.
          for (const slot of ['slot1', 'slot2'] as const) {
            if (pdfCfg[slot].rawImage && applied[slot].rawImage !== pdfCfg[slot].rawImage) {
              mismatched.push(slot as never);
            }
          }
          if (mismatched.length > 0) {
            issues.push(`Setting_PDF_TTD: field ${mismatched.join(', ')} dari Sheets tidak diterapkan (versi lokal lebih baru dipertahankan)`);
          }
        }
      }
    } else if (manual && pdfCfg) {
      issues.push('Setting_PDF_TTD: konfigurasi PDF di snapshot Sheets tidak lengkap, tidak diterapkan');
    }
    if (snap.divisionChecklists) {
      for (const divId of ['security', 'linen', 'cleaning'] as ChecklistDivisionId[]) {
        const list = snap.divisionChecklists[divId];
        if (Array.isArray(list)) {
          for (const st of list) {
            if (st && st.dateIso) {
              checklistKeys.add(`${divId}:${st.dateIso}`);
              const local = loadDivisionChecklistState(divId, st.dateIso, '');
              const mergedState = mergePulledChecklistState(local, st, preferIncomingOnTie);
              if (checklistContentHash(mergedState) !== checklistContentHash(local)) {
                saveDivisionChecklistState(mergedState, false);
                hydratedRows += 1;
              }
            } else if (manual) {
              issues.push(`Checklist ${divId}: state snapshot tanpa tanggal tidak diterapkan`);
            }
          }
        }
      }
    } else if (manual && Object.keys(baseline?.checklistHashes ?? {}).length > 0) {
      issues.push('Checklist: snapshot Sheets tidak memuat divisionChecklists, penghapusan checklist tidak bisa diverifikasi');
    }
    if (snap.dbCore) {
      const db = loadLocalErpDb();
      const merged = { ...db } as LocalErpDatabase;
      for (const col of DB_CORE_COLLECTIONS) {
        const incoming = snap.dbCore[col];
        if (Array.isArray(incoming)) {
          const ids = new Set<string>();
          let invalid = 0;
          for (const r of incoming as Array<{ id?: unknown }>) {
            if (r && typeof r.id === 'string' && r.id) ids.add(r.id);
            else invalid += 1;
          }
          if (manual && invalid > 0) {
            issues.push(`${col}: ${invalid} record snapshot tanpa ID tidak diterapkan`);
          }
          recordIds[col] = [...ids];
          const mergedRecords = mergePulledRecords(
            db[col] as Array<{ id: string }>,
            incoming,
            preferIncomingOnTie,
          );
          (merged as unknown as Record<string, unknown>)[col] =
            applyDeletes(col, mergedRecords, ids);
        } else if (manual && Object.keys(baseline?.recordHashes[col] ?? {}).length > 0) {
          issues.push(`${col}: koleksi tidak ada di snapshot Sheets, penghapusan tidak bisa diverifikasi`);
        }
      }
      if (snap.dbCore.settings) {
        merged.settings = {
          ...db.settings,
          ...Object.fromEntries(
            Object.entries(snap.dbCore.settings).filter(([key, value]) =>
              manual
                ? value !== null && value !== undefined
                : value !== null && value !== undefined && String(value).trim() !== '' &&
                  !String((db.settings as unknown as Record<string, unknown>)[key] ?? '').trim(),
            ),
          ),
        };
      }
      saveLocalErpDb(merged, 'gsheets-pull', false);
    } else if (manual && baseline && Object.keys(baseline.recordHashes).length > 0) {
      issues.push('Snapshot Sheets tidak memuat dbCore, penghapusan record tidak bisa diverifikasi');
    }
  } else if (manual && baseline &&
    (Object.keys(baseline.recordHashes).length > 0 || Object.keys(baseline.checklistHashes).length > 0)) {
    issues.push('Google Sheets tidak memuat stateSnapshot; hanya edit sel yang diterapkan, penghapusan snapshot tidak bisa diverifikasi');
  }

  // 2. Apply manual edits made directly inside Google Sheets cells.
  // Edit sel berlaku juga bila snapshot ada (sebelumnya edit Inspeksi_GA
  // diabaikan diam-diam bila snapshot inspections terisi).
  const db = loadLocalErpDb();
  let dbTouched = false;

  const validDateOrIssue = (sheet: string, raw: unknown, fallback: string): string => {
    const value = String(raw ?? '').slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
    if (manual) issues.push(`${sheet}: tanggal "${String(raw ?? '')}" tidak valid, nilai lokal/default dipertahankan`);
    return fallback;
  };

  // Penghapusan lewat baris sel yang dihilangkan, untuk koleksi yang
  // terwakili sebagai sheet. Snapshot yang masih memuat record tidak
  // menghalangi: baris yang dihapus manual adalah perintah hapus.
  const applyCellDeletes = (collection: DbCoreCollection, rowIds: ReadonlySet<string>) => {
    if (!manual) return;
    const current = db[collection] as Array<{ id: string }>;
    const snapshotIds = new Set(recordIds[collection] ?? []);
    const baselineIds = Object.keys(baseline?.recordHashes[collection] ?? {});
    const snapshotPresent = recordIds[collection] !== undefined;
    const toCheck = new Set(baselineIds.filter((id) =>
      !rowIds.has(id) && (!snapshotPresent || snapshotIds.has(id))));
    if (toCheck.size === 0) return;
    const keepIds = new Set(current.map((r) => r.id).filter((id) => !toCheck.has(id)));
    const before = current.length;
    (db as unknown as Record<string, unknown>)[collection] =
      applyDeletes(collection, current, keepIds);
    if ((db[collection] as unknown[]).length !== before) dbTouched = true;
  };

  if (Array.isArray(sheets.SLA_Periode)) {
    const localById = new Map(db.slas.map((r) => [r.id, r]));
    const mappedSla: SlaRecord[] = [];
    for (const r of sheets.SLA_Periode) {
      const id = String(r.ID || '').trim();
      if (!id) {
        if (manual) issues.push('SLA_Periode: baris tanpa ID tidak diterapkan');
        continue;
      }
      const local = localById.get(id);
      const statusRaw = String(r.Status || '');
      const statusValid = ['Tercapai', 'Terlewat', 'Menunggu'].includes(statusRaw);
      if (!statusValid && manual) {
        issues.push(`SLA_Periode ${id}: Status "${statusRaw}" tidak dikenali, status lokal dipertahankan`);
      }
      mappedSla.push({
        id,
        slaCode: String(r.Kode_SLA || ''),
        category: String(r.Bagian || ''),
        departmentId: local?.departmentId || 'dept-ga',
        departmentName: String(r.Departemen || r.Bagian || ''),
        requestDate: validDateOrIssue('SLA_Periode', r.Tanggal_Mulai, local?.requestDate || getLocalIsoDate()),
        targetDate: validDateOrIssue('SLA_Periode', r.Tanggal_Target, local?.targetDate || getLocalIsoDate()),
        actualDate: r.Tanggal_Aktual && String(r.Tanggal_Aktual) !== '-'
          ? validDateOrIssue('SLA_Periode', r.Tanggal_Aktual, local?.actualDate || getLocalIsoDate())
          : null,
        responsiblePerson: String(r.PIC || ''),
        status: (statusValid ? statusRaw : local?.status || 'Menunggu') as SlaRecord['status'],
        notes: String(r.Catatan_Periode || ''),
      });
    }
    db.slas = mergePulledRecords(db.slas, mappedSla, preferIncomingOnTie, {
      authoritativeFields: ['slaCode', 'category', 'departmentName', 'requestDate', 'targetDate', 'actualDate', 'responsiblePerson', 'status', 'notes'],
    });
    hydratedRows += mappedSla.length;
    dbTouched = true;
    applyCellDeletes('slas', new Set(mappedSla.map((r) => r.id)));
    recordIds.slas = [...new Set([...(recordIds.slas ?? []), ...mappedSla.map((r) => r.id)])]
      .filter((id) => db.slas.some((r) => r.id === id));
  }

  if (Array.isArray(sheets.Pelaporan_Bagian)) {
    const localById = new Map(db.divisionOps.map((r) => [r.id, r]));
    const mappedOps: DivisionOpsRecord[] = [];
    for (const r of sheets.Pelaporan_Bagian) {
      const id = String(r.ID || '').trim();
      if (!id) {
        if (manual) issues.push('Pelaporan_Bagian: baris tanpa ID tidak diterapkan');
        continue;
      }
      const local = localById.get(id);
      const divisionRaw = String(r.Bagian || '');
      const divisionValid = ['security', 'cleaning', 'linen', 'driver', 'hygiene'].includes(divisionRaw);
      if (!divisionValid && manual) {
        issues.push(`Pelaporan_Bagian ${id}: Bagian "${divisionRaw}" tidak dikenali, bagian lokal dipertahankan`);
      }
      const statusRaw = String(r.Status || '');
      const statusValid = ['Normal', 'Perlu Tindak Lanjut', 'Urgent', 'Selesai'].includes(statusRaw);
      if (!statusValid && manual) {
        issues.push(`Pelaporan_Bagian ${id}: Status "${statusRaw}" tidak dikenali, status lokal dipertahankan`);
      }
      mappedOps.push({
        id,
        recordCode: String(r.Kode || ''),
        division: (divisionValid ? divisionRaw : local?.division || 'security') as DivisionOpsRecord['division'],
        subModule: String(r.Sub_Modul || ''),
        recordDate: validDateOrIssue('Pelaporan_Bagian', r.Tanggal, local?.recordDate || getLocalIsoDate()),
        shift: String(r.Shift || ''),
        area: String(r.Area || ''),
        title: String(r.Judul || ''),
        pic: String(r.PIC || ''),
        metricValue: String(r.Capaian_Metrik || ''),
        status: (statusValid ? statusRaw : local?.status || 'Normal') as DivisionOpsRecord['status'],
        notes: String(r.Catatan || ''),
        createdAt: local?.createdAt || '',
      });
    }
    db.divisionOps = mergePulledRecords(db.divisionOps, mappedOps, preferIncomingOnTie, {
      authoritativeFields: ['recordCode', 'division', 'subModule', 'recordDate', 'shift', 'area', 'title', 'pic', 'metricValue', 'status', 'notes'],
    }).map((r) => (r.createdAt ? r : { ...r, createdAt: new Date().toISOString() }));
    hydratedRows += mappedOps.length;
    dbTouched = true;
    applyCellDeletes('divisionOps', new Set(mappedOps.map((r) => r.id)));
    recordIds.divisionOps = [...new Set([...(recordIds.divisionOps ?? []), ...mappedOps.map((r) => r.id)])]
      .filter((id) => db.divisionOps.some((r) => r.id === id));
  }

  if (Array.isArray(sheets.Inspeksi_GA)) {
    const localById = new Map(db.inspections.map((r) => [r.id, r]));
    const mappedInsp: InspectionRecord[] = [];
    for (const r of sheets.Inspeksi_GA) {
      const id = String(r.ID || '').trim();
      if (!id) {
        if (manual) issues.push('Inspeksi_GA: baris tanpa ID tidak diterapkan');
        continue;
      }
      const local = localById.get(id);
      const typeRaw = String(r.Frekuensi || '');
      const typeValid = ['Daily', 'Weekly', 'Monthly'].includes(typeRaw);
      if (!typeValid && manual) {
        issues.push(`Inspeksi_GA ${id}: Frekuensi "${typeRaw}" tidak dikenali, nilai lokal dipertahankan`);
      }
      const statusRaw = String(r.Status || '');
      const statusValid = ['Open', 'In Progress', 'Closed', 'Overdue'].includes(statusRaw);
      if (!statusValid && manual) {
        issues.push(`Inspeksi_GA ${id}: Status "${statusRaw}" tidak dikenali, status lokal dipertahankan`);
      }
      const scoreRaw = Number(r.Skor_Persen);
      const scoreValid = Number.isFinite(scoreRaw) && String(r.Skor_Persen ?? '').trim() !== '';
      if (!scoreValid && manual) {
        issues.push(`Inspeksi_GA ${id}: Skor_Persen "${String(r.Skor_Persen ?? '')}" tidak valid, skor lokal dipertahankan`);
      }
      mappedInsp.push({
        id,
        inspectionCode: String(r.Kode_Inspeksi || ''),
        inspectionType: (typeValid ? typeRaw : local?.inspectionType || 'Daily') as InspectionRecord['inspectionType'],
        inspectionDate: validDateOrIssue('Inspeksi_GA', r.Tanggal, local?.inspectionDate || getLocalIsoDate()),
        inspector: String(r.Inspektor || ''),
        location: String(r.Lokasi || ''),
        checklist: local?.checklist ?? [],
        findings: String(r.Temuan || ''),
        evidenceRef: local?.evidenceRef || '',
        correctiveAction: String(r.Tindak_Lanjut || ''),
        pic: String(r.PIC || ''),
        dueDate: validDateOrIssue('Inspeksi_GA', r.Batas_Waktu, local?.dueDate || getLocalIsoDate()),
        status: (statusValid ? statusRaw : local?.status || 'Closed') as InspectionRecord['status'],
        score: scoreValid ? scoreRaw : local?.score ?? 100,
      });
    }
    db.inspections = mergePulledRecords(db.inspections, mappedInsp, preferIncomingOnTie, {
      authoritativeFields: ['inspectionCode', 'inspectionType', 'inspectionDate', 'inspector', 'location', 'findings', 'correctiveAction', 'pic', 'dueDate', 'status', 'score'],
    });
    hydratedRows += mappedInsp.length;
    dbTouched = true;
    applyCellDeletes('inspections', new Set(mappedInsp.map((r) => r.id)));
    recordIds.inspections = [...new Set([...(recordIds.inspections ?? []), ...mappedInsp.map((r) => r.id)])]
      .filter((id) => db.inspections.some((r) => r.id === id));
  }

  // Checklist cell edits, termasuk pengosongan ('-'/kosong) pada pull manual.
  const checklistSheetMap: Array<{ sheetKey: string; divId: ChecklistDivisionId }> = [
    { sheetKey: 'Checklist_Security', divId: 'security' },
    { sheetKey: 'Checklist_Linen', divId: 'linen' },
    { sheetKey: 'Checklist_Cleaning', divId: 'cleaning' },
  ];
  const cellChecklistKeys = new Set<string>();
  for (const { sheetKey, divId } of checklistSheetMap) {
    const rows = sheets[sheetKey];
    if (!Array.isArray(rows)) continue;
    const byDate = new Map<string, Array<Record<string, unknown>>>();
    for (const r of rows) {
      const dt = String(r.Tanggal || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dt)) {
        if (manual) issues.push(`${sheetKey}: baris dengan Tanggal "${String(r.Tanggal ?? '')}" tidak valid tidak diterapkan`);
        continue;
      }
      const bucket = byDate.get(dt) ?? [];
      bucket.push(r);
      byDate.set(dt, bucket);
    }
    for (const [dateIso, list] of byDate.entries()) {
      cellChecklistKeys.add(`${divId}:${dateIso}`);
      checklistKeys.add(`${divId}:${dateIso}`);
      const current = loadDivisionChecklistState(divId, dateIso, manual ? '' : 'Petugas GA');
      const beforeHash = checklistContentHash(current);
      for (const r of list) {
        const itemId = String(r.Item_ID || '').trim();
        if (!itemId) {
          if (manual) issues.push(`${sheetKey} ${dateIso}: baris tanpa Item_ID tidak diterapkan`);
          continue;
        }
        const areaRaw = String(r.Area_Unit ?? '').trim();
        if (manual) {
          current.areaOrUnit = areaRaw === '-' ? '' : areaRaw;
        } else if (areaRaw && areaRaw !== '-' && !current.areaOrUnit?.trim()) {
          current.areaOrUnit = areaRaw;
        }
        const notesRaw = String(r.Catatan_Temuan ?? '').trim();
        const notesByShift = new Map<ChecklistShiftKey, string>();
        if (notesRaw && notesRaw !== '-') {
          for (const segment of notesRaw.split(' | ')) {
            const match = segment.match(/^(Pagi|Siang|Malam):\s?(.*)$/);
            if (match) {
              notesByShift.set(match[1].toLowerCase() as ChecklistShiftKey, match[2]);
            } else if (manual) {
              issues.push(`${sheetKey} ${dateIso} ${itemId}: Catatan_Temuan "${segment}" tidak berformat "Pagi/Siang/Malam: ..." tidak diterapkan`);
            }
          }
        }
        const shiftCols: Array<{ shift: ChecklistShiftKey; statusCol: string; officerCol: string }> = [
          { shift: 'pagi', statusCol: 'Status_Pagi', officerCol: 'Petugas_Pagi' },
          { shift: 'siang', statusCol: 'Status_Siang', officerCol: 'Petugas_Siang' },
          { shift: 'malam', statusCol: 'Status_Malam', officerCol: 'Petugas_Malam' },
        ];
        for (const sc of shiftCols) {
          const off = String(r[sc.officerCol] ?? '').trim();
          if (manual) {
            current.officers[sc.shift] = off === '-' ? '' : off;
          } else if (
            off && off !== '-' &&
            (!current.officers[sc.shift]?.trim() || current.officers[sc.shift] === 'Petugas GA')
          ) {
            current.officers[sc.shift] = off;
          }
          const stVal = String(r[sc.statusCol] ?? '').trim().toLowerCase();
          const note = notesByShift.get(sc.shift);
          if (stVal === 'sesuai' || stVal === 'temuan' || stVal === 'na') {
            if (manual || !current.answers[sc.shift][itemId]) {
              current.answers[sc.shift][itemId] = {
                status: stVal,
                note: manual ? note ?? '' : current.answers[sc.shift][itemId]?.note ?? note ?? '',
              };
            }
          } else if (stVal === '-' || stVal === '') {
            if (manual) {
              if (note && current.answers[sc.shift][itemId]) {
                current.answers[sc.shift][itemId] = {
                  ...current.answers[sc.shift][itemId],
                  note,
                };
              } else if (note) {
                issues.push(`${sheetKey} ${dateIso} ${itemId}: catatan ${sc.shift} tanpa status tidak diterapkan`);
                delete current.answers[sc.shift][itemId];
              } else {
                delete current.answers[sc.shift][itemId];
              }
            }
          } else if (manual) {
            issues.push(`${sheetKey} ${dateIso} ${itemId}: ${sc.statusCol} "${String(r[sc.statusCol])}" tidak dikenali, jawaban lokal dipertahankan`);
          }
        }
      }
      if (checklistContentHash(current) !== beforeHash) {
        saveDivisionChecklistState(current, false);
        hydratedRows += list.length;
      }
    }
  }

  // Penghapusan checklist: key baseline yang absen dari snapshot DAN sel,
  // atau baris selnya dihilangkan padahal snapshot masih memuatnya.
  if (manual && baseline) {
    for (const key of Object.keys(baseline.checklistHashes)) {
      const inSnapshot = checklistKeys.has(key) && !cellChecklistKeys.has(key)
        ? true
        : checklistKeys.has(key);
      const inCells = cellChecklistKeys.has(key);
      const sheetPresent = checklistSheetMap.some(({ sheetKey, divId }) =>
        key.startsWith(`${divId}:`) && Array.isArray(sheets[sheetKey]));
      const deletedInSheets = (!inSnapshot && !inCells) || (sheetPresent && !inCells && inSnapshot);
      if (!deletedInSheets) continue;
      const [divId, dateIso] = key.split(':') as [ChecklistDivisionId, string];
      const local = loadDivisionChecklistState(divId, dateIso, '');
      if (!checklistHasContent(local) && !local.areaOrUnit?.trim()) continue;
      if (preChecklistHashes.get(key) === baseline.checklistHashes[key]) {
        saveDivisionChecklistState({
          ...local,
          areaOrUnit: '',
          officers: { pagi: '', siang: '', malam: '' },
          customItems: {},
          answers: { pagi: {}, siang: {}, malam: {} },
        }, false);
        hydratedRows += 1;
        checklistKeys.delete(key);
      } else {
        issues.push(`Checklist ${key}: dihapus di Google Sheets tetapi berubah lokal sejak sinkron terakhir, dipertahankan lokal`);
      }
    }
  }

  if (dbTouched) {
    saveLocalErpDb(db, 'gsheets-pull-merge', false);
  }

  return { rows: hydratedRows, issues, recordIds, checklistKeys: [...checklistKeys] };
}

export async function pullAllDataFromGoogleSheets(
  rawUrl: string,
  options?: { forceAntiCache?: boolean; actionTitle?: string; autoPull?: boolean },
): Promise<SyncActionResult> {
  const cleanUrl = (rawUrl || '').trim();
  const forceAntiCache = Boolean(options?.forceAntiCache);
  const autoPull = Boolean(options?.autoPull);
  const actionTitle =
    options?.actionTitle || (forceAntiCache ? 'Paksa Tarik (Anti-Cache)' : 'Tarik Data Aktif');
  const started = performance.now();
  const now = new Date();

  if (!isValidAppsScriptUrl(cleanUrl)) {
    return makeSyncResult({
      ok: false,
      message: 'URL Web App Google Apps Script (/exec) belum disimpan atau format belum valid.',
      actionTitle, url: cleanUrl, started, now, updateConfig: false,
    });
  }

  if (forceAntiCache && typeof window !== 'undefined') {
    try {
      window.sessionStorage.clear();
    } catch {
      // ignore
    }
  }

  return withSheetsLock(async () => {
    try {
      // Basis kosong: menerapkan pull sebelum snapshot cloud selesai bisa
      // menimpa data yang lebih dulu masuk cloud (save hasil pull ikut
      // mengantre ke Firestore). Auto-pull ditahan + dicoba lagi setelah
      // snapshot terbukti lengkap; pull manual menunggu, lalu gagal jujur.
      if (autoPull) {
        const cloud = cloudSettledForAuto();
        if (!cloud.settled) {
          return heldResult({
            url: cleanUrl, title: actionTitle, started, now,
            reason: cloud.reason, retryWhenCloudSettles: true, kind: 'pull',
          });
        }
      } else if (!(await waitCloudSnapshotApplied())) {
        return makeSyncResult({
          ok: false,
          message: 'Pull dibatalkan: snapshot cloud awal belum selesai diterapkan, menerapkan data Sheets sekarang bisa menimpa data cloud yang lebih dulu masuk. Tunggu sinkronisasi cloud selesai lalu coba lagi; data lokal tidak diubah.',
          actionTitle, url: cleanUrl, started, now, held: true, syncConfigToCloud: false,
        });
      }

      const query = forceAntiCache
        ? `?action=pull&nocache=1&t=${Date.now()}`
        : `?action=pull&t=${Date.now()}`;
      const res = await fetch(`${cleanUrl}${query}`, {
        method: 'GET',
        redirect: 'follow',
        cache: 'no-store',
      });
      const text = await res.text();
      let parsed: {
        ok?: boolean;
        totalRows?: number;
        error?: string;
        syncVersion?: number;
        stateUpdatedAt?: string | null;
        sheets?: Record<string, Array<Record<string, unknown>>>;
        stateSnapshot?: {
          updatedAt?: string;
          pdfConfig?: PdfSignatureConfig;
          divisionChecklists?: Partial<Record<ChecklistDivisionId, DivisionDailyChecklistState[]>>;
          dbCore?: Partial<LocalErpDatabase>;
        } | null;
      } | null = null;
      try { parsed = JSON.parse(text); } catch { parsed = null; }

      if (!res.ok || !parsed || parsed.ok !== true) {
        const errDetail = parsed?.error || `Gagal membaca data dari Google Sheets (HTTP ${res.status}).`;
        return makeSyncResult({
          ok: false, message: errDetail, actionTitle, url: cleanUrl, started, now,
          syncConfigToCloud: false,
        });
      }

      const baseline = loadSheetsBaseline(cleanUrl);
      const outcome = hydrateLocalDataFromPulledPayload(parsed, !autoPull, baseline);
      const issues = [...outcome.issues];
      const status = getSyncStatus();
      if (!autoPull && status.dataCompleteness !== 'complete' &&
        status.dataCompleteness !== 'local-only') {
        issues.push(
          `snapshot cloud berstatus ${status.dataCompleteness}` +
          (status.incompleteSources.length ? ` (${status.incompleteSources.join(', ')})` : '') +
          ', hasil pull mungkin belum utuh',
        );
      }
      const totalRows = Math.max(outcome.rows, parsed.totalRows ?? 0);

      if (issues.length > 0) {
        // Kegagalan parsial dilaporkan apa adanya: bagian yang berhasil
        // tetap diterapkan, baseline TIDAK maju (auto-push tetap tertahan
        // dan pull berikutnya mencoba lagi bagian yang gagal).
        const shown = issues.slice(0, 3).join('; ');
        const more = issues.length > 3 ? `; dan ${issues.length - 3} isu lain` : '';
        return makeSyncResult({
          ok: false,
          partial: true,
          issues,
          message: `Pull Google Sheets selesai sebagian (${totalRows} baris diperiksa), tetapi ${issues.length} bagian tidak diterapkan: ${shown}${more}. Selesaikan konflik tersebut lalu pull lagi.`,
          actionTitle, url: cleanUrl, started, now, syncedRows: totalRows,
          syncConfigToCloud: false,
        });
      }

      heldLoggedKey = '';
      const pendingPush = pendingAutoPushAfterPull;
      pendingAutoPushAfterPull = null;
      saveSheetsBaseline(baselineFromLocalAfterPull(
        cleanUrl,
        outcome,
        typeof parsed.syncVersion === 'number' ? parsed.syncVersion : baseline?.syncVersion ?? null,
        parsed.stateUpdatedAt ?? parsed.stateSnapshot?.updatedAt ?? null,
      ));
      const msg = forceAntiCache
        ? `Berhasil menarik ulang ${totalRows} baris data terbaru (Anti-Cache) dari Google Sheets.`
        : `Berhasil menarik data checklist & laporan (${totalRows} baris) dari Google Sheets.`;
      const result = makeSyncResult({
        ok: true, message: msg, actionTitle, url: cleanUrl, started, now,
        syncedRows: totalRows,
      });
      if (pendingPush && pendingPush.url === cleanUrl && loadGoogleSheetsConfig().autoSync) {
        // Antri di belakang lock pull ini; gerbang versi diperiksa ulang.
        void pushAllDataToGoogleSheets(pendingPush.url, pendingPush.title, { autoPush: true })
          .catch(() => {});
      }
      return result;
    } catch (err) {
      const errText = err instanceof Error ? err.message : 'Gagal menarik data dari Google Sheets.';
      return makeSyncResult({
        ok: false, message: errText, actionTitle, url: cleanUrl, started, now,
        syncConfigToCloud: false,
      });
    }
  });
}

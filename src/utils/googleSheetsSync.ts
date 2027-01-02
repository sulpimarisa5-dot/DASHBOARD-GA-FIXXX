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
  savePdfSignatureConfig,
  type PdfSignatureConfig,
} from './pdfSignatureSettings';
import { syncKvValueToCloud } from './realtimeSync';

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
var APP_VERSION = '2.0';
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
      return jsonResponse({
        ok: true,
        app: APP_ID,
        version: APP_VERSION,
        spreadsheetName: ss.getName(),
        sheets: ss.getSheets().map(function (s) { return s.getName(); }),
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
      return jsonResponse({
        ok: true,
        app: APP_ID,
        version: APP_VERSION,
        pulledAt: new Date().toISOString(),
        totalRows: totalRows,
        sheets: dataSheets,
        stateSnapshot: stateSnapshot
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

    SpreadsheetApp.flush();

    return jsonResponse({
      ok: true,
      app: APP_ID,
      version: APP_VERSION,
      syncedRows: syncedRows,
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

export async function pushAllDataToGoogleSheets(
  rawUrl: string,
  actionTitle = 'Push ke Sheets',
): Promise<SyncActionResult> {
  const cleanUrl = (rawUrl || '').trim();
  const started = performance.now();
  const now = new Date();
  const tsLabel = formatIndonesianLogTimestamp(now);

  if (!isValidAppsScriptUrl(cleanUrl)) {
    const durationMs = Math.max(1, Math.round(performance.now() - started));
    const entry: GoogleSheetsSyncLogEntry = {
      id: `log-${Date.now()}`,
      status: 'ERR',
      actionTitle,
      summary: 'URL Web App /exec belum dikonfigurasi.',
      endpointHint: truncateEndpointHint(cleanUrl),
      durationMs,
      timestampLabel: tsLabel,
      createdAt: now.toISOString(),
    };
    appendGoogleSheetsLog(entry);
    return {
      ok: false,
      message: 'Simpan URL Web App Google Apps Script (/exec) yang valid terlebih dahulu.',
      durationMs,
      syncedRows: 0,
      timestampLabel: tsLabel,
      logEntry: entry,
    };
  }

  try {
    const dataset = buildNineSheetsDataset();
    const res = await fetch(cleanUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      body: JSON.stringify({
        app: 'DASHBOARD_GA_MHKN',
        action: 'push',
        pushedAt: now.toISOString(),
        sheets: dataset.sheets,
        stateSnapshot: dataset.stateSnapshot,
      }),
    });
    const text = await res.text();
    const durationMs = Math.max(1, Math.round(performance.now() - started));

    let parsed: { ok?: boolean; syncedRows?: number; error?: string } | null = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }

    if (!res.ok || !parsed || parsed.ok !== true) {
      const errDetail = parsed?.error || `HTTP ${res.status} saat mengirim data ke Google Sheets.`;
      const entry: GoogleSheetsSyncLogEntry = {
        id: `log-${Date.now()}`,
        status: 'ERR',
        actionTitle,
        summary: errDetail,
        endpointHint: truncateEndpointHint(cleanUrl),
        durationMs,
        timestampLabel: tsLabel,
        createdAt: now.toISOString(),
      };
      appendGoogleSheetsLog(entry);
      return { ok: false, message: errDetail, durationMs, syncedRows: 0, timestampLabel: tsLabel, logEntry: entry };
    }

    const syncedRows = parsed.syncedRows ?? dataset.totalRows;
    const msg = `Berhasil mengirim ${syncedRows} baris data (9 sheet GA MHKN) ke Google Sheets.`;
    const entry: GoogleSheetsSyncLogEntry = {
      id: `log-${Date.now()}`,
      status: 'OK',
      actionTitle,
      summary: `${syncedRows} baris tersinkron (Checklist, 9 Bagian, SLA, Inspeksi & PDF)`,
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

    return { ok: true, message: msg, durationMs, syncedRows, timestampLabel: tsLabel, logEntry: entry };
  } catch (err) {
    const durationMs = Math.max(1, Math.round(performance.now() - started));
    const errText = err instanceof Error ? err.message : 'Gagal mengirim data ke Google Sheets.';
    const entry: GoogleSheetsSyncLogEntry = {
      id: `log-${Date.now()}`,
      status: 'ERR',
      actionTitle,
      summary: errText,
      endpointHint: truncateEndpointHint(cleanUrl),
      durationMs,
      timestampLabel: tsLabel,
      createdAt: now.toISOString(),
    };
    appendGoogleSheetsLog(entry);
    return { ok: false, message: errText, durationMs, syncedRows: 0, timestampLabel: tsLabel, logEntry: entry };
  }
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
): T[] {
  if (!Array.isArray(incoming) || incoming.length === 0) return local;
  const tsOf = (r: unknown): number => {
    const rec = r as { updatedAt?: unknown; createdAt?: unknown } | null;
    const raw = rec?.updatedAt ?? rec?.createdAt;
    const ms = typeof raw === 'string' ? Date.parse(raw) : NaN;
    return Number.isFinite(ms) ? ms : 0;
  };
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
    const prevTs = tsOf(prev);
    const nextTs = tsOf(r);
    if (!preferIncomingOnTie) {
      // Auto-pull: lokal selalu menang untuk id yang sudah ada, termasuk
      // bila snapshot Sheets tampak lebih baru tetapi lebih miskin field.
      continue;
    }
    if (nextTs !== prevTs && nextTs > 0 && prevTs > 0 && nextTs < prevTs) continue;
    // Pull manual: sel Sheets menang, field lokal yang tidak ada/kosong
    // di baris sheet (lampiran, checklist, dsb.) tetap dipertahankan.
    const merged = { ...(prev as Record<string, unknown>) } as Record<string, unknown>;
    for (const [k,v] of Object.entries(r as Record<string, unknown>)) {
      if (v !== null && v !== undefined && v !== '' && !(Array.isArray(v)&&v.length===0)) merged[k]=v;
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

function hydrateLocalDataFromPulledPayload(
  parsed: {
    sheets?: Record<string, Array<Record<string, unknown>>>;
    stateSnapshot?: {
      pdfConfig?: PdfSignatureConfig;
      divisionChecklists?: Partial<Record<ChecklistDivisionId, DivisionDailyChecklistState[]>>;
      dbCore?: Partial<LocalErpDatabase>;
    } | null;
  },
  // Auto-pull: data lokal menang saat timestamp seri (snapshot Sheets bisa
  // basi). Pull manual: Sheets menang agar edit sel manual diterapkan.
  preferIncomingOnTie = true,
): number {
  let hydratedRows = 0;

  // 1. Hydrate rich stateSnapshot if available
  const snap = parsed.stateSnapshot;
  if (snap) {
    const pdfCfg = snap.pdfConfig;
    if (
      pdfCfg &&
      typeof pdfCfg === 'object' &&
      pdfCfg.slot1 &&
      pdfCfg.slot2 &&
      // Config kosong/lebih lama tidak menimpa config lokal yang ada.
      (preferIncomingOnTie ? (pdfCfg.updatedAtMs ?? 0) >= (loadPdfSignatureConfig().updatedAtMs ?? 0) : !(loadPdfSignatureConfig().updatedAtMs))
    ) {
      savePdfSignatureConfig(pdfCfg, false);
      hydratedRows += 1;
    }
    if (snap.divisionChecklists) {
      for (const divId of ['security', 'linen', 'cleaning'] as ChecklistDivisionId[]) {
        const list = snap.divisionChecklists[divId];
        if (Array.isArray(list)) {
          for (const st of list) {
            if (st && st.dateIso) {
              const local = loadDivisionChecklistState(divId, st.dateIso, '');
              const mergedState = mergePulledChecklistState(local, st, preferIncomingOnTie);
              if (mergedState !== local) {
                saveDivisionChecklistState(mergedState, false);
                hydratedRows += 1;
              }
            }
          }
        }
      }
    }
    if (snap.dbCore) {
      const db = loadLocalErpDb();
      // Merge union per koleksi; array kosong dari Sheets tidak pernah
      // mengosongkan koleksi lokal.
      const merged: LocalErpDatabase = {
        ...db,
        divisionOps: mergePulledRecords(db.divisionOps, snap.dbCore.divisionOps, preferIncomingOnTie),
        slas: mergePulledRecords(db.slas, snap.dbCore.slas, preferIncomingOnTie),
        inspections: mergePulledRecords(db.inspections, snap.dbCore.inspections, preferIncomingOnTie),
        facilityTours: mergePulledRecords(db.facilityTours, snap.dbCore.facilityTours, preferIncomingOnTie),
        assets: mergePulledRecords(db.assets, snap.dbCore.assets, preferIncomingOnTie),
        licenses: mergePulledRecords(db.licenses, snap.dbCore.licenses, preferIncomingOnTie),
        budgets: mergePulledRecords(db.budgets, snap.dbCore.budgets, preferIncomingOnTie),
        mortuary: mergePulledRecords(db.mortuary, snap.dbCore.mortuary, preferIncomingOnTie),
        settings: snap.dbCore.settings
          ? {
              ...db.settings,
              // Nilai kosong dari Sheets tidak menghapus setting lokal;
              // auto-pull hanya mengisi setting lokal yang masih kosong.
              ...Object.fromEntries(
                Object.entries(snap.dbCore.settings).filter(
                  ([key, value]) =>
                    value !== null &&
                    value !== undefined &&
                    String(value).trim() !== '' &&
                    (preferIncomingOnTie ||
                      !String(
                        (db.settings as unknown as Record<string, unknown>)[key] ?? '',
                      ).trim()),
                ),
              ),
            }
          : db.settings,
      };
      saveLocalErpDb(merged, 'gsheets-pull', false);
    }
  }

  // 2. Also apply any manual edits made directly inside Google Sheets cells
  const sheets = parsed.sheets ?? {};
  const db = loadLocalErpDb();
  let dbTouched = false;

  if (Array.isArray(sheets.SLA_Periode) && sheets.SLA_Periode.length > 0) {
    const mappedSla: SlaRecord[] = sheets.SLA_Periode.map((r, idx) => ({
      id: String(r.ID || `sla-sheet-${idx + 1}`),
      slaCode: String(r.Kode_SLA || `SLA-${idx + 1}`),
      category: String(r.Bagian || 'General Affairs'),
      departmentId: 'dept-ga',
      departmentName: String(r.Departemen || r.Bagian || 'General Affairs'),
      requestDate: String(r.Tanggal_Mulai || getLocalIsoDate()).slice(0, 10),
      targetDate: String(r.Tanggal_Target || getLocalIsoDate()).slice(0, 10),
      actualDate: r.Tanggal_Aktual && String(r.Tanggal_Aktual) !== '-' ? String(r.Tanggal_Aktual).slice(0, 10) : null,
      responsiblePerson: String(r.PIC || 'Petugas GA'),
      status: (['Tercapai', 'Terlewat', 'Menunggu'].includes(String(r.Status)) ? String(r.Status) : 'Menunggu') as SlaRecord['status'],
      notes: String(r.Catatan_Periode || ''),
    }));
    db.slas = mergePulledRecords(db.slas, mappedSla, preferIncomingOnTie);
    hydratedRows += mappedSla.length;
    dbTouched = true;
  }

  if (Array.isArray(sheets.Pelaporan_Bagian) && sheets.Pelaporan_Bagian.length > 0) {
    const mappedOps: DivisionOpsRecord[] = sheets.Pelaporan_Bagian.map((r, idx) => ({
      id: String(r.ID || `ops-sheet-${idx + 1}`),
      recordCode: String(r.Kode || `LAP-${idx + 1}`),
      division: (['security', 'cleaning', 'linen', 'driver', 'hygiene'].includes(String(r.Bagian))
        ? String(r.Bagian)
        : 'security') as DivisionOpsRecord['division'],
      subModule: String(r.Sub_Modul || 'Operasional'),
      recordDate: String(r.Tanggal || getLocalIsoDate()).slice(0, 10),
      shift: String(r.Shift || 'Pagi'),
      area: String(r.Area || 'MHKN'),
      title: String(r.Judul || 'Laporan Operasional'),
      pic: String(r.PIC || 'Petugas GA'),
      metricValue: String(r.Capaian_Metrik || '-'),
      status: (['Normal', 'Perlu Tindak Lanjut', 'Urgent', 'Selesai'].includes(String(r.Status))
        ? String(r.Status)
        : 'Normal') as DivisionOpsRecord['status'],
      notes: String(r.Catatan || ''),
      createdAt: '',
    }));
    const localOpsCreatedAt = new Map(db.divisionOps.map((r) => [r.id, r.createdAt]));
    db.divisionOps = mergePulledRecords(db.divisionOps, mappedOps, preferIncomingOnTie).map((r) =>
      r.createdAt
        ? r
        : { ...r, createdAt: localOpsCreatedAt.get(r.id) || new Date().toISOString() },
    );
    hydratedRows += mappedOps.length;
    dbTouched = true;
  }

  if (Array.isArray(sheets.Inspeksi_GA) && sheets.Inspeksi_GA.length > 0 && !(Array.isArray(snap?.dbCore?.inspections) && snap.dbCore.inspections.length > 0)) {
    const mappedInsp: InspectionRecord[] = sheets.Inspeksi_GA.map((r, idx) => ({
      id: String(r.ID || `insp-sheet-${idx + 1}`),
      inspectionCode: String(r.Kode_Inspeksi || `INSP-${idx + 1}`),
      inspectionType: (['Daily', 'Weekly', 'Monthly'].includes(String(r.Frekuensi))
        ? String(r.Frekuensi)
        : 'Daily') as InspectionRecord['inspectionType'],
      inspectionDate: String(r.Tanggal || getLocalIsoDate()).slice(0, 10),
      inspector: String(r.Inspektor || 'Petugas GA'),
      location: String(r.Lokasi || 'MHKN'),
      checklist: [],
      findings: String(r.Temuan || ''),
      evidenceRef: 'Google Sheets Sync',
      correctiveAction: String(r.Tindak_Lanjut || ''),
      pic: String(r.PIC || 'Petugas GA'),
      dueDate: String(r.Batas_Waktu || getLocalIsoDate()).slice(0, 10),
      status: (['Open', 'In Progress', 'Closed', 'Overdue'].includes(String(r.Status))
        ? String(r.Status)
        : 'Closed') as InspectionRecord['status'],
      score: Number(r.Skor_Persen) || 100,
    }));
    db.inspections = mergePulledRecords(db.inspections, mappedInsp, preferIncomingOnTie);
    hydratedRows += mappedInsp.length;
    dbTouched = true;
  }

  // Merge direct cell edits on Checklist_Security, Checklist_Linen, Checklist_Cleaning
  const checklistSheetMap: Array<{ sheetKey: string; divId: ChecklistDivisionId }> = [
    { sheetKey: 'Checklist_Security', divId: 'security' },
    { sheetKey: 'Checklist_Linen', divId: 'linen' },
    { sheetKey: 'Checklist_Cleaning', divId: 'cleaning' },
  ];
  for (const { sheetKey, divId } of checklistSheetMap) {
    const rows = sheets[sheetKey];
    if (!Array.isArray(rows) || rows.length === 0) continue;
    const byDate = new Map<string, Array<Record<string, unknown>>>();
    for (const r of rows) {
      const dt = String(r.Tanggal || getLocalIsoDate()).slice(0, 10);
      const bucket = byDate.get(dt) ?? [];
      bucket.push(r);
      byDate.set(dt, bucket);
    }
    for (const [dateIso, list] of byDate.entries()) {
      const current = loadDivisionChecklistState(divId, dateIso, 'Petugas GA');
      const beforeJson = JSON.stringify(current);
      for (const r of list) {
        const itemId = String(r.Item_ID || '').trim();
        if (!itemId) continue;
        // Auto-pull hanya mengisi celah; edit sel manual (pull manual)
        // tetap menimpa isian lokal.
        if (
          r.Area_Unit &&
          String(r.Area_Unit) !== '-' &&
          (preferIncomingOnTie || !current.areaOrUnit?.trim())
        ) {
          current.areaOrUnit = String(r.Area_Unit);
        }
        const shiftCols: Array<{ shift: ChecklistShiftKey; statusCol: string; officerCol: string }> = [
          { shift: 'pagi', statusCol: 'Status_Pagi', officerCol: 'Petugas_Pagi' },
          { shift: 'siang', statusCol: 'Status_Siang', officerCol: 'Petugas_Siang' },
          { shift: 'malam', statusCol: 'Status_Malam', officerCol: 'Petugas_Malam' },
        ];
        for (const sc of shiftCols) {
          const off = String(r[sc.officerCol] || '').trim();
          if (
            off &&
            off !== '-' &&
            (preferIncomingOnTie ||
              !current.officers[sc.shift]?.trim() ||
              current.officers[sc.shift] === 'Petugas GA')
          ) {
            current.officers[sc.shift] = off;
          }
          const stVal = String(r[sc.statusCol] || '').trim().toLowerCase();
          if (
            (stVal === 'sesuai' || stVal === 'temuan' || stVal === 'na') &&
            (preferIncomingOnTie || !current.answers[sc.shift][itemId])
          ) {
            current.answers[sc.shift][itemId] = {
              ...(current.answers[sc.shift][itemId] ?? { note: '' }),
              status: stVal,
            };
          }
        }
      }
      // Baris sheet kosong/'-' tidak menulis ulang (dan tidak menstempel
      // updatedAt baru pada) checklist lokal yang sudah terisi.
      if (JSON.stringify(current) !== beforeJson) {
        saveDivisionChecklistState(current, false);
        hydratedRows += list.length;
      }
    }
  }

  if (dbTouched) {
    saveLocalErpDb(db, 'gsheets-pull-merge', false);
  }

  return hydratedRows;
}

export async function pullAllDataFromGoogleSheets(
  rawUrl: string,
  options?: { forceAntiCache?: boolean; actionTitle?: string; autoPull?: boolean },
): Promise<SyncActionResult> {
  const cleanUrl = (rawUrl || '').trim();
  const forceAntiCache = Boolean(options?.forceAntiCache);
  const actionTitle =
    options?.actionTitle || (forceAntiCache ? 'Paksa Tarik (Anti-Cache)' : 'Tarik Data Aktif');
  const started = performance.now();
  const now = new Date();
  const tsLabel = formatIndonesianLogTimestamp(now);

  if (!isValidAppsScriptUrl(cleanUrl)) {
    const durationMs = Math.max(1, Math.round(performance.now() - started));
    const entry: GoogleSheetsSyncLogEntry = {
      id: `log-${Date.now()}`,
      status: 'ERR',
      actionTitle,
      summary: 'URL Web App /exec belum dikonfigurasi.',
      endpointHint: truncateEndpointHint(cleanUrl),
      durationMs,
      timestampLabel: tsLabel,
      createdAt: now.toISOString(),
    };
    appendGoogleSheetsLog(entry);
    return {
      ok: false,
      message: 'URL Web App Google Apps Script (/exec) belum disimpan atau format belum valid.',
      durationMs,
      syncedRows: 0,
      timestampLabel: tsLabel,
      logEntry: entry,
    };
  }

  // Clear temporary browser cache entries when Anti-Cache is requested
  if (forceAntiCache && typeof window !== 'undefined') {
    try {
      window.sessionStorage.clear();
    } catch {
      // ignore
    }
  }

  try {
    const query = forceAntiCache
      ? `?action=pull&nocache=1&t=${Date.now()}`
      : `?action=pull&t=${Date.now()}`;
    const res = await fetch(`${cleanUrl}${query}`, {
      method: 'GET',
      redirect: 'follow',
      cache: 'no-store',
    });
    const text = await res.text();
    const durationMs = Math.max(1, Math.round(performance.now() - started));

    let parsed: {
      ok?: boolean;
      totalRows?: number;
      error?: string;
      sheets?: Record<string, Array<Record<string, unknown>>>;
      stateSnapshot?: {
        pdfConfig?: PdfSignatureConfig;
        divisionChecklists?: Partial<Record<ChecklistDivisionId, DivisionDailyChecklistState[]>>;
        dbCore?: Partial<LocalErpDatabase>;
      } | null;
    } | null = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }

    if (!res.ok || !parsed || parsed.ok !== true) {
      const errDetail = parsed?.error || `Gagal membaca data dari Google Sheets (HTTP ${res.status}).`;
      const entry: GoogleSheetsSyncLogEntry = {
        id: `log-${Date.now()}`,
        status: 'ERR',
        actionTitle,
        summary: errDetail,
        endpointHint: truncateEndpointHint(cleanUrl),
        durationMs,
        timestampLabel: tsLabel,
        createdAt: now.toISOString(),
      };
      appendGoogleSheetsLog(entry);
      return { ok: false, message: errDetail, durationMs, syncedRows: 0, timestampLabel: tsLabel, logEntry: entry };
    }

    const hydratedRows = hydrateLocalDataFromPulledPayload(parsed, !options?.autoPull);
    const totalRows = Math.max(hydratedRows, parsed.totalRows ?? 0);
    const msg = forceAntiCache
      ? `Berhasil menarik ulang ${totalRows} baris data terbaru (Anti-Cache) dari Google Sheets.`
      : `Berhasil menarik data checklist & laporan (${totalRows} baris) dari Google Sheets.`;

    const entry: GoogleSheetsSyncLogEntry = {
      id: `log-${Date.now()}`,
      status: 'OK',
      actionTitle,
      summary: `${totalRows} baris ditarik & diperbarui di dashboard`,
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

    return { ok: true, message: msg, durationMs, syncedRows: totalRows, timestampLabel: tsLabel, logEntry: entry };
  } catch (err) {
    const durationMs = Math.max(1, Math.round(performance.now() - started));
    const errText = err instanceof Error ? err.message : 'Gagal menarik data dari Google Sheets.';
    const entry: GoogleSheetsSyncLogEntry = {
      id: `log-${Date.now()}`,
      status: 'ERR',
      actionTitle,
      summary: errText,
      endpointHint: truncateEndpointHint(cleanUrl),
      durationMs,
      timestampLabel: tsLabel,
      createdAt: now.toISOString(),
    };
    appendGoogleSheetsLog(entry);
    return { ok: false, message: errText, durationMs, syncedRows: 0, timestampLabel: tsLabel, logEntry: entry };
  }
}

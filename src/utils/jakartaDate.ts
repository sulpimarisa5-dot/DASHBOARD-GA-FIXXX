// Tanggal "hari ini" dan tanggal tanda tangan/cetak selalu Asia/Jakarta
// (WIB), bukan timezone perangkat atau UTC, agar tidak bergeser pada dini
// hari WIB saat perangkat berada di timezone lain.

export function jakartaDateParts(date: Date = new Date()): Record<string, string> {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  return Object.fromEntries(parts.map((x) => [x.type, x.value]));
}

/** Tanggal hari ini Asia/Jakarta sebagai ISO yyyy-mm-dd. */
export function jakartaTodayIso(date: Date = new Date()): string {
  const p = jakartaDateParts(date);
  return `${p.year}-${p.month}-${p.day}`;
}

/** "2 Januari 2027" menurut Asia/Jakarta. */
export function formatJakartaLongDate(date: Date = new Date()): string {
  return date.toLocaleDateString('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

/** Baris tanggal tanda tangan: "Jakarta, 2 Januari 2027" (hari ini WIB). */
export function formatJakartaCityDate(date: Date = new Date()): string {
  return `Jakarta, ${formatJakartaLongDate(date)}`;
}

/** Timestamp cetak dd/mm/yyyy hh:mm menurut Asia/Jakarta. */
export function formatJakartaTimestamp(date: Date = new Date()): string {
  const p = jakartaDateParts(date);
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`;
}

const AUTO_SIGN_CITY_DATE =
  /^Jakarta,\s*\d{1,2}\s+(Januari|Februari|Maret|April|Mei|Juni|Juli|Agustus|September|Oktober|November|Desember)\s+\d{4}$/;

/**
 * Tanggal tanda tangan tersimpan yang berbentuk otomatis
 * ("Jakarta, <tanggal>") selalu diperbarui ke hari ini Asia/Jakarta saat
 * form/PDF dibuka, tidak membeku pada tanggal pertama kali disimpan.
 * Teks kustom yang tidak berbentuk otomatis dipertahankan apa adanya.
 */
export function refreshAutoSignCityDate(
  stored: string | undefined,
  date: Date = new Date(),
): string {
  const clean = (stored || '').trim();
  if (!clean || AUTO_SIGN_CITY_DATE.test(clean)) return formatJakartaCityDate(date);
  return clean;
}

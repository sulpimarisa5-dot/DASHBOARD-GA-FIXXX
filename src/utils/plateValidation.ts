/**
 * Shared odd/even Indonesian license plate (nopol) validation helpers.
 */

export function normalizePlateInput(raw: string): string {
  return raw.toUpperCase();
}

export function getPlateLastDigit(raw: string): number | null {
  const digits = (raw || '').replace(/\D/g, '');
  if (!digits) return null;
  return Number(digits[digits.length - 1]);
}

export function validateOddPlate(raw: string): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  const last = getPlateLastDigit(trimmed);
  if (last === null || last % 2 !== 1) {
    return 'Plat Nomor Ganjil harus berangka terakhir ganjil (1, 3, 5, 7, 9).';
  }
  return null;
}

export function validateEvenPlate(raw: string): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  const last = getPlateLastDigit(trimmed);
  if (last === null || last % 2 !== 0) {
    return 'Plat Nomor Genap harus berangka terakhir genap (0, 2, 4, 6, 8).';
  }
  return null;
}

export const th = 'text-xs font-semibold text-gray-700 bg-gray-100 border border-gray-200 px-2 py-1.5 text-center';
export const td = 'text-xs border border-gray-200 px-2 py-1.5';
export const tdRight = `${td} text-right font-mono`;
export const totalRow = 'bg-gray-50 font-semibold';

export const fmt = (n: number) => n.toLocaleString('en-US');
export const fmt2 = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function formatCellValue(value: number | string, numberFormat: string | null): string {
  if (typeof value !== 'number') return String(value ?? '');
  if (numberFormat === 'integer') return fmt(value);
  return fmt2(value);
}

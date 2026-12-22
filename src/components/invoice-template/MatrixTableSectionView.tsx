import { th, td, tdRight, totalRow, formatCellValue } from './styles';
import type { ResolvedMatrixRow } from '@/services/invoice-fields/types';

interface MatrixTableSectionViewProps {
  title: string;
  columnLabels: string[]; // 컨텍스트(선박 등)별 열 머리글, TOTAL 열은 별도로 덧붙음
  rows: ResolvedMatrixRow[];
  showTotalColumn?: boolean;
  emptyLabel: string;
}

// matrix_table 섹션(필드 1개=1행, 컨텍스트 1개=1열) 범용 렌더러 — 기존 DetailSheetView의
// DETAIL_GROUPS 구조를 그대로 일반화한 것. group_label이 이어지는 행들은 첫 행에만 라벨을 쓴다.
export function MatrixTableSectionView({ title, columnLabels, rows, showTotalColumn = true, emptyLabel }: MatrixTableSectionViewProps) {
  let lastGroupLabel: string | null = '__none__';

  return (
    <div className="bg-white border rounded-md p-4">
      <div className="text-center font-bold text-sm mb-3">{title}</div>
      {rows.length === 0 ? (
        <div className="text-center py-6 text-sm text-gray-400">{emptyLabel}</div>
      ) : (
        <div className="overflow-x-auto no-scrollbar">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className={th}></th>
                <th className={th}></th>
                {columnLabels.map((label, i) => <th key={i} className={th}>{label}</th>)}
                {showTotalColumn && <th className={`${th} bg-gray-200`}>TOTAL</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map(row => {
                const showGroupLabel = row.groupLabel !== lastGroupLabel;
                lastGroupLabel = row.groupLabel;
                const rowCls = row.isTotalHighlight ? totalRow : (row.isBold ? 'font-semibold' : '');
                return (
                  <tr key={row.fieldKey} className={rowCls}>
                    <td className={`${td} font-semibold`}>{showGroupLabel ? (row.groupLabel ?? '') : ''}</td>
                    <td className={td}>{row.columnLabel}</td>
                    {row.values.map((v, i) => (
                      <td key={i} className={row.valueType === 'number' ? tdRight : td}>{formatCellValue(v, row.numberFormat)}</td>
                    ))}
                    {showTotalColumn && (
                      <td className={tdRight}>{formatCellValue(row.total, row.numberFormat)}</td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

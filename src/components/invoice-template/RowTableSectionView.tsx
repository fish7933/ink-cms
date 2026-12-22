import { Fragment, useMemo } from 'react';
import { useWheelToHorizontalScroll, computeFrozenLefts, frozenCellStyle, frozenEdgeClass } from './FrozenScrollTable';
import { th, td, tdRight, totalRow, formatCellValue } from './styles';
import { computeRowTableTotals } from '@/services/invoice-fields/render-section';
import type { InvoiceDocumentField, ResolvedRow } from '@/services/invoice-fields/types';

const DEFAULT_TEXT_WIDTH = 88;
const DEFAULT_NUMBER_WIDTH = 76;

interface RowTableSectionViewProps {
  title: string;
  fields: InvoiceDocumentField[]; // 표시용(is_hidden 제외), display_order 정렬됨
  rows: ResolvedRow[];
  showTotalsRow?: boolean;
  groupKeyOf?: (rowIndex: number) => string; // 선박별로 Fragment를 나누고 싶을 때(급여&수당 탭처럼)
  emptyLabel: string;
}

// row_table 섹션(선원 1명/실비 1건 등 컨텍스트 1개=1행)의 범용 렌더러 — 선두 is_frozen 필드들은
// CrewSalaryDetailSheetView와 동일하게 sticky left로 고정하고, 세로 휠을 가로 스크롤로 바꿔준다.
export function RowTableSectionView({ title, fields, rows, showTotalsRow, groupKeyOf, emptyLabel }: RowTableSectionViewProps) {
  const { ref, handleWheel } = useWheelToHorizontalScroll<HTMLDivElement>();

  const frozenFields = fields.filter(f => f.is_frozen);
  const widths = frozenFields.map(f => f.width_hint ?? (f.value_type === 'text' ? DEFAULT_TEXT_WIDTH : DEFAULT_NUMBER_WIDTH));
  const lefts = computeFrozenLefts(widths);
  const frozenTotalWidth = widths.reduce((s, w) => s + w, 0);
  const frozenCount = frozenFields.length;

  const totals = useMemo(() => (showTotalsRow ? computeRowTableTotals(rows) : {}), [rows, showTotalsRow]);

  const groups = useMemo(() => {
    if (!groupKeyOf) return [{ key: '__all__', rowIndexes: rows.map((_, i) => i) }];
    const map = new Map<string, number[]>();
    rows.forEach((_, i) => {
      const key = groupKeyOf(i);
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(i);
    });
    return Array.from(map.entries()).map(([key, rowIndexes]) => ({ key, rowIndexes }));
  }, [rows, groupKeyOf]);

  return (
    <div className="bg-white border rounded-md p-4">
      <div className="text-center font-bold text-sm mb-3">{title}</div>
      {rows.length === 0 ? (
        <div className="text-center py-6 text-sm text-gray-400">{emptyLabel}</div>
      ) : (
        <div ref={ref} onWheel={handleWheel} className="overflow-x-auto no-scrollbar">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                {fields.map((field, i) => {
                  const frozenIdx = frozenFields.indexOf(field);
                  const isFrozen = frozenIdx >= 0;
                  return (
                    <th
                      key={field.field_key}
                      className={`${th}${isFrozen && frozenIdx === frozenCount - 1 ? ` ${frozenEdgeClass}` : ''}`}
                      style={isFrozen ? frozenCellStyle(frozenIdx, lefts, widths) : undefined}
                    >
                      {field.column_label}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {groups.map(group => (
                <Fragment key={group.key}>
                  {group.rowIndexes.map(rowIndex => {
                    const row = rows[rowIndex];
                    return (
                      <tr key={rowIndex}>
                        {row.map((cell, i) => {
                          const frozenIdx = frozenFields.findIndex(f => f.field_key === cell.fieldKey);
                          const isFrozen = frozenIdx >= 0;
                          const cls = cell.valueType === 'number' ? tdRight : (cell.valueType === 'date' ? `${td} text-center` : td);
                          return (
                            <td
                              key={cell.fieldKey}
                              className={`${cls}${isFrozen ? ' bg-white' : ''}${cell.isBold ? ' font-semibold' : ''}${cell.isTotalHighlight ? ' bg-gray-50' : ''}${isFrozen && frozenIdx === frozenCount - 1 ? ` ${frozenEdgeClass}` : ''}`}
                              style={isFrozen ? frozenCellStyle(frozenIdx, lefts, widths) : undefined}
                            >
                              {formatCellValue(cell.value, cell.numberFormat)}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </Fragment>
              ))}
              {showTotalsRow && (
                <tr className={totalRow}>
                  {fields.map((field, i) => {
                    const frozenIdx = frozenFields.indexOf(field);
                    if (i === 0 && frozenCount > 0) {
                      return (
                        <td key={field.field_key} className={`${td} bg-gray-50`} colSpan={frozenCount} style={{ position: 'sticky', left: 0, width: frozenTotalWidth, minWidth: frozenTotalWidth, zIndex: 10 }}>
                          전체 합계
                        </td>
                      );
                    }
                    if (frozenIdx >= 0) return null;
                    const total = totals[field.field_key];
                    return (
                      <td key={field.field_key} className={total != null ? tdRight : td}>
                        {total != null ? formatCellValue(total, field.number_format) : ''}
                      </td>
                    );
                  })}
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

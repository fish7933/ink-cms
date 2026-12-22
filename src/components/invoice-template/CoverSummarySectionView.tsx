import { th, td, tdRight, totalRow, fmt, formatCellValue } from './styles';
import { computeRowTableTotals } from '@/services/invoice-fields/render-section';
import type { InvoiceDocumentField, ResolvedRow } from '@/services/invoice-fields/types';

interface BankAccountLike {
  account_holder: string;
  bank_name: string;
  account_number: string;
}

interface CompanyInfoLike {
  name: string;
  address?: string;
  phone?: string;
  fax?: string;
  email?: string;
}

interface CoverSummarySectionViewProps {
  ownerName: string;
  yearMonth: string;
  docNumber: string;
  companyInfo: CompanyInfoLike | null;
  usdAccount: BankAccountLike | null;
  krwAccount: BankAccountLike | null;
  krwRateToUsd: number | null;
  fields: InvoiceDocumentField[]; // ship_summary 컨텍스트(선명/외화총액/원화총액 등)
  rows: ResolvedRow[];
  shipCount: number;
}

// 표지 섹션 — 레터헤드/문서번호/계좌 정보는 선주마다 바뀌는 "문서 구조"가 아니라 발행 시점의
// 고정 정보라 템플릿 필드로 다루지 않는다(계획서 §2 provider/레지스트리 경계와 같은 선).
// 선박별 금액 목록만 템플릿 필드(ship_summary)로 렌더링한다.
export function CoverSummarySectionView({
  ownerName, yearMonth, docNumber, companyInfo, usdAccount, krwAccount, krwRateToUsd, fields, rows, shipCount,
}: CoverSummarySectionViewProps) {
  const totals = computeRowTableTotals(rows);

  return (
    <div className="bg-white border rounded-md p-6 space-y-4 text-sm">
      <div className="text-center space-y-0.5">
        <div className="text-lg font-bold">{companyInfo?.name || ''}</div>
        <div className="text-xs text-gray-500">{companyInfo?.address || ''}</div>
        <div className="text-xs text-gray-500">
          {[companyInfo?.phone && `Tel: ${companyInfo.phone}`, companyInfo?.fax && `Fax: ${companyInfo.fax}`, companyInfo?.email && `E-mail: ${companyInfo.email}`].filter(Boolean).join('   ')}
        </div>
      </div>

      <div className="space-y-1 text-xs">
        <div><span className="text-gray-500 inline-block w-20">문서번호 :</span><span className="font-semibold">{docNumber}</span></div>
        <div><span className="text-gray-500 inline-block w-20">수      신 :</span><span className="font-semibold">{ownerName}</span></div>
        <div><span className="text-gray-500 inline-block w-20">발      신 :</span><span className="font-semibold">{companyInfo?.name || ''}</span></div>
        <div><span className="text-gray-500 inline-block w-20">제      목 :</span><span className="font-semibold">{yearMonth} 선원 관리비 및 기타 발생 경비 청구</span></div>
      </div>

      <div className="text-xs space-y-1.5">
        <p>1. 귀사의 일익 번창하심을 기원합니다.</p>
        <p>2. {yearMonth} 관리비 청구서를 제출하오니 아래의 계좌로 송금해 주시면 감사하겠습니다.</p>
      </div>

      <div className="overflow-x-auto no-scrollbar">
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <th className={th}>MONTH</th>
              <th className={`${th} text-left`} colSpan={4}>VESSEL</th>
              {fields.filter(f => f.value_type === 'number').map(f => <th key={f.field_key} className={th}>{f.column_label}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, idx) => {
              const nameCell = row.find(c => c.valueType === 'text');
              return (
                <tr key={idx}>
                  <td className={`${td} text-center`}>{idx === 0 ? yearMonth : ''}</td>
                  <td className={`${td} font-semibold`} colSpan={4}>{String(nameCell?.value ?? '')}</td>
                  {row.filter(c => c.valueType === 'number').map(c => (
                    <td key={c.fieldKey} className={tdRight}>{formatCellValue(c.value, c.numberFormat)}</td>
                  ))}
                </tr>
              );
            })}
            <tr className={totalRow}>
              <td className={td}></td>
              <td className={`${td} font-semibold`} colSpan={4}>{`TOTAL AMOUNT (${shipCount} vessels)`}</td>
              {fields.filter(f => f.value_type === 'number').map(f => (
                <td key={f.field_key} className={tdRight}>{formatCellValue(totals[f.field_key] ?? 0, f.number_format)}</td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>

      {krwRateToUsd && (
        <p className="text-[11px] text-gray-400">적용 환율: 1 USD = {fmt(krwRateToUsd)} KRW</p>
      )}

      <div className="grid grid-cols-2 gap-6 pt-2">
        <div>
          <div className="text-xs font-semibold mb-1">&lt; 외화계좌 &gt;</div>
          {usdAccount ? (
            <div className="text-xs text-gray-600 space-y-0.5">
              <div>예금주: {usdAccount.account_holder}</div>
              <div>은행명: {usdAccount.bank_name}</div>
              <div>계좌번호: {usdAccount.account_number}</div>
            </div>
          ) : <div className="text-xs text-gray-400">등록된 계좌 없음</div>}
        </div>
        <div>
          <div className="text-xs font-semibold mb-1">&lt; 원화계좌 &gt;</div>
          {krwAccount ? (
            <div className="text-xs text-gray-600 space-y-0.5">
              <div>예금주: {krwAccount.account_holder}</div>
              <div>은행명: {krwAccount.bank_name}</div>
              <div>계좌번호: {krwAccount.account_number}</div>
            </div>
          ) : <div className="text-xs text-gray-400">등록된 계좌 없음</div>}
        </div>
      </div>

      <div className="text-right text-xs pt-4 space-y-0.5">
        <div>Very truly yours,</div>
        <div className="font-semibold">{companyInfo?.name || ''}</div>
      </div>
    </div>
  );
}

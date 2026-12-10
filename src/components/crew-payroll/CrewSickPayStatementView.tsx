import type { CrewSickPayRecordWithDetails } from '@/types/sick-pay';

const fmt = (n: number) => n.toLocaleString('en-US');

interface Props {
  record: CrewSickPayRecordWithDetails;
  yearMonth: string;
  sickPayAmount: number;
  nationality?: string;
  regularPayslip?: { net_amount: number; period_start_date: string; period_end_date: string; days_served: number; days_in_month: number } | null;
  payoutRate: { currencyCode: string; rate: number; note: string | null } | null;
}

// 상병급여 내역서 — 급여명세서(CrewPayslipDetailView)와 같은 공식 문서 톤(흑백, 굵은 테두리)을
// 쓴다. 하선월(귀국 전까지는 정상 급여, 귀국 다음날부터 상병급여)처럼 같은 달에 정상 급여와
// 상병급여가 같이 지급되는 경우 둘 다 보여주고 합계를 낸다 — 선원에게 보낸 금액의 근거가
// 급여+상병급여 둘로 쪼개져 있어도 한 번에 확인할 수 있게 한다(사용자 요청 2026-12-09).
// 지급 통화는 선주 청구용 원/달러가 아니라 선원 자국 화폐 기준(사용자 확인, 2026-12-09).
export default function CrewSickPayStatementView({ record, yearMonth, sickPayAmount, nationality, regularPayslip, payoutRate }: Props) {
  const totalUsd = sickPayAmount + (regularPayslip?.net_amount || 0);
  return (
    <div style={{ fontFamily: "Pretendard, 'Segoe UI', sans-serif", color: '#000' }}>
      <div style={{ border: '3px double #000', padding: '14px 16px' }}>
        <div style={{ textAlign: 'center', borderBottom: '2px solid #000', paddingBottom: 10, marginBottom: 10 }}>
          <div style={{ fontSize: 16, fontWeight: 700, letterSpacing: 2 }}>SICK PAY STATEMENT</div>
          <div style={{ fontSize: 10, color: '#000', marginTop: 3, letterSpacing: 1 }}>
            OFFICIAL STATEMENT OF WAGES &nbsp;·&nbsp; {yearMonth}
          </div>
        </div>

        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11, marginBottom: 10 }}>
          <tbody>
            {[
              ['Rank', record.rank_code, 'Name', record.crew_name],
              ['Vessel', record.ship_name, 'Nationality', nationality || '-'],
              ['Sign-Off Date', record.disembark_date, 'Return Date', record.return_date || '-'],
              ['Sick Pay Since', record.start_date, 'Case Status', record.status === 'closed' ? `Closed${record.closed_date ? ` (${record.closed_date})` : ''}` : 'Active'],
            ].map((row, i) => (
              <tr key={i}>
                <td style={{ border: '1px solid #000', background: '#e8e8e8', padding: '3px 8px', fontWeight: 600, width: '15%' }}>{row[0]}</td>
                <td style={{ border: '1px solid #000', padding: '3px 8px', fontWeight: 700, width: '35%' }}>{row[1]}</td>
                <td style={{ border: '1px solid #000', background: '#e8e8e8', padding: '3px 8px', fontWeight: 600, width: '15%' }}>{row[2]}</td>
                <td style={{ border: '1px solid #000', padding: '3px 8px', fontWeight: 700, width: '35%' }}>{row[3]}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div style={{ fontSize: 11, fontWeight: 700, margin: '0 0 4px', color: '#000', letterSpacing: 0.5 }}>REMITTANCE BREAKDOWN FOR {yearMonth}</div>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 10.5 }}>
          <thead>
            <tr style={{ background: '#e8e8e8' }}>
              <th style={{ textAlign: 'left', padding: '3px 8px', fontWeight: 700, border: '1px solid #000' }}>Item</th>
              <th style={{ textAlign: 'left', padding: '3px 8px', fontWeight: 700, border: '1px solid #000' }}>Basis</th>
              <th style={{ textAlign: 'right', padding: '3px 8px', fontWeight: 700, border: '1px solid #000' }}>Amount (USD)</th>
            </tr>
          </thead>
          <tbody>
            {regularPayslip && (
              <tr>
                <td style={{ padding: '3px 8px', border: '1px solid #000' }}>Regular Wages (Net Pay)</td>
                <td style={{ padding: '3px 8px', border: '1px solid #000', fontSize: 9.5 }}>
                  Onboard {regularPayslip.period_start_date} ~ {regularPayslip.period_end_date} ({regularPayslip.days_served}/{regularPayslip.days_in_month} days)
                </td>
                <td style={{ padding: '3px 8px', border: '1px solid #000', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{fmt(regularPayslip.net_amount)}</td>
              </tr>
            )}
            <tr>
              <td style={{ padding: '3px 8px', border: '1px solid #000' }}>Sick Pay</td>
              <td style={{ padding: '3px 8px', border: '1px solid #000', fontSize: 9.5 }}>
                Monthly basis {fmt(record.monthly_amount)} {record.currency}, effective from {record.start_date}
              </td>
              <td style={{ padding: '3px 8px', border: '1px solid #000', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{fmt(sickPayAmount)}</td>
            </tr>
          </tbody>
        </table>

        <div style={{ marginTop: 8, border: '2px solid #000', background: '#e8e8e8', padding: '8px 12px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontWeight: 700, fontSize: 12, letterSpacing: 0.5 }}>TOTAL REMITTED</span>
            <span style={{ fontWeight: 700, fontSize: 14, fontVariantNumeric: 'tabular-nums' }}>{fmt(totalUsd)} {record.currency}</span>
          </div>
          {payoutRate && (
            <div style={{ marginTop: 3, paddingTop: 3, borderTop: '1px solid #000', fontSize: 10.5 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>Actual Payout ({payoutRate.currencyCode}) @ {fmt(payoutRate.rate)} {payoutRate.currencyCode}/USD</span>
                <span style={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{fmt(Math.round(totalUsd * payoutRate.rate))} {payoutRate.currencyCode}</span>
              </div>
              {payoutRate.note && <div style={{ fontSize: 9, color: '#333', marginTop: 1 }}>Rate basis: {payoutRate.note}</div>}
            </div>
          )}
        </div>

        <div style={{ marginTop: 10, fontSize: 9.5, color: '#000', lineHeight: 1.55, border: '1px solid #000', padding: '6px 12px' }}>
          <div style={{ fontWeight: 700, color: '#000', marginBottom: 1 }}>Calculation Notes</div>
          <div>Pay up to the return date ({record.return_date || record.disembark_date}) is settled through the regular payslip (if applicable). Sick pay is claimed separately from the day after the return date, at the case&apos;s monthly basis rate, pro-rated for the start/close month.</div>
        </div>

        {record.memo && (
          <div style={{ marginTop: 8, fontSize: 10.5, color: '#000' }}><span style={{ fontWeight: 600 }}>Remarks</span>&nbsp;&nbsp;{record.memo}</div>
        )}

        <div style={{ marginTop: 28, display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', fontSize: 10.5 }}>
          <div style={{ textAlign: 'center', border: '1px solid #000', width: 88, height: 70, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#333', fontSize: 9 }}>
            Company Seal
          </div>
          <div style={{ display: 'flex', gap: 32 }}>
            <div style={{ textAlign: 'center' }}>
              <div style={{ borderBottom: '1px solid #000', width: 160, height: 22 }} />
              <div style={{ color: '#000', marginTop: 3 }}>Crew Signature</div>
            </div>
            <div style={{ textAlign: 'center' }}>
              <div style={{ borderBottom: '1px solid #000', width: 100, height: 22 }} />
              <div style={{ color: '#000', marginTop: 3 }}>Date</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

import { useState, useEffect } from 'react';
import { useParams } from 'react-router-dom';
import { getCurrentUser } from '@/lib/store';
import { sickPayService } from '@/services/sick-pay.service';
import { crewPayrollService } from '@/services/crew-payroll.service';
import { exchangeRateService, crewPayrollExchangeRateService } from '@/services/exchange-rate.service';
import { getCompanyInfo, type CompanyInfo } from '@/services/company-info.service';
import { supabase } from '@/lib/supabase';
import CrewSickPayStatementView from '@/components/crew-payroll/CrewSickPayStatementView';
import type { CrewSickPayRecordWithDetails } from '@/types/sick-pay';

interface LoadedData {
  record: CrewSickPayRecordWithDetails;
  sickPayAmount: number;
  nationality?: string;
  regularPayslip: { net_amount: number; period_start_date: string; period_end_date: string; days_served: number; days_in_month: number } | null;
  payoutRate: { currencyCode: string; rate: number; note: string | null } | null;
}

// 상병급여 내역서 인쇄 페이지 — 사이드바/헤더 없이 순수 문서만 렌더링(App.tsx 최상위 라우트,
// Layout 우회). 하선월처럼 같은 달에 정상 급여(급여명세서)와 상병급여가 같이 지급되는
// 경우를 놓치지 않도록, 같은 달의 정상 급여명세서가 있으면 같이 찾아서 합산해 보여준다.
export default function CrewSickPayStatementPrintPage() {
  const { recordId, yearMonth } = useParams<{ recordId: string; yearMonth: string }>();
  const [loading, setLoading] = useState(true);
  const [unauthorized, setUnauthorized] = useState(false);
  const [data, setData] = useState<LoadedData | null>(null);
  const [company, setCompany] = useState<CompanyInfo | null>(null);

  useEffect(() => {
    const load = async () => {
      if (!recordId || !yearMonth) return;
      const user = await getCurrentUser();
      if (!user) { setUnauthorized(true); setLoading(false); return; }

      const [record, companyInfo] = await Promise.all([
        sickPayService.getRecordById(recordId),
        getCompanyInfo().catch(() => null),
      ]);
      if (!record) { setLoading(false); return; }

      const [entries, history, crewRow] = await Promise.all([
        sickPayService.getMonthlyEntriesForRecord(record),
        crewPayrollService.getCrewPayrollHistory(record.crew_member_id),
        supabase.from('crew_members').select('nationality').eq('id', record.crew_member_id).maybeSingle(),
      ]);
      const sickPayAmount = entries.find(e => e.year_month === yearMonth)?.amount || 0;
      const regularPayslipRow = history.find(h => h.year_month === yearMonth);
      const regularPayslip = regularPayslipRow
        ? {
            net_amount: regularPayslipRow.net_amount,
            period_start_date: regularPayslipRow.period_start_date,
            period_end_date: regularPayslipRow.period_end_date,
            days_served: regularPayslipRow.days_served,
            days_in_month: regularPayslipRow.days_in_month,
          }
        : null;

      // 지급 통화는 선주 청구용 원/달러가 아니라 선원 자국 화폐 기준(사용자 확인, 2026-12-09).
      const nationality = crewRow.data?.nationality;
      let payoutRate: LoadedData['payoutRate'] = null;
      if (nationality) {
        const currency = await exchangeRateService.getCurrencyForNationality(nationality);
        if (currency) {
          const rateInfo = await crewPayrollExchangeRateService.getLatestRateWithNote(currency.currency_code, yearMonth);
          if (rateInfo) payoutRate = { currencyCode: currency.currency_code, rate: rateInfo.rate_to_usd, note: rateInfo.rate_basis_note };
        }
      }

      setData({ record, sickPayAmount, nationality, regularPayslip, payoutRate });
      setCompany(companyInfo);
      setLoading(false);
      document.title = `${record.crew_name}_SickPay_${yearMonth}`;
    };
    load();
  }, [recordId, yearMonth]);

  if (loading) return <div style={{ padding: 40, fontSize: 14, color: '#666' }}>Loading...</div>;
  if (unauthorized) return <div style={{ padding: 40, fontSize: 14, color: '#666' }}>Login required.</div>;
  if (!data || !yearMonth) return <div style={{ padding: 40, fontSize: 14, color: '#666' }}>Sick pay record not found.</div>;

  return (
    <div className="print-page-wrapper" style={{ padding: '28px 36px 48px' }}>
      <style>{`
        @media print {
          .print-actions { display: none !important; }
          .print-page-wrapper { padding: 0 !important; }
          body { margin: 0; }
          @page { size: A4 portrait; margin: 9mm 11mm; }
          * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        }
      `}</style>

      <div className="print-actions" style={{ marginBottom: 20, display: 'flex', justifyContent: 'flex-end' }}>
        <button
          onClick={() => window.print()}
          style={{ padding: '7px 14px', background: '#fff', color: '#333', border: '1px solid #999', borderRadius: 4, fontSize: 12.5, cursor: 'pointer' }}
        >
          Print / Save PDF
        </button>
      </div>

      <div style={{ maxWidth: 700, margin: '0 auto', fontFamily: "Pretendard, 'Segoe UI', sans-serif", color: '#000' }}>
        {company && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
            {company.logo_url && <img src={company.logo_url} alt="" style={{ height: 28 }} />}
            <div>
              <div style={{ fontSize: 12.5, fontWeight: 700, color: '#000' }}>{company.name}</div>
              <div style={{ fontSize: 9.5, color: '#000', marginTop: 1 }}>
                {[company.address, company.phone && `Tel. ${company.phone}`].filter(Boolean).join('  ·  ')}
              </div>
            </div>
          </div>
        )}

        <CrewSickPayStatementView
          record={data.record}
          yearMonth={yearMonth}
          sickPayAmount={data.sickPayAmount}
          nationality={data.nationality}
          regularPayslip={data.regularPayslip}
          payoutRate={data.payoutRate}
        />

        <div style={{ textAlign: 'center', marginTop: 14, fontSize: 10, color: '#000' }}>
          {company?.name || ''}
        </div>
      </div>
    </div>
  );
}

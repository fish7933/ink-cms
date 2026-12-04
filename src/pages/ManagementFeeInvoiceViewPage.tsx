import { useState, useEffect, Fragment } from 'react';
import { useParams } from 'react-router-dom';
import { FileSpreadsheet, FileText, Calculator } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { useToast } from '@/hooks/use-toast';
import { useTabContext } from '@/contexts/TabContext';
import { getCompanyInfo } from '@/services/company-info.service';
import { getBankAccounts } from '@/services/accounting-bank-account.service';
import { managementFeeInvoiceService, type ManagementFeeInvoiceData, type ManagementFeeInvoiceSettings } from '@/services/management-fee-invoice.service';
import type { ManagementFeeLedgerActualCostEntry } from '@/services/management-fee-calc.service';
import { exportManagementFeeInvoiceToExcel, DETAIL_GROUPS } from '@/utils/management-fee-invoice-export';
import { buildActualCostEntriesByShip } from '@/pages/ManagementFeeInvoicePage';
import type { BankAccountWithBalance } from '@/types/accounting';
import type { CompanyInfo } from '@/services/company-info.service';
import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import en from '@/i18n/locales/pages/ManagementFeeInvoiceViewPage/en.json';
i18n.addResourceBundle('en', 'ManagementFeeInvoiceViewPage', en, true, true);

const fmt = (n: number) => n.toLocaleString('en-US');
const fmt2 = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// 청구서 목록에서 청구서를 클릭하면 오는 화면 — 실제 발행되는 엑셀 청구서(표지/비용상세내역/
// 승하선 비용상세 3개 시트)와 최대한 동일한 내용을 앱 안에서 바로 확인할 수 있게 한다.
// 저장·인쇄가 필요하면 "엑셀 다운로드" 버튼으로 실제 엑셀 파일을 받는다.
export default function ManagementFeeInvoiceViewPage() {
  const { t } = useTranslation('ManagementFeeInvoiceViewPage');
  const { ownerId, yearMonth } = useParams<{ ownerId: string; yearMonth: string }>();
  const { toast } = useToast();
  const { openNewTab } = useTabContext();

  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState<ManagementFeeInvoiceSettings | null>(null);
  const [data, setData] = useState<ManagementFeeInvoiceData | null>(null);
  const [companyInfo, setCompanyInfo] = useState<CompanyInfo | null>(null);
  const [bankAccounts, setBankAccounts] = useState<BankAccountWithBalance[]>([]);
  const [actualCostEntriesByShip, setActualCostEntriesByShip] = useState<Record<string, ManagementFeeLedgerActualCostEntry[]>>({});
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    if (!ownerId || !yearMonth) return;
    (async () => {
      setLoading(true);
      try {
        const [s, d, info, accounts] = await Promise.all([
          managementFeeInvoiceService.getInvoiceSettings(ownerId, yearMonth),
          managementFeeInvoiceService.getInvoiceData(ownerId, yearMonth),
          getCompanyInfo(),
          getBankAccounts(),
        ]);
        setSettings(s);
        setData(d);
        setCompanyInfo(info);
        setBankAccounts(accounts);
        if (d) setActualCostEntriesByShip(await buildActualCostEntriesByShip(d));
      } finally {
        setLoading(false);
      }
    })();
  }, [ownerId, yearMonth]);

  const handleExport = async () => {
    if (!data || !settings) return;
    if (!data.krw_rate_to_usd) { toast({ title: t('환율 관리에서 이 달의 KRW 환율을 먼저 입력하세요.'), variant: 'destructive' }); return; }
    setExporting(true);
    try {
      const usdAccount = bankAccounts.find(a => a.id === settings.usd_bank_account_id) || null;
      const krwAccount = bankAccounts.find(a => a.id === settings.krw_bank_account_id) || null;
      await exportManagementFeeInvoiceToExcel({
        data,
        docNumber: settings.doc_number,
        exchangeRate: data.krw_rate_to_usd,
        usdBankAccount: usdAccount,
        krwBankAccount: krwAccount,
        companyInfo: companyInfo || { name: '' },
        actualCostEntriesByShip,
      });
      await managementFeeInvoiceService.markIssued(settings.id, data.krw_rate_to_usd);
      const refreshed = await managementFeeInvoiceService.getInvoiceSettings(ownerId!, yearMonth!);
      setSettings(refreshed);
      toast({ title: t('엑셀 다운로드 완료') });
    } finally {
      setExporting(false);
    }
  };

  if (loading) {
    return <div className="flex items-center justify-center h-64"><p className="text-sm text-gray-500">{t('불러오는 중...')}</p></div>;
  }

  if (!data || !ownerId || !yearMonth) {
    return <div className="max-w-4xl mx-auto px-4 py-8"><p className="text-sm text-gray-500 text-center">{t('청구서를 찾을 수 없습니다.')}</p></div>;
  }

  const usdAccount = bankAccounts.find(a => a.id === settings?.usd_bank_account_id) || null;
  const krwAccount = bankAccounts.find(a => a.id === settings?.krw_bank_account_id) || null;

  return (
    <div className="max-w-6xl mx-auto px-3 sm:px-4 lg:px-6 py-4 space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h1 className="text-xl font-bold flex items-center gap-2">
            <FileText className="w-5 h-5 text-muted-foreground" />
            {data.owner_name} — {t('{{yearMonth}} 관리비 청구서', { yearMonth: data.year_month })}
          </h1>
          <div className="flex items-center gap-2 mt-1">
            {settings && (
              <>
                <span className="text-xs text-gray-500 font-mono">{settings.doc_number}</span>
                <Badge variant={settings.status === 'issued' ? 'default' : 'secondary'} className="text-xs">
                  {settings.status === 'issued' ? t('발행됨') : t('임시저장')}
                </Badge>
              </>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="sm" variant="outline" className="gap-1.5 h-8"
            onClick={() => openNewTab(`/management-fee-calculation?owner=${ownerId}&month=${yearMonth}`, t('관리비 계산: {{owner}} {{month}}', { owner: data.owner_name, month: yearMonth }), true)}
          >
            <Calculator className="h-4 w-4" />{t('관리비 계산 보기')}
          </Button>
          <Button size="sm" className="gap-1.5 h-8" onClick={handleExport} disabled={exporting || !data.krw_rate_to_usd}>
            <FileSpreadsheet className="h-4 w-4" />{exporting ? t('생성 중...') : t('엑셀 다운로드')}
          </Button>
        </div>
      </div>

      {!data.krw_rate_to_usd && (
        <Alert variant="destructive">
          <AlertDescription className="text-xs">{t('이 달의 KRW 환율이 환율 관리에 등록되어 있지 않아 엑셀 다운로드를 할 수 없습니다.')}</AlertDescription>
        </Alert>
      )}
      {data.ships_missing_calc.length > 0 && (
        <Alert variant="destructive">
          <AlertDescription className="text-xs">
            {t('아직 관리비 계산이 안 된 선박 {{count}}척은 0원으로 표시됩니다: {{ships}}', { count: data.ships_missing_calc.length, ships: data.ships_missing_calc.map(s => s.ship_name).join(', ') })}
          </AlertDescription>
        </Alert>
      )}

      <Tabs defaultValue="cover">
        <TabsList className="h-9">
          <TabsTrigger value="cover" className="text-xs">{t('표지')}</TabsTrigger>
          <TabsTrigger value="salary" className="text-xs">{t('선원 급여')}</TabsTrigger>
          <TabsTrigger value="detail" className="text-xs">{t('비용상세내역')}</TabsTrigger>
          <TabsTrigger value="actualcost" className="text-xs">{t('승하선 비용상세')}</TabsTrigger>
        </TabsList>

        <TabsContent value="cover" className="mt-3">
          <CoverSheetView data={data} docNumber={settings?.doc_number || '-'} companyInfo={companyInfo} usdAccount={usdAccount} krwAccount={krwAccount} />
        </TabsContent>
        <TabsContent value="salary" className="mt-3">
          <CrewSalarySheetView data={data} />
        </TabsContent>
        <TabsContent value="detail" className="mt-3">
          <DetailSheetView data={data} />
        </TabsContent>
        <TabsContent value="actualcost" className="mt-3">
          <ActualCostSheetView data={data} actualCostEntriesByShip={actualCostEntriesByShip} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

const th = 'text-xs font-semibold text-gray-700 bg-gray-100 border border-gray-200 px-2 py-1.5 text-center';
const td = 'text-xs border border-gray-200 px-2 py-1.5';
const tdRight = `${td} text-right font-mono`;
const totalRow = 'bg-gray-50 font-semibold';

function CoverSheetView({
  data, docNumber, companyInfo, usdAccount, krwAccount,
}: {
  data: ManagementFeeInvoiceData;
  docNumber: string;
  companyInfo: CompanyInfo | null;
  usdAccount: BankAccountWithBalance | null;
  krwAccount: BankAccountWithBalance | null;
}) {
  const { t } = useTranslation('ManagementFeeInvoiceViewPage');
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
        <div><span className="text-gray-500 inline-block w-20">{t('문서번호 :')}</span><span className="font-semibold">{docNumber}</span></div>
        <div><span className="text-gray-500 inline-block w-20">{t('수      신 :')}</span><span className="font-semibold">{data.owner_name}</span></div>
        <div><span className="text-gray-500 inline-block w-20">{t('발      신 :')}</span><span className="font-semibold">{companyInfo?.name || ''}</span></div>
        <div><span className="text-gray-500 inline-block w-20">{t('제      목 :')}</span><span className="font-semibold">{t('{{yearMonth}} 선원 관리비 및 기타 발생 경비 청구', { yearMonth: data.year_month })}</span></div>
      </div>

      <div className="text-xs space-y-1.5">
        <p>{t('1. 귀사의 일익 번창하심을 기원합니다.')}</p>
        <p>{t('2. {{yearMonth}} 관리비 청구서를 제출하오니 아래의 계좌로 송금해 주시면 감사하겠습니다.', { yearMonth: data.year_month })}</p>
      </div>

      <div className="overflow-x-auto no-scrollbar">
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <th className={th}>MONTH</th>
              <th className={`${th} text-left`} colSpan={4}>VESSEL</th>
              <th className={th}>{t('외화청구 상세내역')}</th>
              <th className={th}>{t('원화청구 상세내역')}</th>
            </tr>
          </thead>
          <tbody>
            {data.ships.map((s, idx) => (
              <tr key={s.ship_id}>
                <td className={`${td} text-center`}>{idx === 0 ? data.year_month : ''}</td>
                <td className={`${td} font-semibold`} colSpan={4}>{s.ship_name}</td>
                <td className={tdRight}>{fmt2(s.usd_total)}</td>
                <td className={tdRight}>{fmt(s.krw_total)}</td>
              </tr>
            ))}
            <tr className={totalRow}>
              <td className={td}></td>
              <td className={`${td} font-semibold`} colSpan={4}>{`TOTAL AMOUNT (${data.ships.length} vessels)`}</td>
              <td className={tdRight}>{fmt2(data.grand_total_usd)}</td>
              <td className={tdRight}>{fmt(data.grand_total_krw)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      {data.krw_rate_to_usd && (
        <p className="text-[11px] text-gray-400">{t('적용 환율: 1 USD = {{rate}} KRW', { rate: fmt(data.krw_rate_to_usd) })}</p>
      )}

      <div className="grid grid-cols-2 gap-6 pt-2">
        <div>
          <div className="text-xs font-semibold mb-1">{t('< 외화계좌 >')}</div>
          {usdAccount ? (
            <div className="text-xs text-gray-600 space-y-0.5">
              <div>{t('예금주:')} {usdAccount.account_holder}</div>
              <div>{t('은행명:')} {usdAccount.bank_name}</div>
              <div>{t('계좌번호:')} {usdAccount.account_number}</div>
            </div>
          ) : <div className="text-xs text-gray-400">{t('등록된 계좌 없음')}</div>}
        </div>
        <div>
          <div className="text-xs font-semibold mb-1">{t('< 원화계좌 >')}</div>
          {krwAccount ? (
            <div className="text-xs text-gray-600 space-y-0.5">
              <div>{t('예금주:')} {krwAccount.account_holder}</div>
              <div>{t('은행명:')} {krwAccount.bank_name}</div>
              <div>{t('계좌번호:')} {krwAccount.account_number}</div>
            </div>
          ) : <div className="text-xs text-gray-400">{t('등록된 계좌 없음')}</div>}
        </div>
      </div>

      <div className="text-right text-xs pt-4 space-y-0.5">
        <div>Very truly yours,</div>
        <div className="font-semibold">{companyInfo?.name || ''}</div>
      </div>
    </div>
  );
}

// "선원 급여" 탭(사용자 요청 2026-12-04) — "비용상세내역"에는 선박당 급여 총액이 한 줄로만
// 나와 선원별 내역을 알 수 없으므로, 그 앞에 선원 1명당 1행으로 급여/상병수당/재고용수당을
// 보여주는 탭을 추가한다. 선박별로 소계를 두고 맨 아래 전체 합계도 둔다.
function CrewSalarySheetView({ data }: { data: ManagementFeeInvoiceData }) {
  const { t } = useTranslation('ManagementFeeInvoiceViewPage');
  const shipsWithCrew = data.ships.filter(s => s.crew_salary_rows.length > 0);
  const grandGross = data.ships.reduce((s, sh) => s + sh.payroll_gross_minus_obp, 0);
  const grandSickPay = data.ships.reduce((s, sh) => s + sh.sick_pay_total, 0);
  const grandReemployment = data.ships.reduce((s, sh) => s + sh.reemployment_allowance_total, 0);
  const grandTotal = grandGross + grandSickPay + grandReemployment;

  return (
    <div className="bg-white border rounded-md p-4">
      <div className="text-center font-bold text-sm mb-3">{t('선원 급여 내역서')}</div>
      {shipsWithCrew.length === 0 ? (
        <div className="text-center py-6 text-sm text-gray-400">{t('급여 내역이 없습니다.')}</div>
      ) : (
        <div className="overflow-x-auto no-scrollbar">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className={th}>{t('선박')}</th>
                <th className={th}>{t('이름')}</th>
                <th className={th}>{t('직급')}</th>
                <th className={th}>{t('선원급여(USD)')}</th>
                <th className={th}>{t('상병수당(USD)')}</th>
                <th className={th}>{t('재고용수당(USD)')}</th>
                <th className={`${th} bg-gray-200`}>{t('합계(USD)')}</th>
              </tr>
            </thead>
            <tbody>
              {shipsWithCrew.map(ship => (
                <Fragment key={ship.ship_id}>
                  {ship.crew_salary_rows.map((r, i) => (
                    <tr key={`${ship.ship_id}::${r.crew_member_id}`}>
                      <td className={td}>{i === 0 ? ship.ship_name : ''}</td>
                      <td className={td}>{r.crew_name}</td>
                      <td className={td}>{r.rank_name}</td>
                      <td className={tdRight}>{fmt2(r.gross)}</td>
                      <td className={tdRight}>{fmt2(r.sick_pay)}</td>
                      <td className={tdRight}>{fmt2(r.reemployment)}</td>
                      <td className={`${tdRight} font-semibold`}>{fmt2(r.total)}</td>
                    </tr>
                  ))}
                  <tr key={`${ship.ship_id}::subtotal`} className={totalRow}>
                    <td className={td} colSpan={3}>{t('{{ship}} 소계', { ship: ship.ship_name })}</td>
                    <td className={tdRight}>{fmt2(ship.payroll_gross_minus_obp)}</td>
                    <td className={tdRight}>{fmt2(ship.sick_pay_total)}</td>
                    <td className={tdRight}>{fmt2(ship.reemployment_allowance_total)}</td>
                    <td className={tdRight}>{fmt2(ship.payroll_gross_minus_obp + ship.sick_pay_total + ship.reemployment_allowance_total)}</td>
                  </tr>
                </Fragment>
              ))}
              <tr className={totalRow}>
                <td className={td} colSpan={3}>{t('전체 합계')}</td>
                <td className={tdRight}>{fmt2(grandGross)}</td>
                <td className={tdRight}>{fmt2(grandSickPay)}</td>
                <td className={tdRight}>{fmt2(grandReemployment)}</td>
                <td className={tdRight}>{fmt2(grandTotal)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function DetailSheetView({ data }: { data: ManagementFeeInvoiceData }) {
  const { t } = useTranslation('ManagementFeeInvoiceViewPage');
  return (
    <div className="bg-white border rounded-md p-4">
      <div className="text-center font-bold text-sm mb-3">{t('비용 상세 내역서')}</div>
      <div className="overflow-x-auto no-scrollbar">
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <th className={th}></th>
              <th className={th}></th>
              {data.ships.map(s => <th key={s.ship_id} className={th}>{s.ship_name}</th>)}
              <th className={`${th} bg-gray-200`}>TOTAL</th>
            </tr>
          </thead>
          <tbody>
            {DETAIL_GROUPS.map(group => group.rows.map((row, ri) => {
              const values = data.ships.map(s => row.getValue(s));
              const total = values.reduce((s, v) => s + v, 0);
              return (
                <tr key={`${group.label}::${row.label}`}>
                  <td className={`${td} font-semibold`}>{ri === 0 ? group.label : ''}</td>
                  <td className={td}>{row.label}</td>
                  {values.map((v, i) => <td key={i} className={tdRight}>{fmt2(v)}</td>)}
                  <td className={`${tdRight} ${totalRow}`}>{fmt2(total)}</td>
                </tr>
              );
            }))}
            <tr className={totalRow}>
              <td className={td} colSpan={2}>{t('외화 총액')}</td>
              {data.ships.map(s => <td key={s.ship_id} className={tdRight}>{fmt2(s.usd_total)}</td>)}
              <td className={tdRight}>{fmt2(data.grand_total_usd)}</td>
            </tr>
            <tr className={totalRow}>
              <td className={td} colSpan={2}>{t('원화 총액')}</td>
              {data.ships.map(s => <td key={s.ship_id} className={tdRight}>{fmt(s.krw_total)}</td>)}
              <td className={tdRight}>{fmt(data.grand_total_krw)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ActualCostSheetView({
  data, actualCostEntriesByShip,
}: {
  data: ManagementFeeInvoiceData;
  actualCostEntriesByShip: Record<string, ManagementFeeLedgerActualCostEntry[]>;
}) {
  const { t } = useTranslation('ManagementFeeInvoiceViewPage');
  const headerLabels = [t('선박'), t('비용'), t('화폐단위'), t('개별 금액'), t('개수/인원'), t('금액(USD)'), t('비고')];
  const rows = data.ships.flatMap(ship => (actualCostEntriesByShip[ship.ship_id] || []).map(e => ({ ship, e })));

  return (
    <div className="bg-white border rounded-md p-4">
      <div className="text-center font-bold text-sm mb-3">{t('승/하선 비용내역서')}</div>
      {rows.length === 0 ? (
        <div className="text-center py-6 text-sm text-gray-400">{t('실비 기록이 없습니다.')}</div>
      ) : (
        <div className="overflow-x-auto no-scrollbar">
          <table className="w-full border-collapse">
            <thead>
              <tr>{headerLabels.map(label => <th key={label} className={th}>{label}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map(({ ship, e }, idx) => (
                <tr key={`${ship.ship_id}::${idx}`}>
                  <td className={td}>{ship.ship_name}</td>
                  <td className={td}>{e.fee_item_name}</td>
                  <td className={`${td} text-center`}>{e.currency}</td>
                  <td className={tdRight}>{e.unit_price != null ? fmt(e.unit_price) : ''}</td>
                  <td className={`${td} text-center`}>{e.quantity ?? ''}</td>
                  <td className={`${tdRight} font-semibold`}>{fmt2(e.amount_usd)}</td>
                  <td className={td}>{e.remark || ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

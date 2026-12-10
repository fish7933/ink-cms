import { useState, useEffect } from 'react';
import { Landmark, Save } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableHeader, TableBody, TableHead, TableRow, TableCell } from '@/components/ui/table';
import { useToast } from '@/hooks/use-toast';
import { crewPayrollExchangeRateService } from '@/services/exchange-rate.service';
import type { RequiredCurrency } from '@/services/exchange-rate.service';
import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import en from '@/i18n/locales/pages/CrewPayrollExchangeRateManagementPage/en.json';
i18n.addResourceBundle('en', 'CrewPayrollExchangeRateManagementPage', en, true, true);

const currentYearMonth = () => new Date().toISOString().slice(0, 7);

// 선원 급여 실지급액 환산용 환율 관리 — 선주 청구서 환율(ExchangeRateManagementPage)과는
// 완전히 분리된 화면/테이블이다(사용자 지시, 2026-12-10 — "선원 급여 환율과 청구 환율은
// 구분되어야 한다"). 여기서 입력한 값이 선원 급여명세서/상병급여 내역서의 실지급액 환산에 쓰인다.
export default function CrewPayrollExchangeRateManagementPage() {
  const { toast } = useToast();
  const { t } = useTranslation('CrewPayrollExchangeRateManagementPage');
  const [yearMonth, setYearMonth] = useState(currentYearMonth());
  const [currencies, setCurrencies] = useState<RequiredCurrency[]>([]);
  const [rates, setRates] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      try {
        const [required, saved, savedNotes] = await Promise.all([
          crewPayrollExchangeRateService.getRequiredCurrenciesForMonth(yearMonth),
          crewPayrollExchangeRateService.getExchangeRates(yearMonth),
          crewPayrollExchangeRateService.getExchangeRateNotes(yearMonth),
        ]);
        setCurrencies(required);
        const initial: Record<string, string> = {};
        for (const c of required) {
          initial[c.currency_code] = saved[c.currency_code] != null ? String(saved[c.currency_code]) : '';
        }
        setRates(initial);
        setNotes(savedNotes);
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [yearMonth]);

  const handleSave = async () => {
    const toSave = currencies
      .map(c => ({ currency_code: c.currency_code, rate_to_usd: parseFloat(rates[c.currency_code]), rate_basis_note: notes[c.currency_code]?.trim() || undefined }))
      .filter(r => !isNaN(r.rate_to_usd) && r.rate_to_usd > 0);
    if (toSave.length === 0) { toast({ title: t('입력된 환율이 없습니다.'), variant: 'destructive' }); return; }
    setSaving(true);
    try {
      const success = await crewPayrollExchangeRateService.saveExchangeRates(yearMonth, toSave);
      if (success) toast({ title: t('저장 완료') });
      else toast({ title: t('저장 실패'), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto px-4 py-4 space-y-4">
      <div>
        <h1 className="text-xl font-bold flex items-center gap-2"><Landmark className="w-5 h-5 text-muted-foreground" />{t('선원 급여 환율 관리')}</h1>
        <p className="text-xs text-muted-foreground mt-1">
          {t('청구서 환율(청구 관리 > 환율 관리)과는 별개의 환율입니다. 그 달 승선 중인 선원의 국적을 기준으로 필요한 통화를 자동으로 보여줍니다. 매월 한 번 입력해두면 선원 급여명세서/상병급여 내역서의 실지급액 환산에 자동으로 적용됩니다.')}
        </p>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <CardTitle className="text-base">{t('월별 환율 (1 USD 당)')}</CardTitle>
            <Input type="month" value={yearMonth} onChange={e => setYearMonth(e.target.value)} className="h-9 text-sm w-40" />
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="text-center py-8 text-sm text-gray-400">{t('불러오는 중...')}</div>
          ) : currencies.length === 0 ? (
            <div className="text-center py-8 text-sm text-gray-400">{t('이 달에 승선 중인 선원이 없거나 국적 정보가 없어 필요한 통화가 없습니다.')}</div>
          ) : (
            <div className="space-y-3">
              <div className="rounded-md border overflow-hidden">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="text-xs">{t('통화')}</TableHead>
                      <TableHead className="text-xs text-right w-36">{t('환율 (1 USD = ?)')}</TableHead>
                      <TableHead className="text-xs">{t('비고 (환율 기준)')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {currencies.map(c => (
                      <TableRow key={c.currency_code}>
                        <TableCell className="text-sm font-medium">{c.label}</TableCell>
                        <TableCell className="text-right">
                          <Input
                            type="number" min={0} step="0.0001"
                            value={rates[c.currency_code] || ''}
                            onChange={e => setRates(prev => ({ ...prev, [c.currency_code]: e.target.value }))}
                            className="h-8 text-sm w-32 ml-auto text-right"
                            placeholder={t('예: 1330')}
                          />
                        </TableCell>
                        <TableCell>
                          <Input
                            value={notes[c.currency_code] || ''}
                            onChange={e => setNotes(prev => ({ ...prev, [c.currency_code]: e.target.value }))}
                            className="h-8 text-sm"
                            placeholder={t('예: 12/5 KEB하나은행 최초고시 매매기준율')}
                          />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <div className="flex justify-end">
                <Button size="sm" className="gap-1.5" onClick={handleSave} disabled={saving}>
                  <Save className="h-4 w-4" />{saving ? t('저장 중...') : t('저장')}
                </Button>
              </div>
              <p className="text-xs text-gray-400">
                {t('이 달에 값을 입력하지 않은 통화는 급여명세서 작성 시 가장 최근에 입력된 이전 달 환율을 대신 사용합니다. 그마저도 없으면 실지급액이 표시되지 않습니다.')}
              </p>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

import { supabase } from '@/lib/supabase';
import { getCurrentUser } from '@/lib/store';

function monthRange(yearMonth: string): { start: string; end: string } {
  const [y, m] = yearMonth.split('-').map(Number);
  const end = new Date(y, m, 0).getDate();
  return { start: `${yearMonth}-01`, end: `${yearMonth}-${String(end).padStart(2, '0')}` };
}

export interface RequiredCurrency {
  currency_code: string;
  label: string; // 예: "인도네시아 (IDR)", "원화 (KRW)"
}

export interface ManagementFeeExchangeRate {
  id: string;
  year_month: string;
  currency_code: string;
  rate_to_usd: number;
  rate_basis_note?: string | null; // 이 환율이 어떤 기준인지(예: "12/5 KEB하나 최초고시 매매기준율")
  created_by?: string;
  created_at: string;
  updated_at: string;
}

// 그 달 승선 중인 선원의 국적으로 필요한 통화를 산출한다(청구/급여 환율 화면에서 공통으로 쓰는
// 기반 로직 — KRW 강제 포함 여부만 호출부에서 다르게 결정한다).
async function getOnboardCrewCurrencies(yearMonth: string): Promise<RequiredCurrency[]> {
  const { start, end } = monthRange(yearMonth);
  const { data: records } = await supabase
    .from('crew_embarkation_records')
    .select('crew_member_id')
    .lte('embark_date', end)
    .or(`disembark_date.is.null,disembark_date.gte.${start}`);
  const crewMemberIds = [...new Set((records || []).map(r => r.crew_member_id))];

  const { data: crewMembers } = crewMemberIds.length > 0
    ? await supabase.from('crew_members').select('nationality').in('id', crewMemberIds)
    : { data: [] as { nationality?: string }[] };
  const nationalityCodes = [...new Set((crewMembers || []).map(c => c.nationality).filter((v): v is string => !!v))];

  const { data: nationalities } = nationalityCodes.length > 0
    ? await supabase.from('nationalities').select('country_code, country_name_ko, currency_code').in('country_code', nationalityCodes)
    : { data: [] as { country_code: string; country_name_ko: string; currency_code: string | null }[] };

  const result = new Map<string, RequiredCurrency>();
  for (const n of nationalities || []) {
    if (!n.currency_code || result.has(n.currency_code)) continue;
    result.set(n.currency_code, { currency_code: n.currency_code, label: `${n.country_name_ko} (${n.currency_code})` });
  }
  return [...result.values()];
}

export const exchangeRateService = {
  // 그 달 승선 중인 선원의 국적으로 필요한 통화를 자동 산출한다. KRW는 모든 청구서의
  // 원화 환산에 쓰이므로 국적과 무관하게 항상 포함한다.
  async getRequiredCurrenciesForMonth(yearMonth: string): Promise<RequiredCurrency[]> {
    const currencies = await getOnboardCrewCurrencies(yearMonth);
    return [{ currency_code: 'KRW', label: '원화 (KRW)' }, ...currencies.filter(c => c.currency_code !== 'KRW')];
  },

  async getExchangeRates(yearMonth: string): Promise<Record<string, number>> {
    const { data, error } = await supabase
      .from('management_fee_exchange_rates')
      .select('currency_code, rate_to_usd')
      .eq('year_month', yearMonth);
    if (error) { console.error('Error fetching exchange rates:', error); return {}; }
    const result: Record<string, number> = {};
    for (const r of data || []) result[r.currency_code] = Number(r.rate_to_usd);
    return result;
  },

  // 환율 관리 화면의 비고란(어떤 기준의 환율인지, 예: "12/5 KEB하나 최초고시 매매기준율")까지
  // 함께 가져온다 — getExchangeRates(숫자만)와 별개로 둬서 기존 호출부에 영향 없게 한다.
  async getExchangeRateNotes(yearMonth: string): Promise<Record<string, string>> {
    const { data, error } = await supabase
      .from('management_fee_exchange_rates')
      .select('currency_code, rate_basis_note')
      .eq('year_month', yearMonth);
    if (error) { console.error('Error fetching exchange rate notes:', error); return {}; }
    const result: Record<string, string> = {};
    for (const r of data || []) if (r.rate_basis_note) result[r.currency_code] = r.rate_basis_note;
    return result;
  },

  async saveExchangeRates(yearMonth: string, rates: { currency_code: string; rate_to_usd: number; rate_basis_note?: string }[]): Promise<boolean> {
    if (rates.length === 0) return true;
    const currentUser = await getCurrentUser();
    const { error } = await supabase
      .from('management_fee_exchange_rates')
      .upsert(
        rates.map(r => ({ year_month: yearMonth, currency_code: r.currency_code, rate_to_usd: r.rate_to_usd, rate_basis_note: r.rate_basis_note || null, created_by: currentUser?.id })),
        { onConflict: 'year_month,currency_code' },
      );
    if (error) { console.error('Error saving exchange rates:', error); return false; }
    return true;
  },

  // 그 달에 값이 없으면 그 이전 가장 최근 달 값으로 폴백한다(완전히 없으면 null).
  async getLatestRate(currencyCode: string, onOrBeforeYearMonth: string): Promise<number | null> {
    const { data, error } = await supabase
      .from('management_fee_exchange_rates')
      .select('rate_to_usd')
      .eq('currency_code', currencyCode)
      .lte('year_month', onOrBeforeYearMonth)
      .order('year_month', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) { console.error('Error fetching latest exchange rate:', error); return null; }
    return data ? Number(data.rate_to_usd) : null;
  },

  // 급여명세서 등에 환율과 그 기준(비고)을 같이 보여줘야 할 때 — getLatestRate와 동일한 폴백
  // 규칙(그 달 값 없으면 가장 최근 이전 달)을 쓰되 rate_basis_note/적용된 year_month도 반환한다.
  async getLatestRateWithNote(currencyCode: string, onOrBeforeYearMonth: string): Promise<{ rate_to_usd: number; rate_basis_note: string | null; year_month: string } | null> {
    const { data, error } = await supabase
      .from('management_fee_exchange_rates')
      .select('rate_to_usd, rate_basis_note, year_month')
      .eq('currency_code', currencyCode)
      .lte('year_month', onOrBeforeYearMonth)
      .order('year_month', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) { console.error('Error fetching latest exchange rate with note:', error); return null; }
    return data ? { rate_to_usd: Number(data.rate_to_usd), rate_basis_note: data.rate_basis_note || null, year_month: data.year_month } : null;
  },

  // 선원의 실제 지급 통화 — 선주 청구처럼 KRW가 아니라 그 선원 국적의 자국 화폐(예: 인도네시아
  // → IDR, 미얀마 → MMK)를 적용한다(사용자 확인, 2026-12-09 — "원달러 환율이 아니다").
  async getCurrencyForNationality(nationalityCode: string): Promise<{ currency_code: string; label: string } | null> {
    const { data, error } = await supabase
      .from('nationalities')
      .select('currency_code, country_name_ko')
      .eq('country_code', nationalityCode)
      .maybeSingle();
    if (error || !data?.currency_code) return null;
    return { currency_code: data.currency_code, label: `${data.country_name_ko} (${data.currency_code})` };
  },
};

// 선원 급여 실지급액 환산용 환율 — 선주 청구서(management_fee_exchange_rates) 환율과는 목적과
// 값이 다를 수 있어 완전히 별도 테이블(crew_payroll_exchange_rates)로 분리한다(사용자 지시,
// 2026-12-10 — "선원 급여 환율과 청구 환율은 구분되어야 한다"). 국적→통화 매핑(nationalities)과
// 필요 통화 산출(getRequiredCurrenciesForMonth)은 테이블과 무관하므로 위 exchangeRateService의
// 것을 그대로 재사용한다.
export const crewPayrollExchangeRateService = {
  // 급여 환율 화면은 청구서 화면과 달리 KRW를 강제로 포함하지 않는다 — 그 달 승선 중인 선원의
  // 국적에서 실제로 쓰이는 통화만 보여준다(한국 국적 선원이 있으면 자연히 KRW도 포함됨).
  async getRequiredCurrenciesForMonth(yearMonth: string): Promise<RequiredCurrency[]> {
    return getOnboardCrewCurrencies(yearMonth);
  },

  async getExchangeRates(yearMonth: string): Promise<Record<string, number>> {
    const { data, error } = await supabase
      .from('crew_payroll_exchange_rates')
      .select('currency_code, rate_to_usd')
      .eq('year_month', yearMonth);
    if (error) { console.error('Error fetching crew payroll exchange rates:', error); return {}; }
    const result: Record<string, number> = {};
    for (const r of data || []) result[r.currency_code] = Number(r.rate_to_usd);
    return result;
  },

  async getExchangeRateNotes(yearMonth: string): Promise<Record<string, string>> {
    const { data, error } = await supabase
      .from('crew_payroll_exchange_rates')
      .select('currency_code, rate_basis_note')
      .eq('year_month', yearMonth);
    if (error) { console.error('Error fetching crew payroll exchange rate notes:', error); return {}; }
    const result: Record<string, string> = {};
    for (const r of data || []) if (r.rate_basis_note) result[r.currency_code] = r.rate_basis_note;
    return result;
  },

  async saveExchangeRates(yearMonth: string, rates: { currency_code: string; rate_to_usd: number; rate_basis_note?: string }[]): Promise<boolean> {
    if (rates.length === 0) return true;
    const currentUser = await getCurrentUser();
    const { error } = await supabase
      .from('crew_payroll_exchange_rates')
      .upsert(
        rates.map(r => ({ year_month: yearMonth, currency_code: r.currency_code, rate_to_usd: r.rate_to_usd, rate_basis_note: r.rate_basis_note || null, created_by: currentUser?.id })),
        { onConflict: 'year_month,currency_code' },
      );
    if (error) { console.error('Error saving crew payroll exchange rates:', error); return false; }
    return true;
  },

  // 그 달에 값이 없으면 그 이전 가장 최근 달 값으로 폴백한다(완전히 없으면 null).
  async getLatestRateWithNote(currencyCode: string, onOrBeforeYearMonth: string): Promise<{ rate_to_usd: number; rate_basis_note: string | null; year_month: string } | null> {
    const { data, error } = await supabase
      .from('crew_payroll_exchange_rates')
      .select('rate_to_usd, rate_basis_note, year_month')
      .eq('currency_code', currencyCode)
      .lte('year_month', onOrBeforeYearMonth)
      .order('year_month', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) { console.error('Error fetching latest crew payroll exchange rate with note:', error); return null; }
    return data ? { rate_to_usd: Number(data.rate_to_usd), rate_basis_note: data.rate_basis_note || null, year_month: data.year_month } : null;
  },
};

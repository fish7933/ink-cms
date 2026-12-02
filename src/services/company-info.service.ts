import { supabase } from '@/lib/supabase';
import { uploadFile } from '@/lib/storage';

// 회사 정보 관리 화면에서 프로그램 제목(app_title)을 비워두면 쓰이는 기본값.
export const DEFAULT_APP_TITLE = 'INK 업무 관리 시스템';

export interface CompanyInfo {
  id: string;
  name: string;
  // 외부로 나가는 결재문서(시행문)의 "발신"란에 표기 — 미입력이면 name(국문)을 그대로 쓴다.
  name_en: string | null;
  address: string | null;
  phone: string | null;
  fax: string | null;
  email: string | null;
  website: string | null;
  logo_url: string | null;
  // 로그인 화면/헤더에 표시되는 프로그램 제목 — 미입력이면 DEFAULT_APP_TITLE을 쓴다.
  app_title: string | null;
}

export async function getCompanyInfo(): Promise<CompanyInfo | null> {
  const { data, error } = await supabase
    .from('company_info')
    .select('id, name, name_en, address, phone, fax, email, website, logo_url, app_title')
    .order('created_at')
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function saveCompanyInfo(
  id: string | null,
  payload: { name: string; name_en: string | null; address: string | null; phone: string | null; fax: string | null; email: string | null; website: string | null; logo_url: string | null; app_title: string | null }
): Promise<void> {
  if (id) {
    const { error } = await supabase
      .from('company_info')
      .update({ ...payload, updated_at: new Date().toISOString() })
      .eq('id', id);
    if (error) throw error;
  } else {
    const { error } = await supabase
      .from('company_info')
      .insert([{ ...payload, created_at: new Date().toISOString(), updated_at: new Date().toISOString() }]);
    if (error) throw error;
  }
}

export async function uploadCompanyLogo(file: File): Promise<string | null> {
  const ext = file.name.split('.').pop();
  const path = `logo/${Date.now()}_${Math.random().toString(36).substring(7)}.${ext}`;
  return uploadFile('company-assets', path, file);
}

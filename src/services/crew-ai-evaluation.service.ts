import { supabase } from '@/lib/supabase';

// "AI 선원 평가" 실행 기록 — 결과를 저장해 리스트로 관리하고, 과거 결과를 다시 클릭해서
// 그대로 볼 수 있게 한다(중복 AI 호출 비용 방지, 사용자 요청 2026-12-03).
export interface CrewAiEvaluationLog {
  id: string;
  crew_member_id: string;
  created_by: string | null;
  created_by_name: string;
  output_language: string;
  created_at: string;
}

export interface CrewAiEvaluationLogWithResult extends CrewAiEvaluationLog {
  result: unknown;
}

export async function getCrewAiEvaluations(crewMemberId: string): Promise<CrewAiEvaluationLog[]> {
  const { data, error } = await supabase
    .from('crew_ai_evaluations')
    .select('id, crew_member_id, created_by, output_language, created_at, users:created_by(name)')
    .eq('crew_member_id', crewMemberId)
    .order('created_at', { ascending: false });
  if (error) { console.error('Error fetching crew AI evaluation logs:', error); return []; }
  return (data || []).map((r: Record<string, unknown>) => ({
    id: r.id as string,
    crew_member_id: r.crew_member_id as string,
    created_by: r.created_by as string | null,
    created_by_name: (r.users as { name?: string } | null)?.name || '알 수 없음',
    output_language: r.output_language as string,
    created_at: r.created_at as string,
  }));
}

export async function getCrewAiEvaluationResult(id: string): Promise<unknown | null> {
  const { data, error } = await supabase.from('crew_ai_evaluations').select('result').eq('id', id).single();
  if (error) { console.error('Error fetching crew AI evaluation result:', error); return null; }
  return data?.result ?? null;
}

export async function saveCrewAiEvaluation(
  crewMemberId: string,
  createdBy: string | null,
  outputLanguage: string,
  result: unknown
): Promise<void> {
  const { error } = await supabase.from('crew_ai_evaluations').insert({
    crew_member_id: crewMemberId, created_by: createdBy, output_language: outputLanguage, result,
  });
  if (error) throw error;
}

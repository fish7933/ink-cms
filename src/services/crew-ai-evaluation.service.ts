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

// evaluate-crew-fit Edge Function이 돌려주는 AI 선원 평가 결과(1:1 대응) — 화면/인쇄/Word
// 내보내기가 모두 이 타입을 같이 쓴다.
export interface CrewFitEvaluation {
  bmi_assessment: string;
  smoking_drinking_assessment: string;
  physical_fitness_summary: string;
  health_history_assessment: string;
  health_risk_level: string;
  certificate_overview: string;
  certificate_items: { name: string; status: string; note: string }[];
  career_assessment: string;
  performance_assessment: string;
  strengths: string[];
  concerns: string[];
  availability_status: string;
  availability_note: string;
  recommended_rank: string;
  recommended_rank_reason: string;
  overall_recommendation: string;
  ship_recommendations: { ship_name: string; fit_score: number; reason: string }[];
  summary: string;
}

// PDF 출력/Word 다운로드 화면용 — 평가 결과 + 선원 이름/평가자/평가일시를 한 번에.
export interface CrewAiEvaluationFull {
  id: string;
  crew_member_id: string;
  crew_name: string;
  crew_name_english: string;
  created_by_name: string;
  output_language: string;
  created_at: string;
  result: CrewFitEvaluation;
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

// PDF 출력 페이지(/print/crew-ai-evaluations/:id) 전용 — 평가 결과와 함께 선원 이름/평가자를 조회.
export async function getCrewAiEvaluationFull(id: string): Promise<CrewAiEvaluationFull | null> {
  const { data, error } = await supabase
    .from('crew_ai_evaluations')
    .select('id, crew_member_id, output_language, created_at, result, users:created_by(name), crew_members:crew_member_id(name, name_english)')
    .eq('id', id)
    .single();
  if (error || !data) { console.error('Error fetching crew AI evaluation detail:', error); return null; }
  const row = data as Record<string, unknown>;
  const crew = row.crew_members as { name?: string; name_english?: string } | null;
  return {
    id: row.id as string,
    crew_member_id: row.crew_member_id as string,
    crew_name: crew?.name || '',
    crew_name_english: crew?.name_english || '',
    created_by_name: (row.users as { name?: string } | null)?.name || '',
    output_language: row.output_language as string,
    created_at: row.created_at as string,
    result: row.result as CrewFitEvaluation,
  };
}

// 저장 성공 시 insert된 행의 id를 돌려준다 — 화면에서 이 id로 바로 PDF 출력/Word 다운로드
// 버튼을 활성화할 수 있게(재조회 없이).
export async function saveCrewAiEvaluation(
  crewMemberId: string,
  createdBy: string | null,
  outputLanguage: string,
  result: unknown
): Promise<string> {
  const { data, error } = await supabase
    .from('crew_ai_evaluations')
    .insert({ crew_member_id: crewMemberId, created_by: createdBy, output_language: outputLanguage, result })
    .select('id')
    .single();
  if (error) throw error;
  return data.id as string;
}

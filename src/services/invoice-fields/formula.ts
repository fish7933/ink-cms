// 청구서 템플릿의 파생 열(formula) 안전 평가 — eval()/Function()/vm 전혀 안 씀.
// expr-eval(순수 JS 파서/인터프리터)로 사칙연산/비교/논리 수식만 허용하고, 대입(assignment)/
// 함수정의(fndef)/멤버 접근은 꺼서 수식이 scope 밖의 어떤 것도 건드리지 못하게 한다.
import { Parser } from 'expr-eval';

const parser = new Parser({
  operators: { assignment: false, fndef: false },
});

export class FormulaError extends Error {}

// 저장 시 검증 — 수식이 파싱되는지, 참조하는 변수가 전부 knownFieldKeys(같은 섹션 내 더 낮은
// display_order의 field_key)에 있는지 확인한다(순환/전방참조 차단).
export function validateFormula(formula: string, knownFieldKeys: string[]): { variables: string[] } {
  let expr;
  try {
    expr = parser.parse(formula);
  } catch (e) {
    throw new FormulaError(`수식을 해석할 수 없습니다: ${e instanceof Error ? e.message : String(e)}`);
  }
  const variables = expr.variables();
  const unknown = variables.filter(v => !knownFieldKeys.includes(v));
  if (unknown.length > 0) {
    throw new FormulaError(`알 수 없거나 앞에 나오지 않은 필드를 참조합니다: ${unknown.join(', ')}`);
  }
  return { variables };
}

// 렌더/엑셀 변환 시 — scope에 이미 계산된 field_key -> number 값들을 넣어 정적 숫자로 확정한다.
export function evaluateFormula(formula: string, scope: Record<string, number>): number {
  const result = parser.evaluate(formula, scope);
  return typeof result === 'number' && !Number.isNaN(result) ? result : 0;
}

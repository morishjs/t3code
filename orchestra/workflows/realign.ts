declare const T3: typeof import("../../apps/server/src/workflows/api.ts");
declare const Schema: typeof T3.Schema;
declare const Effect: typeof T3.Effect;
declare const Option: typeof T3.Option;

const { workflow, ask, stop, title } = T3;
export default workflow(
  "orchestra-realign",
  {
    version: 1,
    payload: Schema.Struct({
      days: Schema.Number,
      actions: Schema.Number,
      excluded: Schema.Number,
      proposal: Schema.Literals(["retain-policy", "review-verification-only"]),
    }),
    asks: { policy: "위임 정책 검토" },
  },
  Effect.fn(function* (input) {
    const propose = input.proposal === "review-verification-only";
    const summary = propose ? "읽기 전용 독립 검증의 위임 검토" : "현행 위임 범위 유지";
    yield* title(summary);
    const sections = [
      {
        label: "표본",
        value:
          input.days +
          "일간 결정 " +
          input.actions +
          "건 · 자동화 등 제외 " +
          input.excluded +
          "건",
      },
      {
        label: "판단 근거",
        value: propose
          ? "동일 버전의 독립 작업 5건 이상에서 사용자가 예외 없이 검증을 선택했습니다."
          : "동일 버전에서 일관된 사용자 승인 5건 이상을 확인하지 못했습니다.",
      },
      {
        label: "범위",
        value:
          "이 응답은 검토 의견만 기록합니다. 코드 변경·푸시·병합·배포 권한은 변경하지 않습니다.",
      },
    ];
    const answer = yield* ask("feedback", {
      title: summary,
      kind: "policy",
      timeout: "7 days",
      choices: ["현행 유지", { value: "변경 검토 요청", requireReason: true }],
      data: { decisionSections: sections, body: sections.map((x) => x.value).join("\n\n") },
    });
    if (Option.isNone(answer)) return yield* stop("검토 기한 만료");
    return { policyChanged: false, feedback: answer.value.choice };
  }),
);

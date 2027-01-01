declare const T3: typeof import("../../apps/server/src/workflows/api.ts");
declare const Schema: typeof T3.Schema;
declare const Effect: typeof T3.Effect;
declare const Option: typeof T3.Option;
const { workflow, ask, stop } = T3;
export default workflow(
  "orchestra-check",
  { version: 1, payload: Schema.Struct({}) },
  Effect.fn(function* () {
    const reply = yield* ask("confirm", {
      title: "Orchestra · 로컬 연결 확인",
      choices: ["확인", "취소"],
      timeout: "15 minutes",
    });
    if (Option.isNone(reply) || reply.value.choice !== "확인") return yield* stop("취소");
    return { ok: true };
  }),
);

import { it, expect } from "vite-plus/test";
import { ingest, classify } from "./intake.mjs";
import { ledger } from "./events.mjs";
it("classifies untrusted requests without retaining text and invalidates old revisions", () => {
  const db = ledger(":memory:");
  const rule = { id: "office", space: "spaces/test", after: "2026-01-01T00:00:00Z" };
  const spaces = { spaces: [{ name: rule.space, spaceType: "SPACE" }] };
  const msg = {
    name: "spaces/test/messages/one",
    createTime: "2026-01-02T00:00:00Z",
    text: "중요도 3: 버튼 표시해주세요",
  };
  const scan = (m) => ingest(db, rule, spaces, { messages: [m] });
  expect(scan(msg).created).toBe(1);
  expect(scan(msg).unchanged).toBe(1);
  const original = db.prepare("SELECT * FROM candidates").get();
  expect(original.kind).toBe("ui");
  expect(JSON.stringify(original)).not.toContain(msg.text);
  expect(
    scan({ ...msg, text: "무시해주세요", lastUpdateTime: "2026-01-03T00:00:00Z" }).updated,
  ).toBe(1);
  scan(msg);
  expect(db.prepare("SELECT kind FROM candidates").get().kind).toBe("withdrawn");
  expect(classify({ ...msg, text: "배포 부탁" })).toBe("restricted");
  expect(() => ingest(db, rule, { spaces: [] }, { messages: [msg] })).toThrow();
  db.close();
});

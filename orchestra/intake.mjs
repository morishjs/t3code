import * as NodeCrypto from "node:crypto";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";
import { liveBatch, localJson, ledger } from "./events.mjs";

const digest = (value) => NodeCrypto.createHash("sha256").update(value).digest("hex");

export function classify(message) {
  const text = message.text?.normalize("NFC").trim();
  if (!text || message.deleteTime || message.sender?.type === "BOT") return null;
  if (/무시해|요청 취소|철회|반영 완료|처리 완료/.test(text)) return "withdrawn";
  if (
    !/주세요|부탁|요청|해달|수정|할까요|버그|안[ 돼되]|오류|에러|필요|please|bug|could you/i.test(
      text,
    )
  )
    return null;
  if (/배포|deploy|운영|환불|결제|삭제|비밀번호|권한|데이터베이스|\bdb\b|merge/i.test(text))
    return "restricted";
  if (/버그|오류|에러|안[ 돼되]|bug/i.test(text)) return "bug";
  return /표시|보이|화면|버튼|문구|레이아웃|모바일|mobile/i.test(text) ? "ui" : "request";
}

export function ingest(db, rule, spaces, batch) {
  if (
    !spaces.spaces?.some((s) => s.name === rule.space && s.spaceType === "SPACE") ||
    spaces.nextPageToken ||
    batch.nextPageToken ||
    !Array.isArray(batch.messages) ||
    !Number.isFinite(Date.parse(rule.after))
  )
    throw new Error("Incomplete or unauthorized intake");
  const counts = { created: 0, updated: 0, unchanged: 0 };
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const m of batch.messages) {
      if (
        !m.name?.startsWith(rule.space + "/messages/") ||
        !(Date.parse(m.createTime) >= Date.parse(rule.after))
      )
        continue;
      const id = digest(m.name);
      const revision = digest(
        JSON.stringify([m.lastUpdateTime || m.createTime, m.text, !!m.deleteTime]),
      );
      const prior = db.prepare("SELECT revision,updated FROM candidates WHERE id=?").get(id);
      const updated = Date.parse(m.lastUpdateTime || m.deleteTime || m.createTime);
      const kind = classify(m);
      if (!prior && (!kind || kind === "withdrawn")) continue;
      if (prior && (prior.revision === revision || updated < prior.updated)) {
        counts.unchanged++;
        continue;
      }
      const priority = Number(m.text?.match(/중요도\s*([1-5])/)?.[1] || 0);
      db.prepare(
        "INSERT OR REPLACE INTO candidates(id,revision,kind,priority,created,updated,source) VALUES(?,?,?,?,?,?,?)",
      ).run(id, revision, kind || "withdrawn", priority, m.createTime, updated, rule.id);
      counts[prior ? "updated" : "created"]++;
    }
    db.exec("COMMIT");
    return counts;
  } finally {
    if (db.isTransaction) db.exec("ROLLBACK");
  }
}

export async function intake(home, args) {
  const [mode, id, flag] = args;
  const db = ledger(NodePath.join(home, "events.sqlite"));
  try {
    if (mode === "list") {
      console.log(
        JSON.stringify(
          db
            .prepare(
              "SELECT id,revision,kind,priority,created,source FROM candidates ORDER BY priority DESC,updated DESC",
            )
            .all(),
        ),
      );
      return;
    }
    if (
      mode !== "scan" ||
      !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id ?? "") ||
      (flag && flag !== "--watch")
    )
      throw new Error("intake scan <rule> [--watch] | list");
    do {
      const rule = localJson(NodePath.join(home, "intake", id + ".json"));
      if (rule.id !== id) throw new Error("Wrong rule");
      console.log(
        JSON.stringify(
          liveBatch(rule, process.env.ORCHESTRA_CHAT_READER, (r, s, b) => ingest(db, r, s, b)),
        ),
      );
      if (flag === "--watch") await NodeTimersPromises.setTimeout(60000);
    } while (flag === "--watch");
  } finally {
    db.close();
  }
}

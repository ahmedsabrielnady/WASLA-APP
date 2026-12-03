import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync("supabase/drafts/20261203000100_education_session_completion.sql", "utf8");
const main = readFileSync("src/main.js", "utf8");
const api = readFileSync("src/supabase.js", "utf8");
const css = readFileSync("styles.css", "utf8");

test("a session can be completed, and only by its own teacher after it ended", () => {
  assert.match(sql, /check \(status in \('open','cancelled','completed'\)\)/);
  assert.match(sql, /if v_s\.status <> 'open' then raise exception/);
  assert.match(sql, /p\.user_id = v_uid and p\.kind = 'teacher' and p\.approved and p\.active/);
  assert.match(sql, /if v_now < v_s\.starts_at \+ make_interval\(mins => v_s\.duration_min\) then/);
  assert.match(sql, /update public\.tutor_sessions set status = 'completed', completed_at = v_now/);
});

test("only signed-in users can call it, and students keep seeing their completed session", () => {
  assert.match(sql, /revoke all on function public\.teacher_complete_session\(uuid\) from public, anon/);
  assert.match(sql, /grant execute on function public\.teacher_complete_session\(uuid\) to authenticated/);
  assert.match(sql, /create policy sessions_read_enrolled on public\.tutor_sessions for select to authenticated/);
});

test("the teacher panel offers the action only after the end time", () => {
  assert.match(main, /function sessionEnded\(item\)/);
  assert.match(main, /data-action="teacher-complete-session"/);
  assert.match(main, /if \(action === "teacher-complete-session"\)/);
  assert.match(api, /\/rest\/v1\/rpc\/teacher_complete_session/);
});

test("the student card shows a completed pill and drops the cancel action", () => {
  assert.match(main, /const done = e\.session\?\.status === "completed";/);
  assert.match(main, /done \? "مكتملة" : "مسجل"/);
  assert.match(api, /session:tutor_sessions\(title,subject,starts_at,mode,status,duration_min\)/);
});

test("the session card price stays on one line", () => {
  assert.match(css, /\.order-meta strong \{[^}]*white-space: nowrap;/);
});

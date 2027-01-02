import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync(new URL("../supabase/migrations/20261230213000_clinic_queue_tickets.sql", import.meta.url), "utf8");
const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
const api = readFileSync(new URL("../src/supabase.js", import.meta.url), "utf8");
const router = readFileSync(new URL("../src/router.js", import.meta.url), "utf8");

test("a patient takes a number with a name and a phone, no account and no payment", () => {
  assert.match(migration, /create or replace function public\.clinic_take_ticket\(/);
  assert.match(migration, /patient_name text not null/);
  assert.match(migration, /patient_phone text not null/);
  // Nothing about money or a card is ever part of a queue ticket.
  const fn = migration.slice(migration.indexOf("function public.clinic_take_ticket("), migration.indexOf("function public.clinic_ticket_view("));
  assert.doesNotMatch(fn, /pay|card|price|fee/i);
});

test("the same phone asking twice the same day gets the same turn, not a second one", () => {
  assert.match(migration, /where t\.facility_slug = v_slug and t\.day = p_day and t\.patient_phone = v_phone and t\.status = 'waiting'/);
  assert.match(migration, /unique \(facility_slug, day, ticket_no\)/);
});

test("a ticket is refused for a phone that is not Egyptian, a name too short, or a day out of range", () => {
  assert.match(migration, /raise exception 'phone_invalid'/);
  assert.match(migration, /raise exception 'name_invalid'/);
  assert.match(migration, /raise exception 'day_out_of_range'/);
  assert.match(migration, /raise exception 'facility_not_found'/);
});

test("the board is the clinic's own screen, opened with its key and nothing else", () => {
  assert.match(migration, /create or replace function public\.clinic_board\(p_slug text, p_key uuid, p_day date\)/);
  assert.match(migration, /raise exception 'board_denied'/);
  assert.match(router, /params.has\("board"\)/);
  assert.match(router, /view: "clinicBoard"/);
  assert.match(main, /state\.view === "clinicBoard" \? clinicBoardPage\(\)/);
});

test("the board shows the current turn, today's total and who is waiting", () => {
  const view = main.slice(main.indexOf("function clinicBoardPage()"), main.indexOf("async function loadClinicBoard("));
  assert.match(view, /الدور الحالي/);
  assert.match(view, /النهاردة/);
  assert.match(view, /مستني/);
  // The public board is a display only: the link is shared, screenshotted and kept in browser
  // history, so it carries no patient name and no control. Calling and cancelling happen in
  // queueView, behind a session.
  assert.doesNotMatch(view, /النداء التالي/);
  assert.doesNotMatch(view, /data-action="board-next"/);
  const row = main.slice(main.indexOf("function boardTicketRow("), main.indexOf("function clinicBoardPage()"));
  assert.doesNotMatch(row, /data-action="board-done"/);
  assert.doesNotMatch(row, /data-action="board-cancel"/);
  assert.doesNotMatch(row, /t\.name/);
  assert.match(row, /t\.no/);
  assert.match(view, /boardTicketRow\)/);
});

test("a board link without its key says so, and never shows an empty queue as if it were real", () => {
  const view = main.slice(main.indexOf("function clinicBoardPage()"), main.indexOf("async function loadClinicBoard("));
  const noKey = view.slice(view.indexOf("if (!key)"), view.indexOf("if (state.boardDenied)"));
  assert.match(noKey, /اللينك مش كامل/);
  assert.doesNotMatch(noKey, /مفيش حد مستني/);
  assert.match(view, /اللينك ده مش شغال/);
});

test("the board reads and writes only through the keyed functions", () => {
  assert.match(api, /rpc\/clinic_board`/);
  assert.match(api, /rpc\/clinic_board_call_next/);
  assert.match(api, /rpc\/clinic_board_set_status/);
  assert.match(api, /p_key: key/);
});

test("the key is not handed out by any public read", () => {
  assert.match(migration, /revoke all on function public\.clinic_board_key\(text\) from public/);
  assert.doesNotMatch(migration, /grant execute on function public\.clinic_board_key/);
  assert.doesNotMatch(api, /clinic_board_key/);
});

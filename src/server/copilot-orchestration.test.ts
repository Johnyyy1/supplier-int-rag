// Distributed Copilot orchestration (src/server/copilot/lease.ts): several app
// instances are separate Node processes spawned from this file, all connecting
// as the restricted application role. Set TEST_DATABASE_URL to a disposable,
// migrated database; skipped otherwise.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { after, before, test } from "node:test";
import postgres from "postgres";

const url = process.env.TEST_DATABASE_URL;
const skip = !url && "TEST_DATABASE_URL not set";
const CHILD = process.env.LEASE_CHILD ? JSON.parse(process.env.LEASE_CHILD) : null;
const APP_PASSWORD = "si-app-test-only-not-secret";
if (url && !CHILD) {
  await (await import("./db/disposable.ts")).assertDisposable(url);
  const admin = postgres(url, { max: 1, onnotice: () => {} });
  await admin.unsafe(`DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'si_app_test') THEN CREATE ROLE si_app_test LOGIN NOBYPASSRLS PASSWORD '${APP_PASSWORD}' IN ROLE si_app; END IF; END $$`);
  await admin.end();
}
if (url) process.env.DATABASE_URL = Object.assign(new URL(url), { username: "si_app_test", password: APP_PASSWORD }).toString();

const { closeDb, runAsTenant } = await import("./db/client.ts");
const conv = await import("./copilot/conversations.ts");
const { LeaseLost } = await import("./copilot/lease.ts");
import type { StreamEvent } from "../lib/copilot/types.ts";
type Runtime = NonNullable<ReturnType<typeof conv.copilotFromEnv>>;

const A = "00000000-0000-4000-8000-0000000000c1";
const QUESTION = "Jaká je nejlevnější kombinace dodavatelů?";
const LOOSE = { ttlSeconds: 30, perUser: 10, perWorkspace: 10 };

/** The scripted planner behind a model that takes `ms` per call and counts its calls. */
function slowRuntime(ms: number, calls = { n: 0 }): Runtime {
  const runtime = conv.copilotFromEnv({ AI_COPILOT_PROVIDER: "scripted" })!;
  return { ...runtime, client: { provider: runtime.client.provider, chat: async (request) => { calls.n++; await sleep(ms); return runtime.client.chat(request); } } };
}

const ask = (userId: string, conversationId: string, extra: { requestKey?: string } = {}, runtime = slowRuntime(0), settings = LOOSE) =>
  runAsTenant(A, () => conv.startTurn({ workspaceId: A, userId }, conversationId, { question: QUESTION, ...extra }, runtime, settings));
const run = async (turn: Awaited<ReturnType<typeof ask>>) => {
  const events: StreamEvent[] = [];
  await runAsTenant(A, () => turn((e) => events.push(e), new AbortController().signal));
  return events;
};

// --- child process: one app instance asking one question -----------------------------------
if (CHILD) {
  const { conversationId, requestKey, slowMs, ttlSeconds, startAt, userId } = CHILD;
  let outcome: string;
  try {
    await sleep(Math.max(0, startAt - Date.now()));
    const turn = await ask(userId, conversationId, { requestKey }, slowRuntime(slowMs), { ...LOOSE, ttlSeconds });
    process.stdout.write(`${JSON.stringify({ reserved: true })}\n`);
    const events = await run(turn);
    outcome = events.at(-1)?.type === "answer" ? "answered" : "no_answer";
  } catch (error) {
    outcome = String((error as { status?: number }).status ?? (error as Error).message);
  }
  process.stdout.write(`${JSON.stringify({ outcome })}\n`);
  await closeDb();
  process.exit(0);
}

function instance(args: { conversationId: string; slowMs: number; ttlSeconds?: number; startAt?: number; userId?: string; requestKey?: string }) {
  const env = { ...process.env, LEASE_CHILD: JSON.stringify({ ttlSeconds: 30, startAt: 0, userId: "alice", requestKey: randomUUID(), ...args }) };
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url)], { env, stdio: ["ignore", "pipe", "inherit"] });
  let reserved!: () => void;
  const reservedP = new Promise<void>((resolve) => (reserved = resolve));
  const outcome = new Promise<string>((resolve) => {
    let buffer = "";
    let result = "exited";
    child.stdout.on("data", (chunk) => {
      buffer += chunk;
      for (const line of buffer.split("\n").slice(0, -1)) {
        if (line.includes('"reserved"')) reserved();
        if (line.includes('"outcome"')) result = JSON.parse(line).outcome;
      }
      buffer = buffer.slice(buffer.lastIndexOf("\n") + 1);
    });
    child.on("exit", () => resolve(result));
  });
  return { child, reserved: reservedP, outcome };
}

let admin: postgres.Sql;
let seed: { requestId: string; comparisons: { current: string } };
const newConversation = (userId = "alice") => runAsTenant(A, () => conv.createConversation({ workspaceId: A, userId }, { requestId: seed.requestId, comparisonId: seed.comparisons.current })).then((c) => c.id);
const stored = async (conversationId: string) => (await admin`select role, request_key from copilot_messages where conversation_id = ${conversationId} order by sequence`).map((r) => r.role);
const leaseRows = async (conversationId: string) => admin`select token from copilot_turn_leases where conversation_id = ${conversationId}`;

before(async () => {
  if (skip) return;
  admin = postgres(url!, { max: 1, onnotice: () => {} });
  await admin`truncate workspaces cascade`;
  const { seedCopilotWorkspace } = await import("../../eval/copilot/seed.ts");
  seed = await runAsTenant(A, () => seedCopilotWorkspace(A, "Orchestrace"));
});

after(async () => {
  if (skip) return;
  await closeDb();
  await admin.end();
});

test("four instances race on one conversation: exactly one answers, the others get 409", { skip }, async () => {
  const id = await newConversation();
  const startAt = Date.now() + 3000; // all processes loaded before the race starts
  const outcomes = await Promise.all(Array.from({ length: 4 }, () => instance({ conversationId: id, slowMs: 1000, startAt }).outcome));
  assert.deepEqual(outcomes.sort(), ["409", "409", "409", "answered"]);
  assert.deepEqual(await stored(id), ["user", "assistant"], "one question and one answer, stored together");
  assert.equal((await leaseRows(id)).length, 0, "the lease is gone after the commit");
});

test("a killed instance's lease expires; another instance takes over and nothing half-written remains", { skip }, async () => {
  const id = await newConversation();
  const victim = instance({ conversationId: id, slowMs: 60_000, ttlSeconds: 2 });
  await victim.reserved;
  victim.child.kill("SIGKILL");
  assert.equal(await victim.outcome, "exited");
  await assert.rejects(ask("alice", id, {}, slowRuntime(0), { ...LOOSE, ttlSeconds: 2 }), { status: 409 }, "lease still valid right after the crash");
  assert.deepEqual(await stored(id), [], "the crashed turn stored nothing");
  await sleep(2500);
  const events = await run(await ask("alice", id));
  assert.equal(events.at(-1)?.type, "answer");
  assert.deepEqual(await stored(id), ["user", "assistant"]);
});

test("a retried request key replays the stored answer without calling the model again", { skip }, async () => {
  const id = await newConversation();
  const calls = { n: 0 };
  const requestKey = randomUUID();
  const first = await run(await ask("alice", id, { requestKey }, slowRuntime(0, calls)));
  const paid = calls.n;
  assert.ok(paid > 0);
  const replay = await run(await ask("alice", id, { requestKey }, slowRuntime(0, calls)));
  assert.equal(calls.n, paid, "no second inference");
  assert.deepEqual(replay.map((e) => e.type), ["accepted", "answer"]);
  const answerId = (e: StreamEvent | undefined) => (e?.type === "answer" ? e.message.id : null);
  assert.equal(answerId(replay[1]), answerId(first.at(-1)));
  assert.deepEqual(await stored(id), ["user", "assistant"]);
  // From another instance too: the replay comes from the database, not process memory.
  assert.equal(await instance({ conversationId: id, slowMs: 0, requestKey }).outcome, "answered");
  assert.equal(calls.n, paid);
  assert.deepEqual(await stored(id), ["user", "assistant"]);
});

test("while a turn runs, its own retry and other questions are refused distinctly", { skip }, async () => {
  const id = await newConversation();
  const requestKey = randomUUID();
  const turn = await ask("alice", id, { requestKey });
  await assert.rejects(ask("alice", id, { requestKey }), { status: 409, code: "turn_in_progress" });
  await assert.rejects(ask("alice", id), { status: 409, code: "conversation_busy" });
  await run(turn);
  assert.deepEqual(await stored(id), ["user", "assistant"]);
});

test("a holder that lost its lease cannot commit, and does not remove the new holder's lease", { skip }, async () => {
  const id = await newConversation();
  const turn = await ask("alice", id, {}, slowRuntime(1500), { ...LOOSE, ttlSeconds: 1 });
  const running = run(turn);
  await sleep(200);
  const takeover = randomUUID(); // what another instance does after the lease expired
  await admin`update copilot_turn_leases set token = ${takeover}, expires_at = now() + interval '30 seconds' where conversation_id = ${id}`;
  await assert.rejects(running, LeaseLost);
  assert.deepEqual(await stored(id), [], "the stale holder stored nothing");
  assert.deepEqual((await leaseRows(id)).map((r) => r.token), [takeover]);
  await admin`delete from copilot_turn_leases where conversation_id = ${id}`;
});

test("running turns are capped per user and per workspace across conversations", { skip }, async () => {
  const caps = { ttlSeconds: 30, perUser: 1, perWorkspace: 2 };
  await ask("alice", await newConversation(), {}, slowRuntime(0), caps);
  const [y, ofBob, ofCarol] = [await newConversation(), await newConversation("bob"), await newConversation("carol")];
  await assert.rejects(ask("alice", y, {}, slowRuntime(0), caps), { status: 429 }, "per user");
  await ask("bob", ofBob, {}, slowRuntime(0), caps);
  await assert.rejects(ask("carol", ofCarol, {}, slowRuntime(0), caps), { status: 429 }, "per workspace");
  await admin`delete from copilot_turn_leases where workspace_id = ${A}`;
});

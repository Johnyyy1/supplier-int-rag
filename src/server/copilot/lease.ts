import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { and, eq, lt, sql } from "drizzle-orm";
import { getDb, schema, type Db } from "../db/client.ts";
import { RequestError } from "../records.ts";

/**
 * Cross-instance Copilot turn leases (docs/copilot.md, "Orchestration"). One row
 * per conversation with a running turn. The holder renews it while the model
 * works; a crashed holder's lease expires and the next request takes over. The
 * token fences commits: a holder that lost its lease cannot persist an answer.
 */

const { copilotTurnLeases: leases, copilotMessages: messages } = schema;
type Env = Record<string, string | undefined>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Message = typeof messages.$inferSelect;

const positive = (value: string | undefined, fallback: number) => (value && Number.isInteger(Number(value)) && Number(value) > 0 ? Number(value) : fallback);

export const leaseSettings = (env: Env = process.env) => ({
  ttlSeconds: positive(env.COPILOT_LEASE_SECONDS, 30),
  perUser: positive(env.COPILOT_MAX_ACTIVE_PER_USER, 2),
  perWorkspace: positive(env.COPILOT_MAX_ACTIVE_PER_WORKSPACE, 6),
});

const HOLDER = `${hostname()}:${process.pid}`;

export interface Lease { workspaceId: string; conversationId: string; requestKey: string; token: string; ttlSeconds: number }
export type Reservation = { kind: "run"; lease: Lease } | { kind: "replay"; question: Message; answer: Message };

export class LeaseLost extends Error {
  constructor() {
    super("Copilot turn lease lost");
  }
}

/**
 * Reserves a turn, or returns the stored result of the same request key. Cap
 * checks of one workspace are serialized by an advisory lock, so several app
 * instances cannot exceed them together.
 */
export function reserveTurn(input: { workspaceId: string; userId: string; conversationId: string; requestKey: string }, settings = leaseSettings()): Promise<Reservation> {
  const { workspaceId, conversationId, requestKey } = input;
  return getDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`copilot:${workspaceId}`}, 0))`);
    // Leases of crashed or stalled holders.
    await tx.delete(leases).where(and(eq(leases.workspaceId, workspaceId), lt(leases.expiresAt, sql`now()`)));
    const [running] = await tx.select({ requestKey: leases.requestKey }).from(leases).where(and(eq(leases.workspaceId, workspaceId), eq(leases.conversationId, conversationId)));
    if (running) throw Object.assign(new RequestError(409, "V této konverzaci už běží odpověď."), { code: running.requestKey === requestKey ? "turn_in_progress" : "conversation_busy" });
    // Checked after the lease: a finished holder writes its answer and drops its lease in one commit.
    const stored = await tx.select().from(messages)
      .where(and(eq(messages.workspaceId, workspaceId), eq(messages.conversationId, conversationId), eq(messages.requestKey, requestKey)));
    const question = stored.find((m) => m.role === "user");
    const answer = stored.find((m) => m.role === "assistant");
    if (question && answer) return { kind: "replay", question, answer };

    const [{ mine, all }] = await tx.select({
      mine: sql<number>`count(*) filter (where ${leases.ownerId} = ${input.userId})::int`,
      all: sql<number>`count(*)::int`,
    }).from(leases).where(eq(leases.workspaceId, workspaceId));
    if (mine >= settings.perUser || all >= settings.perWorkspace) throw new RequestError(429, "Běží příliš mnoho odpovědí najednou.");
    const token = randomUUID();
    await tx.insert(leases).values({
      workspaceId, conversationId, ownerId: input.userId, requestKey, token, holder: HOLDER,
      expiresAt: sql`now() + make_interval(secs => ${settings.ttlSeconds})`,
    });
    return { kind: "run", lease: { workspaceId, conversationId, requestKey, token, ttlSeconds: settings.ttlSeconds } };
  });
}

const held = (lease: Lease) => and(eq(leases.workspaceId, lease.workspaceId), eq(leases.conversationId, lease.conversationId), eq(leases.token, lease.token));

/** Renews the lease while the turn runs; calls onLost once if another holder took it over. */
export function keepAlive(lease: Lease, onLost: () => void) {
  const timer = setInterval(async () => {
    try {
      const renewed = await getDb().update(leases).set({ expiresAt: sql`now() + make_interval(secs => ${lease.ttlSeconds})` }).where(held(lease)).returning({ token: leases.token });
      if (!renewed.length) {
        clearInterval(timer);
        onLost();
      }
    } catch {
      // A transient database error: the next beat retries, and the lease expires if they keep failing.
    }
  }, (lease.ttlSeconds * 1000) / 3);
  timer.unref();
  return () => clearInterval(timer);
}

/** Runs the final writes only while the lease is still held, and drops it in the same transaction. */
export function commitTurn<T>(lease: Lease, write: (tx: Tx) => Promise<T>): Promise<T> {
  return getDb().transaction(async (tx) => {
    const [mine] = await tx.select({ token: leases.token }).from(leases).where(held(lease)).for("update");
    if (!mine) throw new LeaseLost();
    const result = await write(tx);
    await tx.delete(leases).where(held(lease));
    return result;
  });
}

/** Drops the lease if this holder still has it (after a failure; a commit already dropped it). */
export async function releaseTurn(lease: Lease) {
  await getDb().delete(leases).where(held(lease));
}

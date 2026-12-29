import type { Connection } from "mongoose";
import environment from "../config/environment";
import logger from "./logger";

export interface SlowQueryRecord {
  commandName: string;
  collection: string;
  durationMs: number;
  recordedAt: string;
}

const IGNORED_COMMANDS = new Set([
  "hello",
  "isMaster",
  "ismaster",
  "ping",
  "buildInfo",
  "buildinfo",
  "endSessions",
  "saslStart",
  "saslContinue",
  "listIndexes",
  "createIndexes",
  "dropIndexes",
]);

const attachedClients = new WeakSet<object>();

let thresholdOverrideMs: number | null = null;
export const slowQueriesInTest: SlowQueryRecord[] = [];

const getThresholdMs = (): number =>
  thresholdOverrideMs !== null
    ? thresholdOverrideMs
    : environment.SLOW_QUERY_THRESHOLD_MS;

export function setSlowQueryThresholdForTest(ms: number | null): void {
  thresholdOverrideMs = ms;
}

export function clearSlowQueriesInTest(): void {
  slowQueriesInTest.length = 0;
}

const extractCollectionName = (commandName: string, command: any): string => {
  if (!command || typeof command !== "object") return "unknown";
  const candidate = command[commandName];
  if (typeof candidate === "string" && candidate.trim().length > 0) {
    return candidate;
  }
  if (typeof command.collection === "string" && command.collection.trim().length > 0) {
    return command.collection;
  }
  return "unknown";
};

export function attachSlowQueryMonitor(connection: Connection): void {
  const client = connection.getClient?.();
  if (!client || typeof (client as any).on !== "function") {
    return;
  }
  if (attachedClients.has(client)) {
    return;
  }
  attachedClients.add(client);

  // Scoped per MongoClient so requestId values never collide across connections
  // and closed clients can be garbage-collected cleanly.
  const pendingCommands = new Map<
    number,
    { collection: string; commandName: string }
  >();

  (client as any).on("commandStarted", (event: any) => {
    const commandName = String(event?.commandName || "");
    if (!commandName || IGNORED_COMMANDS.has(commandName)) {
      return;
    }
    const requestId = Number(event?.requestId);
    if (!Number.isFinite(requestId)) return;
    pendingCommands.set(requestId, {
      commandName,
      collection: extractCollectionName(commandName, event?.command),
    });
    // Prevent unbounded growth if a connection drops mid-command.
    if (pendingCommands.size > 5000) {
      const oldestKey = pendingCommands.keys().next().value;
      if (oldestKey !== undefined) pendingCommands.delete(oldestKey);
    }
  });

  const handleComplete = (event: any) => {
    const requestId = Number(event?.requestId);
    const meta = Number.isFinite(requestId)
      ? pendingCommands.get(requestId)
      : undefined;
    if (Number.isFinite(requestId)) {
      pendingCommands.delete(requestId);
    }

    const commandName = meta?.commandName || String(event?.commandName || "");
    if (!commandName || IGNORED_COMMANDS.has(commandName)) {
      return;
    }

    const durationMs = Number(event?.duration);
    if (!Number.isFinite(durationMs)) return;

    const thresholdMs = getThresholdMs();
    if (durationMs < thresholdMs) {
      return;
    }

    const record: SlowQueryRecord = {
      commandName,
      collection: meta?.collection || "unknown",
      durationMs,
      recordedAt: new Date().toISOString(),
    };

    if (environment.NODE_ENV === "test") {
      slowQueriesInTest.push(record);
    }

    logger.warn(
      {
        event: "slow_mongodb_query",
        commandName: record.commandName,
        collection: record.collection,
        durationMs: record.durationMs,
        thresholdMs,
      },
      `Slow MongoDB query (${record.commandName} on ${record.collection} took ${record.durationMs}ms)`,
    );
  };

  (client as any).on("commandSucceeded", handleComplete);
  (client as any).on("commandFailed", handleComplete);
}

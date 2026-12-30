import fs from "fs";
import path from "path";
import { spawn, spawnSync } from "child_process";
import mongoose from "mongoose";

const PORT = 27018;
const REPL_SET = "rs0";
const DB_PATH = path.resolve(process.cwd(), ".mongodb-data");

function resolveMongodBinary(): string {
  const fromEnv = process.env.MONGOD_PATH?.trim();
  if (fromEnv && fs.existsSync(fromEnv)) {
    return fromEnv;
  }

  // Check mongod on PATH first (works on macOS, Linux, and Windows).
  const pathCheck = spawnSync("mongod", ["--version"], {
    stdio: "ignore",
    shell: process.platform === "win32",
  });
  if (pathCheck.status === 0) {
    return "mongod";
  }

  // Common Windows MongoDB Server installation directory (newest version first).
  if (process.platform === "win32") {
    const serverRoot = "C:\\Program Files\\MongoDB\\Server";
    if (fs.existsSync(serverRoot)) {
      const versions = fs
        .readdirSync(serverRoot)
        .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
      for (const ver of versions) {
        const candidate = path.join(serverRoot, ver, "bin", "mongod.exe");
        if (fs.existsSync(candidate)) {
          return candidate;
        }
      }
    }
  }

  console.error(
    [
      "Could not find `mongod` binary.",
      "Install MongoDB Community Server (7+ or 8+), add `mongod` to your PATH,",
      "or set MONGOD_PATH to the full path of your mongod executable.",
    ].join("\n"),
  );
  process.exit(1);
}

async function ensureReplicaSetInitialized(): Promise<void> {
  const directUri = `mongodb://127.0.0.1:${PORT}/admin?directConnection=true`;
  for (let attempt = 0; attempt < 30; attempt++) {
    try {
      const conn = await mongoose
        .createConnection(directUri, { serverSelectionTimeoutMS: 1000 })
        .asPromise();
      try {
        const admin = conn.db!.admin();
        try {
          await admin.command({ replSetGetStatus: 1 });
          return;
        } catch (err: any) {
          // Code 94 = NotYetInitialized
          if (err?.code === 94 || /no replset config/i.test(String(err?.message))) {
            await admin.command({
              replSetInitiate: {
                _id: REPL_SET,
                members: [{ _id: 0, host: `127.0.0.1:${PORT}` }],
              },
            });
            console.log(
              `[db:local] Initialized replica set '${REPL_SET}' on 127.0.0.1:${PORT}`,
            );
            return;
          }
          throw err;
        }
      } finally {
        await conn.close();
      }
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  console.warn(
    `[db:local] Could not verify replica set '${REPL_SET}' automatically. Check mongod logs above.`,
  );
}

function main() {
  fs.mkdirSync(DB_PATH, { recursive: true });
  const binary = resolveMongodBinary();
  console.log(
    `[db:local] Starting MongoDB (${binary}) on 127.0.0.1:${PORT} (replSet=${REPL_SET})`,
  );

  const child = spawn(
    binary,
    [
      "--replSet",
      REPL_SET,
      "--port",
      String(PORT),
      "--bind_ip",
      "127.0.0.1",
      "--dbpath",
      DB_PATH,
    ],
    { stdio: "inherit" },
  );

  const forwardSignal = (signal: NodeJS.Signals) => {
    if (!child.killed) {
      child.kill(signal);
    }
  };
  process.on("SIGINT", () => forwardSignal("SIGINT"));
  process.on("SIGTERM", () => forwardSignal("SIGTERM"));

  child.on("error", (err) => {
    console.error("[db:local] Failed to start mongod:", err.message);
    process.exit(1);
  });
  child.on("exit", (code) => {
    process.exit(code ?? 0);
  });

  void ensureReplicaSetInitialized();
}

main();

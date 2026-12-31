import { mkdir, cp, writeFile, copyFile, rm } from "node:fs/promises";
import { workers } from "../cloudflare.config.ts";
import { execFileSync } from "node:child_process";
const ids = ["TEAMS", "CONTENT", "AUTHORING"].map(
  (n, i) =>
    process.env[n + "_DB_ID"] || "00000000-0000-4000-8000-00000000000" + i,
);
if (
  new Set(ids).size !== 3 ||
  ids.some((i) => !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(i))
)
  throw Error("Invalid database ids");
for (const [key, config] of Object.entries(workers(ids))) {
  const cwd = "dist/packages/" + key;
  const root = cwd + "/.cloudflare/output/v1";
  const dir = root + "/workers/default";
  await rm(root, { recursive: true, force: true });
  await mkdir(dir + "/bundle", { recursive: true });
  await writeFile(
    root + "/config.json",
    JSON.stringify({ buildContext: { mode: "production", isPreview: false } }),
  );
  await writeFile(
    dir + "/worker.config.json",
    JSON.stringify({
      ...config,
      manifest: {
        type: "complete",
        mainModule: "worker.mjs",
        modules: { "worker.mjs": { type: "esm" } },
      },
    }),
  );
  await copyFile("dist/" + key + ".mjs", dir + "/bundle/worker.mjs");
  if (key !== "mail")
    await cp(
      key === "cms" ? "dist-hosted-editor" : "dist/public",
      dir + "/assets",
      { recursive: true },
    );
  if (process.argv.includes("--check"))
    execFileSync(
      "pnpm",
      [
        "exec",
        "cf",
        "deploy",
        "--prebuilt",
        "--mode",
        "production",
        "--dry-run",
      ],
      { cwd, stdio: "inherit" },
    );
}

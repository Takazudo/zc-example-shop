import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import {
  TEAMS_MIGRATIONS,
  teamsMigrationChecksum,
} from "zudo-composer/hosted-teams";
import { D1_TABLE_DEFINITIONS } from "zudo-composer/hosted-content/d1";
import { AUTHORING_TABLE_DEFINITIONS } from "zudo-composer/hosted-authoring/server";
import { workers } from "../cloudflare.config.ts";

const sha = execFileSync("git", ["rev-parse", "HEAD"], {
  encoding: "utf8",
}).trim();
const root = "dist/packages";
const env = process.env;
const fail = (message) => {
  throw Error(message);
};
async function checksum() {
  const hash = createHash("sha256").update(sha);
  for (const path of (
    await readdir(root, { recursive: true, withFileTypes: true })
  )
    .filter((d) => !d.isDirectory())
    .map((d) => {
      if (!d.isFile()) fail("Invalid artifact entry");
      return d.parentPath + "/" + d.name;
    })
    .sort()) {
    const bytes = await readFile(path);
    hash.update(JSON.stringify([path, bytes.length])).update(bytes);
  }
  return hash.digest("hex");
}
if (process.argv[2] === "hash") {
  console.log(await checksum());
} else if (process.argv[2] === "deploy") {
  if (
    env.GITHUB_REPOSITORY !== "Takazudo/zc-example-shop" ||
    env.GITHUB_EVENT_NAME !== "push" ||
    env.GITHUB_REF !== "refs/heads/main" ||
    sha !== env.GITHUB_SHA ||
    env.VERIFIED_HASH !== (await checksum())
  )
    fail("Artifact or workflow mismatch");
  const account = env.CLOUDFLARE_ACCOUNT_ID;
  if (
    !/^[a-f0-9]{32}$/.test(account) ||
    account !== env.EXPECTED_ACCOUNT_ID ||
    !env.CLOUDFLARE_API_TOKEN
  )
    fail("Account not configured");
  const ids = [env.TEAMS_DB_ID, env.CONTENT_DB_ID, env.AUTHORING_DB_ID];
  const configs = workers(ids);
  if (
    new Set(ids).size !== 3 ||
    ids.some(
      (id) => !id || id.startsWith("00000000-") || !/^[a-f0-9-]{36}$/.test(id),
    )
  )
    fail("Database IDs missing");
  async function cloud(path, body) {
    const response = await fetch(
      "https://api.cloudflare.com/client/v4/accounts/" + account + path,
      {
        redirect: "error",
        method: body ? "POST" : "GET",
        headers: {
          authorization: "Bearer " + env.CLOUDFLARE_API_TOKEN,
          "content-type": "application/json",
        },
        body: body ? JSON.stringify(body) : undefined,
      },
    );
    if (!response.ok) fail("Resource check failed");
    const result = await response.json();
    if (!result.success) fail("Resource unverified");
    return result.result;
  }
  for (const [key, config] of Object.entries(configs)) {
    const { manifest, ...actual } = JSON.parse(
      await readFile(
        root +
          "/" +
          key +
          "/.cloudflare/output/v1/workers/default/worker.config.json",
      ),
    );
    if (
      JSON.stringify(config) !== JSON.stringify(actual) ||
      manifest.mainModule !== "worker.mjs"
    )
      fail("Unexpected Worker config");
  }
  const { DB, CONTENT_DB, AUTHORING_DB, ASSETS } = configs.cms.env;
  const bookmarks = JSON.parse(env.RECOVERY_BOOKMARKS || "{}");
  for (const db of [DB, CONTENT_DB, AUTHORING_DB]) {
    const path = "/d1/database/" + db.id;
    const remote = await cloud(path);
    if (remote.uuid !== db.id || remote.name !== db.name)
      fail("Database mismatch");
    const checkpoint = await cloud(path + "/time_travel/bookmark");
    if (!checkpoint.bookmark || bookmarks[db.name] !== checkpoint.bookmark)
      fail("Refresh recovery evidence before deployment");
  }
  if ((await cloud("/r2/buckets/" + ASSETS.name)).name !== ASSETS.name)
    fail("Bucket mismatch");
  const rows = (
    await cloud("/d1/database/" + DB.id + "/query", {
      sql: "SELECT id, checksum FROM team_migrations ORDER BY id",
    })
  )[0].results;
  if (rows.length !== TEAMS_MIGRATIONS.length) fail("Migration count mismatch");
  for (const migration of TEAMS_MIGRATIONS) {
    if (
      rows.find((r) => r.id === migration.id)?.checksum !==
      (await teamsMigrationChecksum(migration))
    )
      fail("Migration mismatch");
  }
  for (const [db, tables] of [
    [CONTENT_DB, D1_TABLE_DEFINITIONS],
    [AUTHORING_DB, AUTHORING_TABLE_DEFINITIONS],
  ]) {
    const schema = (
      await cloud("/d1/database/" + db.id + "/query", {
        sql: "SELECT name, sql FROM sqlite_schema WHERE type='table'",
      })
    )[0].results.filter(
      (row) => !row.name.startsWith("sqlite_") && !row.name.startsWith("_cf_"),
    );
    if (
      schema.length !== Object.keys(tables).length ||
      schema.some((row) => tables[row.name] !== row.sql)
    )
      fail("Unexpected store schema");
  }
  const workspace = (
    await cloud("/d1/database/" + AUTHORING_DB.id + "/query", {
      sql: "SELECT count(*) AS n FROM authoring_record WHERE domain='installation' AND id='zc-example-shop-hosted' AND json=json_quote('zc-example-shop')",
    })
  )[0].results;
  if (workspace[0]?.n !== 1) fail("Workspace binding mismatch");
  const head = execFileSync("git", ["ls-remote", "origin", "refs/heads/main"], {
    encoding: "utf8",
  }).split(/\s/)[0];
  if (head !== sha) fail("Superseded release");
  for (const key of ["mail", "cms", "visitor"]) {
    console.log("Updating " + key);
    execFileSync(
      "pnpm",
      ["exec", "cf", "deploy", "--prebuilt", "--mode", "production"],
      { cwd: root + "/" + key, stdio: "inherit" },
    );
  }
  const site = "https://zc-example-shop.zudolab.dev",
    cms = "https://zc-example-shop-cms.zudolab.dev";
  const get = async (url, status) => {
    const res = await fetch(url, { redirect: "error" });
    if (res.status !== status) fail("Smoke check failed");
    return res;
  };
  await get(cms + "/ready", 204);
  await get(cms + "/styles/base.css", 401);
  await get(
    cms + "/projects/zc-example-shop/api/authoring/published-content",
    401,
  );
  const page = await (
    await get(site + "/products/ledger-notebook", 200)
  ).text();
  const image = page.match(
    /<img[^>]+src="(\/uploaded-assets\/sha256-([a-f0-9]{64})\.\w+)"/,
  );
  if (!page.includes("<h1") || !image) fail("Product missing");
  const bytes = await (await get(site + image[1], 200)).arrayBuffer();
  if (
    createHash("sha256").update(new Uint8Array(bytes)).digest("hex") !==
    image[2]
  )
    fail("Image mismatch");
  await get(
    site + "/projects/zc-example-shop/api/authoring/published-content",
    404,
  );
} else fail("Choose hash or deploy");

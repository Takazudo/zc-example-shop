import { Miniflare } from "miniflare";
import { readFile, mkdtemp } from "node:fs/promises";
import { resolve, extname } from "node:path";
import { initialize } from "../dist/initialize.mjs";
import seed from "../seed-manifest.json" with { type: "json" };

export const origin = "https://cms.example.test",
  visitor = "https://shop.example.test",
  email = "founder@example.test";
export const base = "/projects/zc-example-shop/api/authoring";
const binding = (type, handler) => ({ type, handler });
const files = (dir) =>
  binding("fetcher", async (req) => {
    const path = new URL(req.url).pathname;
    const file = resolve(dir, "." + path);
    if (!file.startsWith(resolve(dir) + "/"))
      return new Response(null, { status: 404 });
    try {
      return new Response(await readFile(file), {
        headers: {
          "content-type":
            {
              ".js": "application/javascript",
              ".html": "text/html;charset=utf-8",
              ".css": "text/css",
            }[extname(file)] ?? "application/octet-stream",
        },
      });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
export async function runtime(directory, bootstrap = true) {
  const messages = [];
  const settings = {
    AUTH_ORIGIN: origin,
    AUTH_SECRET: "synthetic-example-0123456789-abcdefghij",
    APP_CLIENTS: "[]",
    ...(bootstrap ? { BOOTSTRAP_EMAIL: email } : {}),
  };
  const worker = async (name, env) => ({
    config: {
      name,
      compatibilityDate: "2026-10-01",
      manifest: {
        mainModule: "worker.mjs",
        modules: {
          "worker.mjs": {
            type: "esm",
            contents: await readFile("dist/" + name + ".mjs", "utf8"),
          },
        },
      },
      env,
    },
    dev: {
      outboundService: binding(
        "fetcher",
        () => new Response(null, { status: 599 }),
      ),
    },
  });
  const mf = new Miniflare({
    resourcePersistencePath: directory,
    workers: [
      await worker("visitor", {
        PUBLISHED: { type: "worker", worker: "cms", exportName: "Published" },
        FILES: files("dist/public"),
      }),
      await worker("cms", {
        ...Object.fromEntries(
          Object.entries(settings).map(([k, value]) => [
            k,
            { type: "text", value },
          ]),
        ),
        ...Object.fromEntries(
          ["DB", "CONTENT_DB", "AUTHORING_DB"].map((name) => [
            name,
            { type: "d1", id: "shop-" + name },
          ]),
        ),
        ASSETS: { type: "r2", name: "shop-assets" },
        FILES: files(process.env.SHOP_EDITOR_REFERENCE || "dist-hosted-editor"),
        MAIL: binding("fetcher", async (req) => {
          messages.push(await req.json());
          return new Response(null, { status: 204 });
        }),
      }),
    ].reverse(),
  });
  try {
    const site = await mf.getWorker("visitor");
    const env = {
      ...settings,
      MAIL: { fetch: () => {} },
      ASSETS: await mf.getR2Bucket("ASSETS", "cms"),
    };
    for (const name of ["DB", "CONTENT_DB", "AUTHORING_DB"])
      env[name] = await mf.getD1Database(name, "cms");
    return {
      env,
      messages,
      close: () => mf.dispose(),
      setup: (hash = seed.sha256) =>
        initialize(env, hash, (name) => readFile("images-src/" + name)),
      admin: (path, init = {}) =>
        mf.dispatchFetch(origin + path, { redirect: "manual", ...init }),
      read: (path, init = {}) =>
        site.fetch(visitor + path, {
          redirect: "manual",
          method: init.method ?? "GET",
        }),
    };
  } catch (e) {
    await mf.dispose();
    throw e;
  }
}
export async function temp() {
  return mkdtemp(resolve("test-results/state-"));
}
export async function login(app, address = email) {
  const post = (path, form) =>
    app.admin(path, {
      method: "POST",
      headers: { origin, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(form).toString(),
    });
  const sent = await post("/signin/code", { email: address });
  if (sent.status !== 303) throw Error("sign in " + sent.status);
  for (
    let i = 0;
    i < 100 && !app.messages.findLast((m) => m.email === address);
    i++
  )
    await new Promise((resolve) => setTimeout(resolve, 20));
  const res = await post("/signin/verify", {
    code: app.messages.findLast((m) => m.email === address).code,
  });
  if (res.status !== 303) throw Error("verify " + res.status);
  return res.headers.get("set-cookie").split(";")[0];
}

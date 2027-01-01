import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { runtime, origin, base, temp, login } from "./runtime.mjs";
import { describeSeed } from "../dist/initialize.mjs";
import seed from "../seed-manifest.json" with { type: "json" };
await mkdir("test-results", { recursive: true });
const directory = await temp();
let app = await runtime(directory);

try {
  assert.equal((await app.admin("/ready")).status, 503);
  assert.deepEqual(await describeSeed(), seed);
  await assert.rejects(app.setup("wrong"));
  assert.equal(await app.setup(), "created");
  assert.equal((await app.admin("/ready")).status, 204);
  assert.equal(await app.setup(), "existing");
  console.log("seed and reopen ok");
  const cookie = await login(app);
  console.log("login ok");
  for (const path of seed.paths) {
    const res = await app.read(path);
    assert.equal(res.status, 200, path);
    const html = await res.text();
    assert.ok(
      html.includes("https://zc-example-shop.zudolab.dev" + path),
      path,
    );
    assert.ok(!html.includes("data-composer-target"));
  }
  console.log("21 pages ok");
  for (const path of [
    "/assets/x.js",
    "/styles/base.css",
    base + "/published-content",
    seed.pins[0].url,
  ])
    assert.equal((await app.admin(path)).status, 401, path);
  const admin = (path, init = {}) =>
    app.admin(path, { ...init, headers: { origin, cookie, ...init.headers } });
  const call = async (path, body, headers = {}) => {
    const res = await admin(base + path, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
    const data = await res.text();
    if (res.status !== 200)
      throw Error(path + " " + res.status + " " + data.slice(0, 320));
    return JSON.parse(data);
  };
  const provider = (op, body = {}) =>
    call("/providers/content", body, {
      "x-zudo-composer-operation": op,
      "x-zudo-composer-workspace": "zc-example-shop-hosted",
    });
  for (const path of [
    "/team",
    "/content",
    "/assets",
    "/composer",
    "/projects/zc-example-shop/members",
  ])
    assert.equal((await admin(path)).status, 200, path);
  assert.equal((await admin(base + "/domains/content")).status, 404);
  assert.equal(
    (
      await admin(base + "/providers/content", {
        method: "POST",
        headers: {
          "x-zudo-composer-operation": "read-all",
          "x-zudo-composer-workspace": "elsewhere",
          "content-type": "application/json",
        },
        body: "{}",
      })
    ).status,
    400,
  );
  const plan = await call("/publish/plan", {});
  console.log(plan.counts, plan.models, plan.upToDate);
  assert.ok(plan.upToDate);
  const entries = (await provider("read-all")).result.entries;
  const product = entries.find(
    (e) => e.values["products-slug"] === "ledger-notebook",
  );
  const entry = {
    modelId: "products",
    recordId: product.id,
    providerId: "content-filesystem",
  };
  const view = await provider("editorial-read", {
    entry,
    perspective: "working",
  });
  const save = (title) =>
    provider("editorial-save", {
      entry,
      expected: view.result.value.expected,
      values: { "products-name": title },
      clear: [],
      operationKey: crypto.randomUUID(),
    });
  const result = await save("Synthetic review");
  assert.ok(result.result.ok, JSON.stringify(result).slice(0, 320));
  assert.equal((await save("stale")).result.error.code, "revision-conflict");
  const path = "/products/ledger-notebook";
  assert.ok(
    !(await (await app.read(path)).text()).includes("Synthetic review"),
  );
  assert.ok(
    (
      await call("/pages", { pathname: path, entries: [], without: [] })
    ).html.includes("Synthetic review"),
  );
  const review = await call("/publish/plan", {});
  assert.equal(review.counts.changed, 1);
  assert.equal(
    (await call("/publish/apply", { digest: review.digest })).status,
    "applied",
  );
  assert.equal(
    (await call("/publish/apply", { digest: review.digest })).status,
    "already-applied",
  );
  assert.ok((await (await app.read(path)).text()).includes("Synthetic review"));
  console.log("login, save, conflict, preview, publish and receipt ok");
  for (const pin of seed.pins) {
    const img = await app.read(pin.url);
    assert.equal(img.status, 200);
    const hash = Buffer.from(
      await crypto.subtle.digest("SHA-256", await img.arrayBuffer()),
    ).toString("hex");
    assert.equal(hash, pin.checksum);
  }
  for (const address of [
    "/unknown",
    "/content",
    "/signin",
    "/projects/zc-example-shop/api/authoring/pages",
    "/uploaded-assets/asset-" + seed.pins[0].assetId,
  ])
    assert.equal((await app.read(address)).status, 404);
  assert.equal(
    (await admin("/projects/other/api/authoring/published-content")).status,
    404,
  );
  const form = (path, values) =>
    admin(path, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(values).toString(),
    });
  assert.equal(
    (
      await form("/projects/zc-example-shop/invite", {
        email: "editor@example.test",
      })
    ).status,
    303,
  );
  const invited = await form("/signin/verify", {
    code: app.messages.at(-1).code,
  });
  const member = invited.headers.get("set-cookie").split(";")[0];
  assert.equal(
    (
      await admin("/projects/zc-example-shop/members", {
        headers: { cookie: member },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await admin(base + "/publish/apply", {
        method: "POST",
        headers: { cookie: member, "content-type": "application/json" },
        body: "{}",
      })
    ).status,
    403,
  );
  const upload = await admin(base + "/providers/assets", {
    method: "POST",
    headers: {
      "content-type": "image/png",
      "x-zudo-composer-asset-operation": "upload",
      "x-zudo-composer-asset-file-name": "local.png",
    },
    body: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    ),
  });
  const uploaded = (await upload.json()).result.document;
  const file = uploaded.versions[0].url;
  const image = "/uploaded-assets/asset-" + uploaded.id + "/sha256-" + uploaded.currentVersionId;
  assert.equal((await admin(file)).status, 200);
  assert.equal((await app.read(file)).status, 404);
  console.log("permissions, image pins and private upload ok");
  const revisionId = result.result.value.revisionId;
  const read = async () =>
    (await provider("editorial-read", { entry, perspective: "working" })).result
      .value;
  const edit = async (title) =>
    provider("editorial-save", {
      entry,
      expected: (await read()).expected,
      values: { "products-name": title },
      clear: [],
      operationKey: crypto.randomUUID(),
    });
  await edit("Unapproved one");
  const stale = await call("/publish/plan", {});
  await edit("Unapproved two");
  const failed = await admin(base + "/publish/apply", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ digest: stale.digest }),
  });
  assert.equal(failed.status, 409);
  await app.close();
  app = await runtime(directory, false);
  assert.equal(await app.setup(), "existing");
  assert.ok(JSON.stringify(await read()).includes("Unapproved two"));
  assert.ok(!(await (await app.read(path)).text()).includes("Unapproved"));
  const restored = await provider("editorial-restore", {
    entry,
    revisionId,
    expected: (await read()).expected,
    operationKey: crypto.randomUUID(),
  });
  assert.ok(restored.result.ok);
  assert.equal((await call("/publish/plan", {})).upToDate, true);
  console.log("restart, stale review and restore ok");
  const added = {
    ...product,
    id: "synthetic-product",
    generation: 0,
    lifecycle: "draft",
    values: {
      ...product.values,
      "products-name": "A temporary product",
      "products-slug": "temporary",
      "products-description": "![Temporary image](" + image + ")",
    },
  };
  assert.ok((await provider("put-entry", { record: added })).ok);
  const change = async () => {
    assert.equal((await admin(base + "/domains/content")).status, 404);
    assert.equal(
      (
        await admin(base + "/providers/content", {
          method: "POST",
          headers: {
            "x-zudo-composer-operation": "read-all",
            "x-zudo-composer-workspace": "elsewhere",
            "content-type": "application/json",
          },
          body: "{}",
        })
      ).status,
      400,
    );
    const plan = await call("/publish/plan", {});
    assert.equal(
      (await call("/publish/apply", { digest: plan.digest })).status,
      "applied",
    );
  };
  assert.equal((await app.read("/products/temporary")).status, 404);
  await change();
  const temporary = await app.read("/products/temporary");
  assert.equal(temporary.status, 200);
  assert.ok((await temporary.text()).includes('src="' + file + '"'));
  assert.equal((await app.read(file)).status, 200);
  assert.equal((await app.read(image)).status, 404);
  const fresh = (await provider("read-all")).result.entries.find(
    (e) => e.id === added.id,
  );
  const unpublish = await provider("editorial-unpublish", {
    entry: { ...entry, recordId: fresh.id },
    expectedGeneration: fresh.generation,
  });
  assert.ok(unpublish.result.ok, JSON.stringify(unpublish));
  await change();
  assert.equal((await app.read("/products/temporary")).status, 404);
  assert.equal((await app.read(file)).status, 404);
  assert.equal((await form("/signout", {})).status, 303);
  assert.equal((await admin(base + "/published-content")).status, 401);
  console.log("new route, withdrawal and signout ok");
  const original = app.env.AUTHORING_DB;
  app.env.AUTHORING_DB = app.env.DB;
  await assert.rejects(app.setup());
  app.env.AUTHORING_DB = original;
  await app.env.AUTHORING_DB.prepare(
    "CREATE TABLE unrelated (item TEXT)",
  ).run();
  await assert.rejects(app.setup());
  assert.equal((await app.admin("/ready")).status, 503);
  assert.equal((await app.read(path)).status, 200);
  console.log(
    "misbound and foreign database refused without disturbing publication",
  );
} finally {
  await app.close();
}

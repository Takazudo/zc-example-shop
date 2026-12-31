import { WorkerEntrypoint } from "cloudflare:workers";
import { createTeamsConsole } from "zudo-composer/hosted-teams/console";
import stylesheet from "zudo-composer/hosted-teams/console.css";
import { teamsReady, withProjectMember } from "zudo-composer/hosted-teams";
import {
  createHostedAuthoringServer,
  createHostedSitePages,
  hostedProviderFromContentRecords,
} from "zudo-composer/hosted-authoring/server";
import { openExistingD1HostedStorage } from "zudo-composer/hosted-content/d1";
import {
  canonicalSerialize,
  HostedContentError,
} from "zudo-composer/hosted-content";
import { site } from "../page-metadata";
import { renderDocument } from "../host-document";
import {
  domains,
  verifyWorkspace,
  bytes,
  definition,
  digest,
  identity,
  pinsFor,
  plan,
  projectId,
  projection,
  providerId,
  published,
  readPins,
  savePins,
  visible,
  workspaceId,
} from "./publication";

const basePath = "/projects/" + projectId + "/api/authoring";
const pages = createHostedSitePages({
  project: plan.project,
  manifest: plan.componentPack,
  renderer: { renderDocument },
  overlay: true,
  identity,
});
const unavailable = () => new Response(null, { status: 503 });
const noSeed = () => {
  throw Error("Explicit initialization required");
};
function validateContentField({ value, field }) {
  if (
    typeof value === "string" &&
    (field.kind === "url" || /href/i.test(field.key)) &&
    !/^(?:https:\/\/|\/(?![\/\\])|#)/.test(value)
  )
    return [{ code: "url", message: "Use an HTTPS or site link." }];
  return [];
}
function authoring(env, request, actor) {
  let pins, capture;
  const storage = async () => openExistingD1HostedStorage(env.CONTENT_DB);
  async function authorize(req, action) {
    return withProjectMember(
      req,
      env,
      projectId,
      action === "publish" ? "admin" : "member",
      (user) => ({ actorId: user.userId }),
    );
  }
  const server = createHostedAuthoringServer({
    domains,
    db: env.AUTHORING_DB,
    bucket: env.ASSETS,
    basePath,
    authorize,
    pages,
    seed: noSeed,
    providers: {
      workspaceId,
      validateContentField,
      sourceProject: () => plan.project,
      async readPublished() {
        const {
          version,
          baselineProviders: [{ entries }],
        } = await (await storage()).readHead();
        return { release: version, entries };
      },
    },
    publish: {
      digest,
      createId: () => crypto.randomUUID(),
      now: () => new Date().toISOString(),
      async storage() {
        const db = await storage();
        return {
          ...db,
          async commit(change) {
            await savePins(env.ASSETS, pins);
            const check = await authorize(request, "publish");
            if (check.actorId !== actor.userId)
              throw new HostedContentError("forbidden", "Check membership.");
            if ((await stamp()) !== capture) return false;
            return db.commit(change);
          },
        };
      },
      async source(read) {
        capture = await stamp();
        const head = await (await storage()).readHead();
        const provider = await hostedProviderFromContentRecords(
          await read("content"),
          providerId,
        );
        const order = plan.project.providers.content[0].models.map(
          (model) => model.id,
        );
        provider.models.sort(
          (a, b) => order.indexOf(a.id) - order.indexOf(b.id),
        );
        const known = new Set(
          head.baselineProviders[0].entries.map((e) => e.id),
        );
        const entries = provider.entries.filter(
          (e) => e.lifecycle === "published" || !known.has(e.id),
        );
        const catalog = JSON.parse(
          (await read("assets")).find((r) => r.id === "catalog").json,
        );
        pins = pinsFor([{ ...provider, entries }], catalog, site.image);
        return {
          origin: {
            kind: "hosted-authoring",
            id: projectId,
            captureDigest: capture,
          },
          gitSha: BUILD_SHA,
          definition: await definition(pins),
          basedOn: head.state.baseline,
          providers: [provider],
        };
      },
      async validate(providers) {
        await projection(visible(providers), pins);
        for (const pin of pins) await bytes(env.ASSETS, pin);
        if ((await stamp()) !== capture)
          throw new HostedContentError("baseline-conflict", "Review again.");
      },
    },
  });
  async function stamp() {
    return digest(
      canonicalSerialize(
        await Promise.all(
          ["content", "assets"].map((d) => server.store.head(d)),
        ),
      ),
    );
  }
  return server;
}

const editorPaths =
  /^\/(?:$|(?:content|composer|assets|mapping|sitemapper|site|website-preview)(?:\/.*)?$)/;
async function handle(request, env, ctx) {
  const { pathname, origin } = new URL(request.url);
  if (origin !== env.AUTH_ORIGIN) return new Response(null, { status: 404 });
  if (pathname === "/ready") {
    if (!["GET", "HEAD"].includes(request.method))
      return new Response(null, { status: 405 });
    if (!(await teamsReady(env))) return unavailable();
    const head = await (
      await openExistingD1HostedStorage(env.CONTENT_DB)
    ).readHead();
    await readPins(env.ASSETS, head.state.definition);
    const store = authoring(env, request, null).store;
    await store.initialize(noSeed);
    await verifyWorkspace(store);
    for (const domain of ["content", "assets"])
      if (!(await store.snapshot(domain)).records.length) return unavailable();
    return new Response(null, { status: 204 });
  }
  const teams = createTeamsConsole({
    stylesheet,
    locale: request.headers.get("accept-language")?.startsWith("ja")
      ? "ja"
      : "en",
    projectCreation: "bootstrap-only",
    bootstrapProject: { id: projectId, name: "Nightjar Supply" },
    homePath: "/team",
    editorHref: () => "/content",
  });
  if (pathname !== "/" && !pathname.startsWith(basePath)) {
    const response = await teams.handle(
      pathname === "/team" ? new Request(origin + "/", request) : request,
      env,
      ctx,
    );
    if (response) return response;
  }
  const res = await withProjectMember(
    request,
    env,
    projectId,
    "member",
    async (actor) => {
      if (
        pathname.startsWith(basePath + "/") ||
        pathname.startsWith("/uploaded-assets/")
      ) {
        if (
          !pathname.startsWith("/uploaded-assets/") &&
          !/^\/(?:providers\/(?:assets|content|mapping|sitemapper)|pages|published-content|publish\/(?:access|plan|apply))$/.test(
            pathname.slice(basePath.length),
          )
        )
          return new Response(null, { status: 404 });
        const api = authoring(env, request, actor);
        await verifyWorkspace(api.store);
        return (
          (await api.handle(request)) ??
          (await api.serveAsset(request)) ??
          new Response(null, { status: 404 })
        );
      }
      if (request.method !== "GET" && request.method !== "HEAD")
        return new Response(null, { status: 405 });
      if (pathname.startsWith("/projects/"))
        return new Response(null, { status: 404 });
      const file =
        pathname.startsWith("/assets/") || pathname === "/styles/base.css";
      if (!file && !editorPaths.test(pathname))
        return new Response(null, { status: 404 });
      return env.FILES.fetch(
        new Request(origin + (file ? pathname : "/index.html")),
      );
    },
  );
  if (res.status === 401 && (pathname === "/" || pathname === "/content"))
    return Response.redirect(origin + "/signin?back=/content", 302);
  return res;
}
export default {
  async fetch(request, env, ctx) {
    try {
      const response = await handle(request, env, ctx);
      const res = new Response(response.body, response);
      res.headers.set("cache-control", "private, no-store, no-transform");
      res.headers.set("x-content-type-options", "nosniff");
      return res;
    } catch {
      return unavailable();
    }
  },
};

// Only a named service binding can call this entrypoint. Never forward incoming credentials.
let cached;
export class Published extends WorkerEntrypoint {
  async fetch(request) {
    try {
      const { pathname } = new URL(request.url);
      if (request.method !== "GET") return new Response(null, { status: 405 });
      const head = await (
        await openExistingD1HostedStorage(this.env.CONTENT_DB)
      ).readHead();
      if (cached?.version !== head.version) {
        const pins = await readPins(this.env.ASSETS, head.state.definition);
        const snapshot = await published(head, pins);
        cached = { version: head.version, pins, snapshot };
      }
      const { pins, snapshot, version } = cached;
      if (pathname.startsWith("/uploaded-assets/")) {
        const pin = pins.find((p) => p.url === pathname);
        if (!pin) return new Response(null, { status: 404 });
        return new Response(await bytes(this.env.ASSETS, pin), {
          headers: {
            "content-type": pin.mimeType,
            "cache-control": "no-store",
            "x-content-type-options": "nosniff",
            "content-security-policy": "default-src 'none'; sandbox",
          },
        });
      }
      const route = snapshot.renderData.find((r) => r.pathname === pathname);
      if (!route) return new Response(null, { status: 404 });
      return Response.json({
        route,
        version,
        pins,
        providers: snapshot.providers,
      });
    } catch {
      return unavailable();
    }
  }
}

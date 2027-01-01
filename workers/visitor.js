import { renderDocument } from "../host-document";
import { plan, identity } from "./publication";

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (!["GET", "HEAD"].includes(request.method))
      return new Response(null, { status: 405 });
    if (["/client.js", "/styles/base.css"].includes(pathname))
      return env.FILES.fetch(request);
    const data = await env.PUBLISHED.fetch(
      "https://published.internal" + pathname,
    );
    if (!data.ok || pathname.startsWith("/uploaded-assets/")) return data;
    const { route, version, pins, providers } = await data.json();
    const project = structuredClone(plan.project);
    project.providers.content[0].entries = providers[0].entries;
    const html = await renderDocument({
      purpose: "visitor",
      route,
      project,
      identity: { ...identity, revision: version, pathname },
      targets: [],
      assetPins: pins,
    });
    const json = JSON.stringify(route.composition).replaceAll("<", "\\u003c");
    const document = html
      .replace("<body>", '<body><div id="app">')
      .replace(
        "</body>",
        () =>
          '</div><script id="page" type="application/json">' +
          json +
          '</script><script type="module" src="/client.js"></script></body>',
      );
    return new Response(request.method === "HEAD" ? null : document, {
      headers: {
        "content-type": "text/html;charset=utf-8",
        "cache-control": "no-store",
        "content-security-policy":
          "default-src 'self'; form-action 'none'; connect-src 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; style-src 'self' 'unsafe-inline'",
        "x-content-type-options": "nosniff",
      },
    });
  },
};

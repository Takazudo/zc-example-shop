import {
  canonicalSerialize,
  createPublishedContentReader,
  HostedContentError,
  managedAssets,
  projectHostedSite,
} from "zudo-composer/hosted-content";

import {
  HOSTED_AUTHORING_DOMAINS,
  hostedAssetObjectKey,
} from "zudo-composer/hosted-authoring/server";
import project from "../site-project.json" with { type: "json" };
import manifest from "../dist/manifest.json" with { type: "json" };

export const projectId = "zc-example-shop";
export const workspaceId = projectId + "-hosted";
export const domains = [...HOSTED_AUTHORING_DOMAINS, "installation"];
export async function verifyWorkspace(store) {
  const { records } = await store.snapshot("installation");
  if (
    records.length !== 1 ||
    records[0].id !== workspaceId ||
    JSON.parse(records[0].json) !== projectId
  )
    invalid("Unexpected authoring store.");
}
export const providerId = project.providers.content[0].id;
export const plan = { project, componentPack: manifest };
export const identity = {
  workspaceId,
  packId: manifest.packId,
  packVersion: manifest.packVersion,
  rendererId: "demo-webshop-pack",
  rendererVersion: "1",
  rendererDigest: BUILD_SHA,
};
export const digest = async (value) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest(
        "SHA-256",
        typeof value === "string" ? new TextEncoder().encode(value) : value,
      ),
    ),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
const invalid = (message) => {
  throw new HostedContentError("invalid-value", message);
};
export const visible = (providers) =>
  providers.map((p) => ({
    ...p,
    entries: p.entries.filter((e) => e.lifecycle === "published"),
  }));
const reference =
  /^\/uploaded-assets\/(?:asset-([\w-]+)(?:\/sha256-([a-f0-9]{64}))?|sha256-([a-f0-9]{64})\.\w+)$/;

// A single version per asset, including explicit references in Markdown and the site fallback OG image.
export function pinsFor(providers, catalog, fallback) {
  const candidates = catalog.records
    .filter((r) => r.document.state === "active")
    .map(({ revision, document: d }) => {
      const version = d.versions.find((v) => v.id === d.currentVersionId);
      return {
        providerId: "asset-files",
        assetId: d.id,
        versionId: version.id,
        checksum: version.checksum,
        url: version.url,
        label: d.fileName,
        fileName: d.fileName,
        byteLength: version.byteLength,
        mimeType: version.mimeType,
        metadataRevision: revision,
        headVersionId: version.id,
      };
    });
  const used = new Set(
    managedAssets(providers, candidates).map((a) => a.assetId),
  );
  // Shop prose supports inline link syntax. Resolve image destinations only.
  const images = (text) =>
    Array.from(text.matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g), m => m[1]);
  const prose = providers.flatMap((p) =>
    p.entries.flatMap((e) => {
      const model = p.models.find((m) => m.id === e.modelId);
      return model.document.fields
        .filter(
          (f) => f.kind === "markdown" && typeof e.values[f.id] === "string",
        )
        .flatMap((f) => images(e.values[f.id]));
    }),
  );
  for (const url of [fallback, ...prose]) {
    const match = reference.exec(url);
    if (!match) invalid("Choose an image from Assets.");
    const [, id, version] = match;
    const pin = candidates.find((a) =>
      id
        ? a.assetId === id && (!version || version === a.versionId)
        : a.url === url,
    );
    if (!pin) invalid("An image has no approved version.");
    used.add(pin.assetId);
  }
  const pins = candidates
    .filter((a) => used.has(a.assetId))
    .sort((a, b) => a.assetId.localeCompare(b.assetId));
  if (pins.some((p) => !/^image\/(?:png|jpeg|webp|gif|avif)$/.test(p.mimeType)))
    invalid("Choose an image.");
  return pins;
}

export async function bytes(bucket, pin) {
  const data = await (
    await bucket.get(hostedAssetObjectKey(pin.checksum))
  )?.arrayBuffer();
  if (
    !data ||
    data.byteLength !== pin.byteLength ||
    (await digest(data)) !== pin.checksum
  )
    invalid("Missing or damaged image.");
  return data;
}
export async function projection(providers, pins) {
  const assetLock = {
    schemaVersion: 1,
    providerId: "asset-files",
    mutationToken: await digest(canonicalSerialize(pins)),
    pins: pins.map(({ label, ...pin }) => pin),
  };
  const result = await projectHostedSite({ ...plan, assetLock }, providers);
  if (result.status !== "ready")
    invalid(
      result.diagnostics
        .slice(0, 3)
        .map((d) => d.message)
        .join("\n"),
    );
  return result.routes;
}
export async function definition(pins) {
  return projectId + "-" + (await digest(canonicalSerialize(pins)));
}
export async function savePins(bucket, pins) {
  const id = await definition(pins);
  for (const pin of pins) await bytes(bucket, pin);
  await bucket.put("pins/" + id, canonicalSerialize(pins), {
    onlyIf: { etagDoesNotMatch: "*" },
  });
  return readPins(bucket, id);
}
export async function readPins(bucket, id) {
  if (!id.startsWith(projectId + "-")) invalid("Wrong site.");
  const pins = await (await bucket.get("pins/" + id))?.json();
  if (!pins || (await definition(pins)) !== id)
    invalid("Missing publication manifest.");
  return pins;
}
export async function published(head, pins) {
  if (
    head.baselineProviders.length !== 1 ||
    head.baselineProviders[0].providerId !== providerId ||
    (await digest(canonicalSerialize(head.baselineProviders))) !==
      head.state.baseline.contentDigest
  )
    invalid("Invalid published baseline.");
  return createPublishedContentReader({
    siteId: projectId,
    head: async () => head,
    assets: pins,
    digest,
    project: (providers) => projection(providers, pins),
    routes: (routes) =>
      routes.map(({ pathname }) => ({
        path: pathname,
        routeId: pathname,
        entries: [],
      })),
  }).published();
}

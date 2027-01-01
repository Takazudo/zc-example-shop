import {
  applyTeamsMigrations,
  teamsReady,
  TEAMS_TABLES,
  TEAMS_LEDGER_TABLE,
} from "zudo-composer/hosted-teams";
import {
  classifyD1Database,
  initializeD1Database,
  openExistingD1HostedStorage,
} from "zudo-composer/hosted-content/d1";
import { canonicalSerialize } from "zudo-composer/hosted-content";
import {
  createD1HostedAuthoringStore,
  contentRecordsFromHostedProvider,
  hostedAssetObjectKey,
} from "zudo-composer/hosted-authoring/server";
import catalog from "../cms/assets/catalog.json" with { type: "json" };
import { site } from "../page-metadata";
import {
  domains,
  verifyWorkspace,
  projectId,
  workspaceId,
  plan,
  projection,
  pinsFor,
  digest,
  definition,
  savePins,
  readPins,
  bytes,
} from "../workers/publication.js";

const [{ id, entries, models }] = plan.project.providers.content;
const providers = [{ providerId: id, entries, models }];
export async function describeSeed() {
  const pins = pinsFor(providers, catalog, site.image);
  const routes = await projection(providers, pins);
  const manifest = {
    site: site.origin,
    project: await digest(canonicalSerialize(plan)),
    catalog: await digest(canonicalSerialize(catalog)),
    pins,
    paths: routes.map((r) => r.pathname).sort(),
    contentDigest: await digest(canonicalSerialize(providers)),
  };
  return { ...manifest, sha256: await digest(canonicalSerialize(manifest)) };
}

const tables = async (db) =>
  (
    await db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'",
      )
      .all()
  ).results.map((r) => r.name);
const refuse = () => {
  throw Error(
    "Initialization refused. Inspect the approved manifest and all three databases.",
  );
};
export async function initialize(env, approved, load) {
  const seed = await describeSeed();
  if (seed.sha256 !== approved) refuse();
  const db = await classifyD1Database(env.CONTENT_DB);
  const teams = await tables(env.DB),
    drafts = await tables(env.AUTHORING_DB);
  const workspace = createD1HostedAuthoringStore(env.AUTHORING_DB, { domains });
  if (db.kind === "current" && teams.length && drafts.length) {
    if (
      teams.some((t) => ![...TEAMS_TABLES, TEAMS_LEDGER_TABLE].includes(t)) ||
      !(await teamsReady(env))
    )
      refuse();
    const head = await (
      await openExistingD1HostedStorage(env.CONTENT_DB)
    ).readHead();
    for (const pin of await readPins(env.ASSETS, head.state.definition))
      await bytes(env.ASSETS, pin);
    await workspace.initialize(refuse);
    await verifyWorkspace(workspace);
    await workspace.snapshot("content");
    await workspace.snapshot("assets");
    return "existing";
  }
  if (
    db.kind !== "empty" ||
    teams.length ||
    drafts.length ||
    (await env.ASSETS.list({ limit: 1 })).objects.length
  )
    refuse();
  const sources = [];
  for (const pin of seed.pins) {
    const data = await load(pin.fileName);
    if ((await digest(data)) !== pin.checksum) refuse();
    sources.push([pin, data]);
  }
  for (const [pin, data] of sources)
    await env.ASSETS.put(hostedAssetObjectKey(pin.checksum), data, {
      onlyIf: { etagDoesNotMatch: "*" },
    });
  await savePins(env.ASSETS, seed.pins);
  const state = {
    draftRevision: crypto.randomUUID(),
    baseline: { gitSha: BUILD_SHA, contentDigest: seed.contentDigest },
    definition: await definition(seed.pins),
    integrationFence: 0,
    providers,
  };
  await initializeD1Database(env.CONTENT_DB, {
    state,
    baselineProviders: providers,
    receipts: [],
    snapshots: [],
    publications: [],
    revisions: [],
  });
  const head = await (
    await openExistingD1HostedStorage(env.CONTENT_DB)
  ).readHead();
  await workspace.initialize(async () => ({
    content: await contentRecordsFromHostedProvider(head.baselineProviders[0]),
    installation: [{ id: workspaceId, json: JSON.stringify(projectId) }],
    assets: [{ id: "catalog", json: JSON.stringify(catalog) }],
  }));
  await applyTeamsMigrations(env.DB);
  return "created";
}

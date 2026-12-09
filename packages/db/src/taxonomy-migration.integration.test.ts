import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import pg from "pg";
import { describe, it, expect } from "vitest";
const enabled = process.env.TOWNHAWLL_DB_INTEGRATION === "1";
const migration = "20261116000000_manage_catalogue_taxonomy";
const root = new URL("../prisma/migrations/", import.meta.url);
async function isolated(run: (client: pg.Client) => Promise<void>) {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    !url.pathname.endsWith("_test")
  )
    throw new Error(
      "Migration tests require a disposable local *_test database.",
    );
  const name = "taxonomy_upgrade_" + randomUUID().replaceAll("-", "") + "_test";
  if (!/^taxonomy_upgrade_[a-f0-9]{32}_test$/.test(name))
    throw new Error("Invalid isolated test name.");
  const administrator = new pg.Client({ connectionString: url.toString() });
  await administrator.connect();
  let client: pg.Client | undefined,
    created = false;
  try {
    await administrator.query(`CREATE DATABASE "${name}"`);
    created = true;
    url.pathname = "/" + name;
    client = new pg.Client({ connectionString: url.toString() });
    await client.connect();
    const dirs = (await readdir(root, { withFileTypes: true }))
      .filter((d) => d.isDirectory() && d.name < migration)
      .map((d) => d.name)
      .sort();
    for (const dir of dirs)
      await client.query(
        await readFile(new URL(dir + "/migration.sql", root), "utf8"),
      );
    await run(client);
  } finally {
    await client?.end();
    if (created) await administrator.query(`DROP DATABASE "${name}"`);
    await administrator.end();
  }
}
describe.skipIf(!enabled)("taxonomy upgrade safety", () => {
  it(
    "preserves old primary IDs, canonical relationships, excluded history and exact draft JSON",
    async () =>
      isolated(async (client) => {
        await client.query(
          "INSERT INTO genres(id,name,slug) VALUES ('old_action','Action','action')",
        );
        await client.query(
          "INSERT INTO keywords(id,name,slug,type) VALUES ('old_spy','Spy','espionage','KEYWORD'),('old_betrayal','Betrayal','betrayal','KEYWORD')",
        );
        await client.query(
          "INSERT INTO titles(id,type,title,slug,updated_at) VALUES ('old_title','MOVIE','Upgrade fixture','upgrade-fixture-2020',CURRENT_TIMESTAMP),('other_title','MOVIE','Second fixture','second-fixture-2020',CURRENT_TIMESTAMP)",
        );
        await client.query(
          "INSERT INTO title_genres(title_id,genre_id) VALUES ('old_title','old_action')",
        );
        await client.query(
          "INSERT INTO title_keywords(title_id,keyword_id) VALUES ('old_title','old_spy'),('old_title','old_betrayal')",
        );
        await client.query(
          "INSERT INTO users(id,email,updated_at) VALUES ('old_editor','migration-editor@example.test',CURRENT_TIMESTAMP)",
        );
        const data = {
            version: 1,
            source: {
              title: {
                identity: { provider: "TMDB", entity: "movie", id: "123" },
                type: "MOVIE",
              },
            },
            edits: {
              canonicalTaxonomy: {
                genreIds: ["genres:action"],
                keywordIds: ["keywords:espionage"],
                keywordEvidence: [],
              },
              editorNote: "Preserve exact data",
            },
          },
          id = randomUUID();
        await client.query(
          "INSERT INTO editorial_import_drafts(id,creator_id,last_editor_id,provider,provider_entity,provider_external_id,title_type,data,updated_at) VALUES ($1,'old_editor','old_editor','TMDB','movie','123','MOVIE',$2,CURRENT_TIMESTAMP)",
          [id, JSON.stringify(data)],
        );
        await client.query(
          await readFile(new URL(migration + "/migration.sql", root), "utf8"),
        );
        expect(
          (
            await client.query(
              "SELECT stable_id FROM genres WHERE id='old_action'",
            )
          ).rows,
        ).toEqual([{ stable_id: "genres:action" }]);
        expect(
          (
            await client.query(
              "SELECT stable_id FROM keywords WHERE id='old_spy'",
            )
          ).rows,
        ).toEqual([{ stable_id: "keywords:espionage" }]);
        expect(
          (
            await client.query(
              "SELECT status FROM keywords WHERE id='old_betrayal'",
            )
          ).rows,
        ).toEqual([{ status: "RETIRED" }]);
        expect(
          (
            await client.query(
              "SELECT COUNT(*)::int count FROM title_keywords WHERE title_id='old_title'",
            )
          ).rows,
        ).toEqual([{ count: 2 }]);
        expect(
          (
            await client.query(
              "SELECT data,revision FROM editorial_import_drafts WHERE id=$1",
              [id],
            )
          ).rows,
        ).toEqual([{ data, revision: 0 }]);
        expect(
          (
            await client.query(
              "SELECT COUNT(*)::int count FROM genres WHERE status='ACTIVE'",
            )
          ).rows,
        ).toEqual([{ count: 34 }]);
        expect(
          (
            await client.query(
              "SELECT COUNT(*)::int count FROM keywords WHERE status='ACTIVE'",
            )
          ).rows,
        ).toEqual([{ count: 105 }]);
        await expect(
          client.query(
            "INSERT INTO title_keywords(title_id,keyword_id) VALUES ('other_title','old_betrayal')",
          ),
        ).rejects.toThrow();
      }),
    20000,
  );
  it(
    "rolls back the entire upgrade on ambiguous existing identities instead of creating another Spy",
    async () =>
      isolated(async (client) => {
        await client.query(
          "INSERT INTO keywords(id,name,slug,type) VALUES ('existing_spy','Spy','spy','KEYWORD')",
        );
        await expect(
          client.query(
            await readFile(new URL(migration + "/migration.sql", root), "utf8"),
          ),
        ).rejects.toThrow("Taxonomy bootstrap identity conflict");
        await client.query("ROLLBACK");
        expect(
          (await client.query("SELECT id,name,slug FROM keywords")).rows,
        ).toEqual([{ id: "existing_spy", name: "Spy", slug: "spy" }]);
        expect(
          (
            await client.query(
              "SELECT COUNT(*)::int count FROM information_schema.columns WHERE table_name='keywords' AND column_name='stable_id'",
            )
          ).rows,
        ).toEqual([{ count: 0 }]);
      }),
    20000,
  );
});

import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import pg from "pg";
import { describe, it, expect } from "vitest";

const enabled = process.env.TOWNHAWLL_DB_INTEGRATION === "1";
describe.skipIf(!enabled)("AI operation migration safety", () => {
  it("upgrades the previous schema without rewriting saved drafts, taxonomy or catalogue records", async () => {
    const url = new URL(process.env.DATABASE_URL ?? "");
    if (
      !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
      !url.pathname.endsWith("_test")
    )
      throw new Error("Use an isolated local *_test database.");
    const name = "ai_upgrade_" + randomUUID().replaceAll("-", "") + "_test";
    if (!/^ai_upgrade_[a-f0-9]{32}_test$/.test(name))
      throw new Error("Unsafe test name.");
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
      const root = new URL("../prisma/migrations/", import.meta.url),
        target = "20261117000000_ai_enrichment_foundation";
      for (const dir of (await readdir(root, { withFileTypes: true }))
        .filter((d) => d.isDirectory() && d.name < target)
        .sort((a, b) => a.name.localeCompare(b.name)))
        await client.query(
          await readFile(new URL(dir.name + "/migration.sql", root), "utf8"),
        );
      await client.query(
        "INSERT INTO users(id,email,updated_at) VALUES ('ai_upgrade_actor','ai-upgrade@example.test',CURRENT_TIMESTAMP)",
      );
      await client.query(
        "INSERT INTO titles(id,type,title,slug,updated_at) VALUES ('ai_upgrade_title','MOVIE','Migration fixture','migration-fixture-2020',CURRENT_TIMESTAMP)",
      );
      await client.query(
        "INSERT INTO title_genres(title_id,genre_id) SELECT 'ai_upgrade_title',id FROM genres WHERE slug='action'",
      );
      await client.query(
        "INSERT INTO editorial_import_drafts(id,creator_id,last_editor_id,provider,provider_entity,provider_external_id,title_type,data,updated_at) VALUES ($1,'ai_upgrade_actor','ai_upgrade_actor','TMDB','movie','123','MOVIE',$2,CURRENT_TIMESTAMP)",
        [
          randomUUID(),
          JSON.stringify({
            version: 1,
            source: {
              title: {
                title: "Unchanged evidence",
                type: "MOVIE",
                identity: { provider: "TMDB", entity: "movie", id: "123" },
              },
            },
            edits: { manual: "Saved correction" },
          }),
        ],
      );
      const before = await client.query(
        "SELECT (SELECT md5(string_agg(data::text||revision::text,'' ORDER BY id)) FROM editorial_import_drafts) AS drafts, (SELECT md5(string_agg(id||name||slug,'' ORDER BY id)) FROM genres) AS genres, (SELECT md5(string_agg(id||name||slug,'' ORDER BY id)) FROM keywords) AS keywords",
      );
      await client.query(
        await readFile(new URL(target + "/migration.sql", root), "utf8"),
      );
      const after = await client.query(
        "SELECT (SELECT md5(string_agg(data::text||revision::text,'' ORDER BY id)) FROM editorial_import_drafts) AS drafts, (SELECT md5(string_agg(id||name||slug,'' ORDER BY id)) FROM genres) AS genres, (SELECT md5(string_agg(id||name||slug,'' ORDER BY id)) FROM keywords) AS keywords",
      );
      expect(after.rows).toEqual(before.rows);
      expect(
        (
          await client.query(
            "SELECT count(*)::int AS n FROM title_genres WHERE title_id='ai_upgrade_title'",
          )
        ).rows,
      ).toEqual([{ n: 1 }]);
      expect(
        (
          await client.query(
            "SELECT count(*)::int AS n FROM ai_enrichment_operations",
          )
        ).rows,
      ).toEqual([{ n: 0 }]);
      const historicalOperation = randomUUID(),
        historicalAttempt = randomUUID();
      await client.query(
        `INSERT INTO ai_enrichment_operations(id,draft_id,actor_id,task,draft_revision,target_identity,target_key,input_fingerprint,configuration,configuration_fingerprint,prompt_version,policy_version,output_contract,output_schema_fingerprint,reuse_fingerprint,idempotency_key,model,credential_id,request_id,updated_at)
        SELECT $1,id,'ai_upgrade_actor','KEYWORDS',revision,'{"provider":"TMDB","entity":"movie","id":"123"}','TMDB:movie:123',repeat('a',64),'{"credentialId":"legacy-key"}',repeat('b',64),'v1','v1','v1',repeat('c',64),repeat('d',64),'legacy-idempotency','openai/gpt-oss-120b','legacy-key','legacy-request',CURRENT_TIMESTAMP FROM editorial_import_drafts`,
        [historicalOperation],
      );
      await client.query(
        `INSERT INTO ai_provider_attempts(id,operation_id,sequence,lease_epoch,provider,model,credential_id,request_id,started_at) VALUES ($1,$2,1,1,'GROQ','openai/gpt-oss-120b','legacy-key','legacy-request',CURRENT_TIMESTAMP)`,
        [historicalAttempt, historicalOperation],
      );
      await client.query(
        await readFile(
          new URL("20261117010000_groq_credential_routing/migration.sql", root),
          "utf8",
        ),
      );
      expect(
        (
          await client.query(
            "SELECT credential_id,idempotency_key,configuration FROM ai_enrichment_operations WHERE id=$1",
            [historicalOperation],
          )
        ).rows,
      ).toEqual([
        {
          credential_id: "legacy-key",
          idempotency_key: "legacy-idempotency",
          configuration: { credentialId: "legacy-key" },
        },
      ]);
      expect(
        (
          await client.query(
            "SELECT credential_id,organization_id,project_id,total_tokens,status FROM ai_provider_attempts WHERE id=$1",
            [historicalAttempt],
          )
        ).rows,
      ).toEqual([
        {
          credential_id: "legacy-key",
          organization_id: null,
          project_id: null,
          total_tokens: null,
          status: "STARTED",
        },
      ]);
    } finally {
      await client?.end();
      if (created) await administrator.query(`DROP DATABASE "${name}"`);
      await administrator.end();
    }
  }, 30000);
});

import { readFile } from "node:fs/promises";
import pg from "pg";

const client = new pg.Client({ connectionString: process.env.DATABASE_URL_UNPOOLED });
await client.connect();
await client.query(await readFile(new URL("./schema.sql", import.meta.url), "utf8"));
await client.end();
console.log("Schema applied");

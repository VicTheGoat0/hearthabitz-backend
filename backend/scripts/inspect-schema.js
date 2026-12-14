#!/usr/bin/env node
const pool = require("../src/db");

async function inspectSchema() {
    console.log("🔍 Inspecting health_data table schema...");
    const client = await pool.connect();
    try {
        const res = await client.query(`
      SELECT column_name, data_type 
      FROM information_schema.columns 
      WHERE table_name = 'health_data';
    `);
        console.log("Columns found:");
        res.rows.forEach(r => console.log(` - ${r.column_name} (${r.data_type})`));

        // Check for constraints/indices
        const indices = await client.query(`
      SELECT indexname, indexdef 
      FROM pg_indexes 
      WHERE tablename = 'health_data';
    `);
        console.log("\nIndices found:");
        indices.rows.forEach(r => console.log(` - ${r.indexname}: ${r.indexdef}`));

    } catch (err) {
        console.error("❌ Schema inspection failed:", err);
    } finally {
        client.release();
        pool.end();
    }
}

inspectSchema();

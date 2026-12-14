#!/usr/bin/env node
const pool = require("../src/db");

async function fixConstraint() {
    console.log("🔧 Fixing Unique Constraint...");
    const client = await pool.connect();
    try {
        // 1. Deduplicate: Keep only the latest entry per user per day
        console.log("   Removing duplicates...");
        await client.query(`
      DELETE FROM health_data a USING health_data b
      WHERE a.id < b.id
      AND a.user_id = b.user_id
      AND a.date_key = b.date_key;
    `);

        // 2. Create Index
        console.log("   Creating Unique Index...");
        await client.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_health_data_user_date 
      ON health_data(user_id, date_key);
    `);

        console.log("✅ Constraint fixed! Upserts should work now.");

    } catch (err) {
        console.error("❌ Fix failed:", err);
    } finally {
        client.release();
        pool.end();
    }
}

fixConstraint();

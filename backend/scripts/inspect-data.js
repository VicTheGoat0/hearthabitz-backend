#!/usr/bin/env node
const pool = require("../src/db");

async function inspect() {
    console.log("🔍 Connecting to database...");
    const client = await pool.connect();
    try {
        const res = await client.query("SELECT * FROM health_data ORDER BY submitted_at DESC LIMIT 5;");
        console.log(`\n📊 Health Data (Last ${res.rows.length} entries):`);
        console.log("==========================================");
        res.rows.forEach(row => {
            console.log(`ID: ${row.id}`);
            console.log(`User ID: ${row.user_id}`);
            console.log(`Date Key: ${row.date_key}`);
            console.log(`Submitted: ${row.submitted_at}`);
            console.log("Payload:", JSON.stringify(row.payload, null, 2)); // Pretty print JSON
            console.log("------------------------------------------");
        });
        if (res.rows.length === 0) {
            console.log("No data found.");
        }
    } catch (err) {
        console.error("Error inspecting data:", err);
    } finally {
        client.release();
        pool.end(); // Close connection to exit script
    }
}

inspect();

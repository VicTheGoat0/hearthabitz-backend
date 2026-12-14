#!/usr/bin/env node
const pool = require("../src/db");

async function inspectUsers() {
    console.log("🔍 Connecting to database...");
    const client = await pool.connect();
    try {
        const res = await client.query("SELECT id, username FROM users LIMIT 10;");
        console.log(`\n👥 Users (Last ${res.rows.length}):`);
        console.log("==========================================");
        res.rows.forEach(row => {
            console.log(`ID: ${row.id}`);
            console.log(`Username: ${row.username}`);
            console.log("------------------------------------------");
        });
        if (res.rows.length === 0) {
            console.log("No users found. Database might be empty.");
        }
    } catch (err) {
        console.error("Error inspecting users:", err);
    } finally {
        client.release();
        pool.end();
    }
}

inspectUsers();

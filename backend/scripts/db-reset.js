#!/usr/bin/env node
/* eslint-disable no-console */
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

function run(command, args, { cwd }) {
  const result = spawnSync(command, args, { cwd, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Command failed: ${command} ${args.join(" ")}`);
  }
}

function hasCommand(command, args) {
  const result = spawnSync(command, args, { stdio: "ignore" });
  return result.status === 0;
}

function main() {
  if (process.env.NODE_ENV === "production") {
    console.error("Refusing to reset DB in production (NODE_ENV=production).");
    process.exit(1);
  }

  const backendDir = path.resolve(__dirname, "..");
  const dataDir = path.join(backendDir, ".postgres");

  const useDockerCompose = hasCommand("docker", ["compose", "version"]);
  const composeCmd = useDockerCompose ? ["docker", ["compose"]] : ["docker-compose", []];
  const [cmd, baseArgs] = composeCmd;
  const composeArgs = [...baseArgs, "-f", "docker-compose.yml"];

  console.log("This will DELETE your local Postgres data for roohi-yoga-react/backend.");
  console.log(`Data dir: ${dataDir}`);
  console.log("");

  // 1) Stop containers
  console.log("Stopping postgres...");
  run(cmd, [...composeArgs, "down"], { cwd: backendDir });

  // 2) Delete data dir
  if (fs.existsSync(dataDir)) {
    const stat = fs.statSync(dataDir);
    if (!stat.isDirectory()) {
      throw new Error(`Expected ${dataDir} to be a directory.`);
    }
    console.log("Deleting data directory...");
    fs.rmSync(dataDir, { recursive: true, force: true });
  } else {
    console.log("No data directory found; skipping delete.");
  }

  // 3) Start containers
  console.log("Starting postgres...");
  run(cmd, [...composeArgs, "up", "-d"], { cwd: backendDir });

  console.log("Done. Postgres will re-initialize on first backend start.");
}

main();


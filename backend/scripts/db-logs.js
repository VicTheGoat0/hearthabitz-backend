#!/usr/bin/env node
/* eslint-disable no-console */
const { spawnSync } = require("child_process");
const path = require("path");

function hasCommand(command, args) {
  const result = spawnSync(command, args, { stdio: "ignore" });
  return result.status === 0;
}

function run(command, args, { cwd }) {
  const result = spawnSync(command, args, { cwd, stdio: "inherit" });
  if (result.error) throw result.error;
  process.exit(result.status ?? 0);
}

function main() {
  const backendDir = path.resolve(__dirname, "..");
  const useDockerCompose = hasCommand("docker", ["compose", "version"]);
  const composeCmd = useDockerCompose ? ["docker", ["compose"]] : ["docker-compose", []];
  const [cmd, baseArgs] = composeCmd;
  const composeArgs = [...baseArgs, "-f", "docker-compose.yml"];

  console.log("Tailing Postgres logs (Ctrl+C to stop)...");
  run(cmd, [...composeArgs, "logs", "-f", "postgres"], { cwd: backendDir });
}

main();


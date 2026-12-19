import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const REPO = "RMahshie/stratagc-clio-import";
const KEY = join(homedir(), ".tauri", "stratagc-clio-import.key");
const APP_NAME = "StrataGC Clio Import";
const BUNDLE = "src-tauri/target/release/bundle";
const STAGE = "release-staging";

function fail(text) {
  console.error(text);
  process.exit(1);
}

function run(command, args, extraEnv = {}) {
  execFileSync(command, args, { stdio: "inherit", env: { ...process.env, ...extraEnv } });
}

function setVersion(path, version) {
  const json = JSON.parse(readFileSync(path, "utf8"));
  json.version = version;
  writeFileSync(path, JSON.stringify(json, null, 2) + "\n");
}

const [version, notes] = process.argv.slice(2);
if (!/^\d+\.\d+\.\d+$/.test(version ?? "")) fail('Usage: npm run release -- 0.2.0 "What changed"');
if (!existsSync(KEY)) fail(`No signing key at ${KEY}. Restore it from 1Password first.`);
if (execFileSync("git", ["status", "--porcelain"]).toString().trim()) fail("Commit or stash your changes first.");

setVersion("src-tauri/tauri.conf.json", version);
setVersion("package.json", version);
run("npm", ["test"]);
run("npm", ["run", "tauri", "build"], {
  TAURI_SIGNING_PRIVATE_KEY: readFileSync(KEY, "utf8"),
  TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "",
});

// GitHub turns spaces in asset names into dots, so assets get names without spaces.
const tarName = `StrataGC-Clio-Import_${version}_aarch64.app.tar.gz`;
const dmgName = `StrataGC-Clio-Import_${version}_aarch64.dmg`;
rmSync(STAGE, { recursive: true, force: true });
mkdirSync(STAGE);
copyFileSync(`${BUNDLE}/macos/${APP_NAME}.app.tar.gz`, join(STAGE, tarName));
copyFileSync(`${BUNDLE}/dmg/${APP_NAME}_${version}_aarch64.dmg`, join(STAGE, dmgName));
writeFileSync(
  join(STAGE, "latest.json"),
  JSON.stringify(
    {
      version,
      notes: notes ?? "",
      pub_date: new Date().toISOString(),
      platforms: {
        "darwin-aarch64": {
          signature: readFileSync(`${BUNDLE}/macos/${APP_NAME}.app.tar.gz.sig`, "utf8"),
          url: `https://github.com/${REPO}/releases/download/v${version}/${tarName}`,
        },
      },
    },
    null,
    2,
  ),
);

if (execFileSync("git", ["status", "--porcelain"]).toString().trim()) {
  run("git", ["commit", "-am", `Release v${version}`]);
}
run("git", ["push"]);
run("gh", [
  "release",
  "create",
  `v${version}`,
  "--repo",
  REPO,
  "--title",
  `v${version}`,
  "--notes",
  notes || `Version ${version}`,
  join(STAGE, dmgName),
  join(STAGE, tarName),
  join(STAGE, "latest.json"),
]);

#!/usr/bin/env node
// Runs before `npm publish` (prepublishOnly). npm users can only install dependencies that
// resolve from the registry or from a pinned git commit, so this refuses:
//   - local paths (file:, link:, ./, ../), which exist only on the publisher's machine
//   - git dependencies that are not pinned to a full commit SHA on the audityxe repo
//     (branches and tags can move, so they would change what users install)
const pkg = require("../package.json");

const ALLOWED_GIT = /^git\+https:\/\/github\.com\/zelvior\/audityxe\.git#[0-9a-f]{40}$/;
const LOCAL = /^(file:|link:|\.{1,2}\/)/;

const problems = Object.entries({ ...pkg.dependencies, ...pkg.optionalDependencies })
  .filter(([name, spec]) => {
    const s = String(spec);
    if (LOCAL.test(s)) return true;
    if (s.includes("git") && !ALLOWED_GIT.test(s)) return true;
    return false;
  });

if (problems.length) {
  console.error("Refusing to publish audityxe-mcp. These dependencies would not install for users:");
  for (const [name, spec] of problems) console.error(`  ${name}: ${spec}`);
  console.error("Use a published npm version, or a git URL pinned to a full commit SHA on github.com/zelvior/audityxe.");
  process.exit(1);
}
console.log("Dependency check passed: every dependency is a published version or a pinned commit.");

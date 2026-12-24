#!/usr/bin/env node
// Runs before `npm publish` (prepublishOnly). Refuses to publish while any
// dependency still points at a local path, because npm users could not
// install it. Publish audityxe-cli to npm first, then depend on that version.
const pkg = require("../package.json");
const local = Object.entries({ ...pkg.dependencies, ...pkg.optionalDependencies })
  .filter(([, spec]) => /^(file:|link:|\.{1,2}\/)/.test(String(spec)));
if (local.length) {
  console.error("Refusing to publish audityxe-mcp: local dependencies found:");
  for (const [name, spec] of local) console.error(`  ${name}: ${spec}`);
  console.error("Publish the referenced package to npm and depend on its published version.");
  process.exit(1);
}
console.log("Dependency check passed: all dependencies are published versions.");

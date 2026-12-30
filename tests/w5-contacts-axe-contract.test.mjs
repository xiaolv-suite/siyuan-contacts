/* W5-A2 契约守门：contacts UI Regression 必须保留真实 axe-core critical/serious=0 门禁。 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));
const axeScript = readFileSync(resolve(root, "scripts/e2e/ui-axe.mjs"), "utf8");
const auditPage = readFileSync(resolve(root, "scripts/e2e/ui/axe-audit.js"), "utf8");
const ci = readFileSync(resolve(root, ".github/workflows/ci.yml"), "utf8");

assert.equal(pkg.devDependencies?.["axe-core"], "^4.14.1", "axe-core must stay a devDependency at ^4.14.1");
assert.equal(Boolean(pkg.dependencies?.["axe-core"]), false, "axe-core must not ship as a runtime dependency");
assert.equal(pkg.scripts?.["test:axe"], "node scripts/e2e/ui-axe.mjs", "test:axe must keep the standalone CDP axe entry");
assert.match(axeScript, /require\.resolve\("axe-core\/axe\.min\.js"\)/, "CDP axe script must load the local axe-core bundle");
assert.match(axeScript, /const BLOCKING_IMPACTS = new Set\(\["critical", "serious"\]\)/, "only critical and serious axe impacts may block");
assert.match(axeScript, /Page\.addScriptToEvaluateOnNewDocument/, "axe-core must be injected through Chrome CDP");
assert.match(axeScript, /desktop-light[\s\S]*desktop-dark[\s\S]*mobile-light[\s\S]*mobile-dark/, "desktop/mobile light/dark passes must all be scanned");
assert.match(axeScript, /scannedScenarios !== expected/, "all expected scenarios must be scanned");
assert.match(auditPage, /window\.axe\.run\(document\.body, \{ resultTypes: \["violations"\] \}\)/, "audit page must run axe-core on the real rendered DOM");
assert.match(auditPage, /\["home"[\s\S]*\["people"[\s\S]*\["person-detail"[\s\S]*\["settings"[\s\S]*\["capture-dialog"/, "audit page must keep the representative production surfaces");
assert.match(ci, /ui-regression-commands:[\s\S]*?\n\s*pnpm test:axe/, "CI UI regression job must run test:axe");

console.log("W5-A2 contacts axe contract checks passed.");

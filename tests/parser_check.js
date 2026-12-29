// node tests/parser_check.js app-data.js odgovor1.json [...]  -> JSON koji parser.js napravi od praznih porudzbina
const fs = require("fs"), path = require("path");
const Parser = require(path.join(__dirname, "..", "parser.js"));
const [appData, ...files] = process.argv.slice(2);
const D = JSON.parse(fs.readFileSync(appData, "utf8").replace(/^window\.DATA=/, "").replace(/;\s*$/, ""));
for (const k of ["orders", "accounts", "profiles", "routes", "trains", "relations", "pass_products", "pass_tiers", "pass_categories"]) D[k] = [];
D.stations = D.stations.filter(s => s.in_catalog);
const results = files.map(f => Parser.parse(fs.readFileSync(f, "utf8")));
const first = results.map(r => Parser.merge(D, [r]));
const again = results.map(r => Parser.merge(D, [r]));     // isti odgovor drugi put ne sme nista da udvostruci
process.stdout.write(JSON.stringify({ D, first, again, errors: results.flatMap(r => r.errors) }));

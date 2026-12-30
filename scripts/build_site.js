// Prépare le dossier publié : contenu de site/ à la racine, données dans
// data/json/, et une redirection pour chaque ancienne adresse en /site/.
// Usage : node scripts/build_site.js <dossier de sortie>
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");

// Conserve les paramètres et l'ancre : une journée partagée s'ouvre toujours.
function legacyPage(name) {
  const target = "../" + (name === "index.html" ? "" : name);
  return `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Puy du Fou — Programmes (non officiel)</title>
<script>location.replace("${target}" + location.search + location.hash);</script>
</head>
<body>
<p>Cette page a changé d'adresse : <a href="${target}">ouvrir la page</a>.</p>
</body>
</html>
`;
}

function build(out) {
  const site = path.join(ROOT, "site");
  fs.cpSync(site, out, { recursive: true });
  fs.cpSync(path.join(ROOT, "data", "json"), path.join(out, "data", "json"), { recursive: true });
  fs.mkdirSync(path.join(out, "site"));
  fs.readdirSync(site).filter((f) => f.endsWith(".html")).forEach((f) => {
    fs.writeFileSync(path.join(out, "site", f), legacyPage(f));
  });
}

if (require.main === module) build(path.resolve(process.argv[2]));

module.exports = { build, legacyPage };

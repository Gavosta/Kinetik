import fs from 'node:fs';
import path from 'node:path';

const bump = process.argv[2] || 'patch'; // patch | minor | major
const summary = process.argv.slice(3).join(' ').trim() || 'Nouvelles améliorations et correctifs.';

const pkgPath = path.resolve('package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
const [major, minor, patch] = String(pkg.version || '1.0.0').split('.').map((n) => parseInt(n, 10) || 0);

let nextVersion;
if (bump === 'major') nextVersion = `${major + 1}.0.0`;
else if (bump === 'minor') nextVersion = `${major}.${minor + 1}.0`;
else if (/^\d+\.\d+\.\d+$/.test(bump)) nextVersion = bump;
else nextVersion = `${major}.${minor}.${patch + 1}`;

const today = new Date().toISOString().slice(0, 10);

pkg.version = nextVersion;
fs.writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');

const changelogPath = path.resolve('CHANGELOG.md');
const entry = `## [${nextVersion}] - ${today}\n\n### Ajouts & modifications\n- ${summary}\n\n`;
if (fs.existsSync(changelogPath)) {
  const current = fs.readFileSync(changelogPath, 'utf8');
  const marker = '\n## [';
  const idx = current.indexOf(marker);
  const updated = idx === -1 ? `${current.trimEnd()}\n\n${entry}` : `${current.slice(0, idx + 1)}${entry}${current.slice(idx + 1)}`;
  fs.writeFileSync(changelogPath, updated, 'utf8');
} else {
  fs.writeFileSync(changelogPath, `# Journal des modifications (Changelog)\n\n${entry}`, 'utf8');
}

console.log(`Version mise à jour : ${nextVersion}`);
console.log(`Extrait ajouté dans CHANGELOG.md`);
console.log(`\nPour publier la release GitHub + l'APK Android :`);
console.log(`  git add package.json CHANGELOG.md`);
console.log(`  git commit -m "chore(release): v${nextVersion}"`);
console.log(`  git tag v${nextVersion}`);
console.log(`  git push origin main --tags`);

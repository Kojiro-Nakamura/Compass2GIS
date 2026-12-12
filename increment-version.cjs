const fs = require('fs');

let pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
if (pkg.version === '0.0.0') {
    pkg.version = '1.0.0';
}
let [major, minor, patch] = pkg.version.split('.').map(Number);

patch++;
if (patch >= 10) {
    patch = 0;
    minor++;
}
if (minor >= 10) {
    minor = 0;
    major++;
}

const newVersion = `${major}.${minor}.${patch}`;
pkg.version = newVersion;
fs.writeFileSync('package.json', JSON.stringify(pkg, null, 2));

// index.html title & version span
let indexHtml = fs.readFileSync('index.html', 'utf8');
indexHtml = indexHtml.replace(/<title>[\s\S]*?<\/title>/, `<title>コンパスtoGIS（ブラウザ版） v${newVersion}</title>`);
indexHtml = indexHtml.replace(/<span class="app-version">v[\s\S]*?<\/span>/, `<span class="app-version">v${newVersion}</span>`);
fs.writeFileSync('index.html', indexHtml);

// profile.html title & version span
let profileHtml = fs.readFileSync('profile.html', 'utf8');
profileHtml = profileHtml.replace(/<title>[\s\S]*?<\/title>/, `<title>コンパス測量 縦断図作成ツール v${newVersion}</title>`);
profileHtml = profileHtml.replace(/<span class="app-version">v[\s\S]*?<\/span>/, `<span class="app-version">v${newVersion}</span>`);
fs.writeFileSync('profile.html', profileHtml);

console.log(`Version incremented to v${newVersion}`);

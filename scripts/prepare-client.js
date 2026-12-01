'use strict';

// Stage direct-send installers in a versioned folder without deleting or
// overwriting anything already in client-ready/.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const root = path.resolve(__dirname, '..');
const dist = path.join(root, 'dist');
const clientRoot = path.join(root, 'client-ready');
const version = require('../package.json').version;
const releaseRoot = path.join(clientRoot, `Stable-${version}`);
const requested = process.argv[2];
const supported = new Set(['all', 'win', 'mac', 'mac-x64']);
const versionPattern = new RegExp(`(^|[^0-9])${version.replace(/\./g, '\\.')}($|[^0-9])`);

if (!fs.existsSync(dist)) throw new Error('No dist/ directory. Build the installers first.');
if (!supported.has(requested)) throw new Error(`Unknown build platform: ${requested || '(missing)'}`);

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function copyFileAppendOnly(source, destination) {
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  if (fs.existsSync(destination)) {
    if (!fs.statSync(destination).isFile() || sha256(source) !== sha256(destination)) {
      throw new Error(`Refusing to replace an existing client file: ${path.relative(clientRoot, destination)}`);
    }
    return;
  }
  try {
    // Reuse the already-built bytes when both folders are on the same volume.
    // This keeps the direct-send folder usable on release machines with little
    // free space while preserving an independent-copy fallback across volumes.
    fs.linkSync(source, destination);
  } catch (error) {
    if (!['EXDEV', 'EPERM', 'EACCES', 'ENOTSUP', 'EOPNOTSUPP'].includes(error.code)) throw error;
    fs.copyFileSync(source, destination, fs.constants.COPYFILE_EXCL);
  }
}

function writeTextAppendOnly(contents, destination) {
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  if (fs.existsSync(destination)) {
    if (!fs.statSync(destination).isFile() || fs.readFileSync(destination, 'utf8') !== contents) {
      throw new Error(`Refusing to replace an existing client file: ${path.relative(clientRoot, destination)}`);
    }
    return;
  }
  fs.writeFileSync(destination, contents, { encoding: 'utf8', flag: 'wx' });
}

function copyTreeAppendOnly(source, destination) {
  if (!fs.statSync(source).isDirectory()) throw new Error(`Expected a directory: ${source}`);
  fs.mkdirSync(destination, { recursive: true });
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    const from = path.join(source, entry.name);
    const to = path.join(destination, entry.name);
    if (entry.isDirectory()) copyTreeAppendOnly(from, to);
    else if (entry.isFile()) copyFileAppendOnly(from, to);
    else throw new Error(`Unsupported packaged file type: ${from}`);
  }
}

function findOne(description, matches) {
  const files = fs.readdirSync(dist).filter(name => versionPattern.test(name) && matches(name));
  if (files.length !== 1) {
    throw new Error(`Expected one ${description} for ${version}; found: ${files.join(', ') || 'none'}`);
  }
  return path.join(dist, files[0]);
}

function requireInput(description, file) {
  if (!fs.existsSync(file)) throw new Error(`Missing ${description}: ${path.relative(root, file)}`);
  return file;
}

const includeWindows = requested === 'all' || requested === 'win';
const includeMac = requested === 'all' || requested === 'mac';
const includeIntelMac = requested === 'mac-x64';
const staged = [];

if (includeWindows) {
  const installer = findOne('Windows setup installer', name => /setup.*\.exe$/i.test(name) && !/arm64/i.test(name));
  copyFileAppendOnly(installer, path.join(releaseRoot, 'Windows', path.basename(installer)));
  const portable = requireInput('Windows portable app', path.join(dist, 'win-unpacked'));
  copyTreeAppendOnly(portable, path.join(releaseRoot, 'Windows-Portable'));
  writeTextAppendOnly(
    `THE SMART POS ${version} — WINDOWS PORTABLE\n\nRun "The Smart POS.exe" to start the app. Keep this complete folder together.\nYour shop data is stored in your Windows user app-data folder.\n`,
    path.join(releaseRoot, 'Windows-Portable', 'README.txt')
  );
  staged.push('Windows installer and portable app');
}

if (includeMac || includeIntelMac) {
  const architectures = includeIntelMac ? ['x64'] : ['arm64', 'x64'];
  for (const arch of architectures) {
    const dmg = findOne(`${arch} Mac DMG`, name => /\.dmg$/i.test(name) && (arch === 'arm64' ? /arm64/i.test(name) : !/arm64/i.test(name)));
    copyFileAppendOnly(dmg, path.join(releaseRoot, 'macOS', path.basename(dmg)));
  }
  staged.push(includeIntelMac ? 'Intel Mac installer' : 'Apple Silicon and Intel Mac installers');
}

if (requested === 'all') {
  // Validate all release deliverables before writing the handoff instructions.
  for (const file of [
    path.join(releaseRoot, 'Windows', `The-Smart-POS-Setup-${version}.exe`),
    path.join(releaseRoot, 'macOS', `The-Smart-POS-${version}-arm64.dmg`),
    path.join(releaseRoot, 'macOS', `The-Smart-POS-${version}-x64.dmg`),
    path.join(releaseRoot, 'Windows-Portable', 'The Smart POS.exe')
  ]) requireInput('staged client artifact', file);
}

const readme = `THE SMART POS — STABLE ${version}\n\n` +
  `WINDOWS 10/11 (64-bit)\n` +
  `Run Windows/The-Smart-POS-Setup-${version}.exe and follow the installer.\n` +
  `Or run Windows-Portable/The Smart POS.exe; keep the complete folder together.\n\n` +
  `MACOS\n` +
  `Apple Silicon (M-series): open The-Smart-POS-${version}-arm64.dmg.\n` +
  `Intel: open The-Smart-POS-${version}-x64.dmg. Drag The Smart POS into Applications.\n\n` +
  `FIRST LAUNCH\n` +
  `The installers are not code-signed. Windows may show SmartScreen; macOS may ask you to\n` +
  `Control-click the app and choose Open. On first launch, set up the shop and owner account.\n\n` +
  `DATA AND UPDATES\n` +
  `Shop data stays in the operating system's application data folder. Normal updates and\n` +
  `uninstalls keep that data. The POS works offline; downloading updates needs internet.\n\n` +
  `This release improves Windows and macOS app updates with safer restart handling and rollback.\n`;
writeTextAppendOnly(readme, path.join(releaseRoot, 'README.txt'));
writeTextAppendOnly(
  `THE SMART POS CLIENT FILES\n\nOpen the Stable-<version> folder for the latest client handoff. Its README.txt has\ninstallation steps and identifies the right installer for Windows or Mac.\n\nKeep Windows-Portable folders together if using the portable app. Older client files\nremain available in this folder.\n`,
  path.join(clientRoot, 'README.txt')
);

console.log(`Prepared ${staged.join(' and ')} in ${path.relative(root, releaseRoot)}`);

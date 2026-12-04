// =============================================================================
// FINDRA EXTENSION MANAGER
// Supports installing extensions directly from the Chrome Web Store (.crx -> unpack)
// as well as loading local unpacked Chrome MV2/MV3 extensions into Electron.
// =============================================================================

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);

const CWS_ID_RE = /^[a-p]{32}$/;
const CWS_URL_ID_RE = /(?:chromewebstore\.google\.com|chrome\.google\.com\/webstore)\/detail\/(?:[^/]+\/)?([a-p]{32})/i;

function parseChromeWebStoreId(input) {
  const raw = String(input || '').trim();
  if (!raw) return null;
  if (CWS_ID_RE.test(raw.toLowerCase())) {
    return raw.toLowerCase();
  }
  const match = raw.match(CWS_URL_ID_RE);
  if (match && match[1]) {
    return match[1].toLowerCase();
  }
  return null;
}

function getCrxPlatformParams() {
  const platformMap = {
    darwin: 'mac',
    win32: 'win',
    linux: 'linux'
  };
  const archMap = {
    arm64: 'arm64',
    x64: 'x86-64',
    ia32: 'x86-32'
  };
  return {
    os: platformMap[process.platform] || 'mac',
    arch: archMap[process.arch] || 'x86-64',
    naclArch: process.arch === 'arm64' ? 'arm' : 'x86-64'
  };
}

function stripCrxHeaderToZipBuffer(crxBuf) {
  if (!Buffer.isBuffer(crxBuf) || crxBuf.length < 16) {
    throw new Error('Downloaded CRX file is empty or invalid.');
  }

  const magic = crxBuf.slice(0, 4).toString('ascii');
  if (magic === 'Cr24') {
    const version = crxBuf.readUInt32LE(4);
    let zipOffset = 0;
    if (version === 3) {
      const headerSize = crxBuf.readUInt32LE(8);
      zipOffset = 12 + headerSize;
    } else if (version === 2) {
      const pubKeyLen = crxBuf.readUInt32LE(8);
      const sigLen = crxBuf.readUInt32LE(12);
      zipOffset = 16 + pubKeyLen + sigLen;
    } else {
      throw new Error(`Unsupported CRX version: ${version}`);
    }

    if (zipOffset >= crxBuf.length || crxBuf.slice(zipOffset, zipOffset + 2).toString('ascii') !== 'PK') {
      throw new Error('Invalid CRX archive payload (missing ZIP signature).');
    }
    return crxBuf.slice(zipOffset);
  }

  // Fallback if server already served a raw ZIP
  if (crxBuf.slice(0, 2).toString('ascii') === 'PK') {
    return crxBuf;
  }

  throw new Error('Unrecognized Chrome extension archive format.');
}

async function extractZipFile(zipPath, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  if (process.platform === 'win32') {
    await execFileAsync('powershell.exe', [
      '-NoProfile',
      '-Command',
      `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${destDir.replace(/'/g, "''")}' -Force`
    ]);
    return;
  }

  await execFileAsync('unzip', ['-o', '-q', zipPath, '-d', destDir]);
}

function resolveExtensionIconDataUrl(extPath, manifest) {
  try {
    const iconsObj =
      manifest.icons ||
      manifest.action?.default_icon ||
      manifest.browser_action?.default_icon ||
      null;

    let relIcon = '';
    if (typeof iconsObj === 'string') {
      relIcon = iconsObj;
    } else if (iconsObj && typeof iconsObj === 'object') {
      const sizes = Object.keys(iconsObj)
        .map((k) => Number(k))
        .filter((n) => !Number.isNaN(n))
        .sort((a, b) => b - a);
      const bestKey = sizes[0] !== undefined ? String(sizes[0]) : Object.keys(iconsObj)[0];
      if (bestKey) relIcon = iconsObj[bestKey];
    }

    if (!relIcon) return '';
    const iconFile = path.join(extPath, relIcon);
    if (!fs.existsSync(iconFile)) return '';

    const ext = path.extname(iconFile).toLowerCase();
    const mime =
      ext === '.svg'
        ? 'image/svg+xml'
        : ext === '.jpg' || ext === '.jpeg'
          ? 'image/jpeg'
          : ext === '.webp'
            ? 'image/webp'
            : 'image/png';
    const b64 = fs.readFileSync(iconFile).toString('base64');
    return `data:${mime};base64,${b64}`;
  } catch (e) {
    return '';
  }
}

function readManifestFromDir(extPath) {
  const manifestPath = path.join(extPath, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    throw new Error('Selected directory does not contain a valid manifest.json.');
  }
  const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  return {
    manifest: raw,
    name: raw.name && !String(raw.name).startsWith('__MSG_') ? String(raw.name) : path.basename(extPath),
    version: String(raw.version || '1.0.0'),
    description:
      raw.description && !String(raw.description).startsWith('__MSG_')
        ? String(raw.description)
        : '',
    popupPath:
      raw.action?.default_popup ||
      raw.browser_action?.default_popup ||
      raw.page_action?.default_popup ||
      '',
    optionsPath:
      raw.options_ui?.page ||
      raw.options_page ||
      ''
  };
}

class FindraExtensionManager {
  constructor({ app, getSession, userConfig, saveConfig, chromeVersion, cleanUA, onChange }) {
    this.app = app;
    this.getSession = getSession;
    this.userConfig = userConfig;
    this.saveConfig = saveConfig;
    this.chromeVersion = chromeVersion || '130.0.6723.191';
    this.cleanUA = cleanUA || '';
    this.onChange = onChange || (() => {});

    if (!Array.isArray(this.userConfig.extensions)) {
      this.userConfig.extensions = [];
    }
  }

  getExtensionsStorageDir() {
    const dir = path.join(this.app.getPath('userData'), 'extensions');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  _notifyChange() {
    try {
      this.onChange(this.listExtensions());
    } catch (e) {}
  }

  async loadSavedExtensionsOnStartup() {
    const ses = this.getSession();
    const list = this.userConfig.extensions || [];
    for (const entry of list) {
      if (!entry.enabled || !entry.path || !fs.existsSync(entry.path)) continue;
      try {
        const loaded = await ses.loadExtension(entry.path, { allowFileAccess: true });
        entry.runtimeId = loaded.id;
        entry.name = loaded.name || entry.name;
        entry.version = loaded.version || entry.version;
      } catch (err) {
        entry.loadError = err?.message || 'Failed to load extension';
      }
    }
    this.saveConfig(this.userConfig);
  }

  listExtensions() {
    const ses = this.getSession();
    const loadedMap = new Map();
    try {
      for (const ext of ses.getAllExtensions()) {
        loadedMap.set(ext.path, ext);
      }
    } catch (e) {}

    return (this.userConfig.extensions || []).map((entry) => {
      const runtimeExt = loadedMap.get(entry.path);
      const runtimeId = runtimeExt?.id || entry.runtimeId || '';
      let meta = { popupPath: entry.popupPath || '', optionsPath: entry.optionsPath || '' };
      try {
        if (entry.path && fs.existsSync(path.join(entry.path, 'manifest.json'))) {
          meta = readManifestFromDir(entry.path);
        }
      } catch (e) {}

      return {
        id: entry.id,
        runtimeId,
        cwsId: entry.cwsId || null,
        name: runtimeExt?.name || entry.name || 'Extension',
        version: runtimeExt?.version || entry.version || '1.0.0',
        description: entry.description || '',
        source: entry.source || 'unpacked',
        enabled: Boolean(entry.enabled && runtimeExt),
        iconDataUrl: entry.iconDataUrl || '',
        popupUrl: runtimeId && meta.popupPath ? `chrome-extension://${runtimeId}/${meta.popupPath.replace(/^\/+/, '')}` : '',
        optionsUrl: runtimeId && meta.optionsPath ? `chrome-extension://${runtimeId}/${meta.optionsPath.replace(/^\/+/, '')}` : '',
        path: entry.path,
        loadError: entry.loadError || ''
      };
    });
  }

  async installUnpacked(folderPath) {
    const absPath = path.resolve(folderPath);
    const meta = readManifestFromDir(absPath);
    const ses = this.getSession();

    const loaded = await ses.loadExtension(absPath, { allowFileAccess: true });
    const iconDataUrl = resolveExtensionIconDataUrl(absPath, meta.manifest);

    const id = `unpacked:${loaded.id}`;
    const existingIdx = this.userConfig.extensions.findIndex(
      (item) => item.id === id || item.path === absPath
    );

    const record = {
      id,
      runtimeId: loaded.id,
      cwsId: null,
      name: loaded.name || meta.name,
      version: loaded.version || meta.version,
      description: meta.description,
      source: 'unpacked',
      enabled: true,
      iconDataUrl,
      popupPath: meta.popupPath,
      optionsPath: meta.optionsPath,
      path: absPath,
      loadError: ''
    };

    if (existingIdx >= 0) {
      this.userConfig.extensions[existingIdx] = record;
    } else {
      this.userConfig.extensions.unshift(record);
    }

    this.saveConfig(this.userConfig);
    this._notifyChange();
    return this.listExtensions().find((e) => e.id === record.id);
  }

  async installFromChromeWebStore(urlOrId) {
    const cwsId = parseChromeWebStoreId(urlOrId);
    if (!cwsId) {
      throw new Error('Enter a valid Chrome Web Store URL or 32-character extension ID.');
    }

    const { os: crxOs, arch: crxArch, naclArch } = getCrxPlatformParams();
    const crxUrl =
      `https://clients2.google.com/service/update2/crx?response=redirect` +
      `&os=${crxOs}&arch=${crxArch}&os_arch=${crxArch}&nacl_arch=${naclArch}` +
      `&prod=chromiumcrx&prodchannel=&prodversion=${encodeURIComponent(this.chromeVersion)}` +
      `&lang=en-US&acceptformat=crx2,crx3&x=id%3D${cwsId}%26installsource%3Dondemand%26uc`;

    const res = await fetch(crxUrl, {
      redirect: 'follow',
      headers: {
        'User-Agent': this.cleanUA
      },
      signal: AbortSignal.timeout(30000)
    });

    if (res.status === 204 || !res.ok) {
      throw new Error(
        `Chrome Web Store did not return a CRX package (HTTP ${res.status}). Check that the extension ID is valid and publicly available.`
      );
    }

    const crxBuffer = Buffer.from(await res.arrayBuffer());
    const zipBuffer = stripCrxHeaderToZipBuffer(crxBuffer);

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), `findra-crx-${cwsId}-`));
    const zipPath = path.join(tempDir, `${cwsId}.zip`);
    const targetDir = path.join(this.getExtensionsStorageDir(), cwsId);

    try {
      fs.writeFileSync(zipPath, zipBuffer);

      // Remove previous installation of same CWS ID cleanly if loaded
      const ses = this.getSession();
      const prev = this.userConfig.extensions.find((e) => e.cwsId === cwsId);
      if (prev && prev.runtimeId) {
        try { ses.removeExtension(prev.runtimeId); } catch (e) {}
      }

      fs.rmSync(targetDir, { recursive: true, force: true });
      await extractZipFile(zipPath, targetDir);

      const meta = readManifestFromDir(targetDir);
      const loaded = await ses.loadExtension(targetDir, { allowFileAccess: true });
      const iconDataUrl = resolveExtensionIconDataUrl(targetDir, meta.manifest);

      const id = `cws:${cwsId}`;
      const record = {
        id,
        runtimeId: loaded.id,
        cwsId,
        name: loaded.name || meta.name,
        version: loaded.version || meta.version,
        description: meta.description,
        source: 'cws',
        enabled: true,
        iconDataUrl,
        popupPath: meta.popupPath,
        optionsPath: meta.optionsPath,
        path: targetDir,
        loadError: ''
      };

      const existingIdx = this.userConfig.extensions.findIndex((item) => item.id === id || item.cwsId === cwsId);
      if (existingIdx >= 0) {
        this.userConfig.extensions[existingIdx] = record;
      } else {
        this.userConfig.extensions.unshift(record);
      }

      this.saveConfig(this.userConfig);
      this._notifyChange();
      return this.listExtensions().find((e) => e.id === record.id);
    } catch (err) {
      fs.rmSync(targetDir, { recursive: true, force: true });
      throw err;
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }

  async toggleExtension(id, enabled) {
    const entry = (this.userConfig.extensions || []).find((item) => item.id === id);
    if (!entry) {
      throw new Error('Extension not found.');
    }
    const ses = this.getSession();

    if (enabled) {
      if (!entry.path || !fs.existsSync(entry.path)) {
        throw new Error('Extension folder no longer exists on disk.');
      }
      const loaded = await ses.loadExtension(entry.path, { allowFileAccess: true });
      entry.runtimeId = loaded.id;
      entry.enabled = true;
      entry.loadError = '';
    } else {
      if (entry.runtimeId) {
        try { ses.removeExtension(entry.runtimeId); } catch (e) {}
      }
      entry.enabled = false;
    }

    this.saveConfig(this.userConfig);
    this._notifyChange();
    return this.listExtensions();
  }

  async removeExtension(id) {
    const idx = (this.userConfig.extensions || []).findIndex((item) => item.id === id);
    if (idx === -1) return this.listExtensions();

    const entry = this.userConfig.extensions[idx];
    const ses = this.getSession();

    if (entry.runtimeId) {
      try { ses.removeExtension(entry.runtimeId); } catch (e) {}
    }

    if (entry.source === 'cws' && entry.path && entry.path.startsWith(this.getExtensionsStorageDir())) {
      fs.rmSync(entry.path, { recursive: true, force: true });
    }

    this.userConfig.extensions.splice(idx, 1);
    this.saveConfig(this.userConfig);
    this._notifyChange();
    return this.listExtensions();
  }
}

module.exports = {
  FindraExtensionManager,
  parseChromeWebStoreId,
  stripCrxHeaderToZipBuffer
};

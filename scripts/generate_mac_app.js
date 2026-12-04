const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

function buildWindowsIco(pngBuffersWithSizes, destPath) {
  // Build standard PNG-compressed multi-resolution Windows .ico (16, 32, 48, 64, 128, 256)
  const count = pngBuffersWithSizes.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);     // Reserved
  header.writeUInt16LE(1, 2);     // Type: 1 = ICO
  header.writeUInt16LE(count, 4); // Image count

  const dirEntries = [];
  let offset = 6 + count * 16;

  for (const { size, buf } of pngBuffersWithSizes) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size >= 256 ? 0 : size, 0); // Width (0 means 256)
    entry.writeUInt8(size >= 256 ? 0 : size, 1); // Height
    entry.writeUInt8(0, 2);                      // Palette
    entry.writeUInt8(0, 3);                      // Reserved
    entry.writeUInt16LE(1, 4);                   // Color planes
    entry.writeUInt16LE(32, 6);                  // Bits per pixel
    entry.writeUInt32LE(buf.length, 8);          // Size of PNG data
    entry.writeUInt32LE(offset, 12);             // Offset in file
    dirEntries.push(entry);
    offset += buf.length;
  }

  const icoBuf = Buffer.concat([
    header,
    ...dirEntries,
    ...pngBuffersWithSizes.map((item) => item.buf)
  ]);
  fs.writeFileSync(destPath, icoBuf);
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1024,
    height: 1024,
    show: false,
    transparent: true,
    backgroundColor: '#00000000',
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false
    }
  });

  const svgMarkup = `
    <svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
      <defs>
        <filter id="squircleShadow" x="-15%" y="-15%" width="130%" height="135%">
          <feDropShadow dx="0" dy="22" stdDeviation="24" flood-color="#020617" flood-opacity="0.52"/>
        </filter>

        <!-- Deep Ocean Twilight Squircle Background -->
        <linearGradient id="bgGrad" x1="10%" y1="6%" x2="90%" y2="94%">
          <stop offset="0%" stop-color="#050b1f"/>
          <stop offset="36%" stop-color="#0a1f44"/>
          <stop offset="72%" stop-color="#0e5078"/>
          <stop offset="100%" stop-color="#06b6d4"/>
        </linearGradient>

        <!-- Bioluminescent Inner Auras -->
        <radialGradient id="auraCyan" cx="56%" cy="54%" r="48%">
          <stop offset="0%" stop-color="#22d3ee" stop-opacity="0.46"/>
          <stop offset="55%" stop-color="#3b82f6" stop-opacity="0.18"/>
          <stop offset="100%" stop-color="#050b1f" stop-opacity="0"/>
        </radialGradient>

        <radialGradient id="auraViolet" cx="24%" cy="22%" r="44%">
          <stop offset="0%" stop-color="#818cf8" stop-opacity="0.34"/>
          <stop offset="100%" stop-color="#050b1f" stop-opacity="0"/>
        </radialGradient>

        <!-- Luminous Tidal Compass Arc -->
        <linearGradient id="ringGrad" x1="0%" y1="100%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#06b6d4" stop-opacity="0.15"/>
          <stop offset="38%" stop-color="#22d3ee" stop-opacity="0.95"/>
          <stop offset="75%" stop-color="#60a5fa" stop-opacity="0.88"/>
          <stop offset="100%" stop-color="#a78bfa" stop-opacity="0.3"/>
        </linearGradient>

        <!-- Sleek Pearl-Cyan Dolphin Body -->
        <linearGradient id="dolphinBody" x1="18%" y1="12%" x2="86%" y2="88%">
          <stop offset="0%" stop-color="#ffffff"/>
          <stop offset="30%" stop-color="#e0f7ff"/>
          <stop offset="68%" stop-color="#38bdf8"/>
          <stop offset="100%" stop-color="#1d4ed8"/>
        </linearGradient>

        <!-- Dolphin Belly Specular Highlight -->
        <linearGradient id="dolphinBelly" x1="25%" y1="20%" x2="75%" y2="90%">
          <stop offset="0%" stop-color="#ffffff" stop-opacity="0.98"/>
          <stop offset="52%" stop-color="#bae6fd" stop-opacity="0.72"/>
          <stop offset="100%" stop-color="#0284c7" stop-opacity="0.22"/>
        </linearGradient>

        <!-- Cresting Wave Ribbon -->
        <linearGradient id="waveRibbon" x1="0%" y1="50%" x2="100%" y2="50%">
          <stop offset="0%" stop-color="#38bdf8" stop-opacity="0"/>
          <stop offset="35%" stop-color="#22d3ee" stop-opacity="0.95"/>
          <stop offset="75%" stop-color="#67e8f9" stop-opacity="0.9"/>
          <stop offset="100%" stop-color="#ffffff" stop-opacity="0.12"/>
        </linearGradient>

        <clipPath id="squircleClip">
          <rect x="92" y="92" width="840" height="840" rx="192" ry="192"/>
        </clipPath>
      </defs>

      <!-- Outer Squircle Shadow Group -->
      <g filter="url(#squircleShadow)">
        <rect x="92" y="92" width="840" height="840" rx="192" ry="192" fill="url(#bgGrad)"/>
      </g>

      <g clip-path="url(#squircleClip)">
        <!-- Atmospheric Glows -->
        <rect x="92" y="92" width="840" height="840" fill="url(#auraCyan)"/>
        <rect x="92" y="92" width="840" height="840" fill="url(#auraViolet)"/>

        <!-- Subtle Horizon Starlight -->
        <circle cx="242" cy="245" r="4" fill="#e0f2fe" opacity="0.75"/>
        <circle cx="772" cy="248" r="4.8" fill="#bae6fd" opacity="0.82"/>
        <circle cx="808" cy="355" r="3" fill="#ffffff" opacity="0.58"/>
        <circle cx="208" cy="410" r="2.8" fill="#7dd3fc" opacity="0.55"/>

        <!-- Orbital Ocean Compass Ring Behind Dolphin Leap (terminates cleanly before snout) -->
        <path
          d="M 244 612 A 280 280 0 0 1 672 280"
          fill="none"
          stroke="url(#ringGrad)"
          stroke-width="24"
          stroke-linecap="round"
          opacity="0.9"
        />

        <!-- Sweeping Tidal Wave Ribbon Below Leap -->
        <path
          d="M 145 692 C 300 622, 442 768, 645 674 C 738 630, 818 655, 885 700
             C 778 720, 682 778, 514 778 C 350 778, 232 720, 145 692 Z"
          fill="url(#waveRibbon)"
          opacity="0.78"
        />
        <path
          d="M 192 738 C 344 692, 494 806, 700 725 C 764 700, 822 710, 864 734"
          fill="none"
          stroke="#a5f3fc"
          stroke-width="8"
          stroke-linecap="round"
          opacity="0.62"
        />

        <!-- Creative Leaping Dolphin Silhouette -->
        <g transform="translate(8, -6)">
          <!-- Main Sleek Body -->
          <path
            d="M 278 638
               C 254 526, 296 368, 414 292
               C 427 240, 450 194, 495 168
               C 483 213, 489 246, 502 260
               C 582 250, 668 286, 730 348
               C 756 355, 790 370, 796 385
               C 776 396, 742 396, 718 391
               C 680 404, 618 401, 558 399
               C 547 440, 520 478, 479 496
               C 492 461, 492 430, 480 407
               C 420 424, 359 497, 346 602
               C 377 626, 407 657, 418 696
               C 377 675, 340 665, 309 670
               C 283 697, 238 724, 192 726
               C 220 689, 254 662, 278 638 Z"
            fill="url(#dolphinBody)"
          />

          <!-- Luminous Belly & Chest Contour -->
          <path
            d="M 336 578
               C 350 485, 410 412, 482 392
               C 542 374, 616 384, 698 383
               C 660 340, 593 309, 514 314
               C 422 320, 348 404, 330 524
               C 328 545, 330 564, 336 578 Z"
            fill="url(#dolphinBelly)"
            opacity="0.9"
          />

          <!-- Glossy Dorsal Highlight -->
          <path
            d="M 299 545
               C 310 432, 363 338, 444 294
               C 528 249, 632 272, 712 342"
            fill="none"
            stroke="#ffffff"
            stroke-width="10"
            stroke-linecap="round"
            opacity="0.74"
          />

          <!-- Expressive Eye -->
          <circle cx="680" cy="351" r="10.5" fill="#082f49"/>
          <circle cx="683" cy="348" r="3.8" fill="#ffffff"/>

          <!-- Glowing Splash Droplets & Constellation Spark -->
          <circle cx="222" cy="582" r="9" fill="#67e8f9" opacity="0.92"/>
          <circle cx="190" cy="534" r="6" fill="#e0f2fe" opacity="0.82"/>
          <circle cx="248" cy="506" r="4.5" fill="#38bdf8" opacity="0.85"/>
          <path
            d="M 615 212 L 622 190 L 629 212 L 651 219 L 629 226 L 622 248 L 615 226 L 593 219 Z"
            fill="#e0f2fe"
            opacity="0.95"
          />
        </g>

        <!-- Foreground Wave Crest Wrapping Lower Right -->
        <path
          d="M 556 680 A 280 280 0 0 0 796 528"
          fill="none"
          stroke="#67e8f9"
          stroke-width="21"
          stroke-linecap="round"
          opacity="0.92"
        />
      </g>

      <!-- Crisp Specular Glass Rim -->
      <rect
        x="93" y="93" width="838" height="838" rx="191" ry="191"
        fill="none"
        stroke="rgba(255, 255, 255, 0.25)"
        stroke-width="4"
      />
    </svg>
  `.trim();

  const html = `<!DOCTYPE html>
  <html>
  <body style="margin:0;background:transparent;">
    <canvas id="c" width="1024" height="1024"></canvas>
    <script>
      const { ipcRenderer } = require('electron');
      const svg = ${JSON.stringify(svgMarkup)};
      const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        const canvas = document.getElementById('c');
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, 1024, 1024);
        ctx.drawImage(img, 0, 0, 1024, 1024);
        URL.revokeObjectURL(url);
        ipcRenderer.send('icon-png-ready', canvas.toDataURL('image/png'));
      };
      img.src = url;
    </script>
  </body>
  </html>`;

  const pngDataUrl = await new Promise((resolve) => {
    ipcMain.once('icon-png-ready', (_e, dataUrl) => resolve(dataUrl));
    win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  });

  const base64 = pngDataUrl.replace(/^data:image\/png;base64,/, '');
  const pngBuffer = Buffer.from(base64, 'base64');

  const outDir = path.join(__dirname, '..', 'build_assets');
  fs.mkdirSync(outDir, { recursive: true });

  const iconsetDir = path.join(outDir, 'Findra.iconset');
  fs.rmSync(iconsetDir, { recursive: true, force: true });
  fs.mkdirSync(iconsetDir, { recursive: true });

  const basePng = path.join(outDir, 'icon_1024.png');
  fs.writeFileSync(basePng, pngBuffer);
  console.log('✓ 1024x1024 transparent Dolphin master icon created at', basePng);

  const sizes = [
    { size: 16, name: 'icon_16x16.png' },
    { size: 32, name: 'icon_16x16@2x.png' },
    { size: 32, name: 'icon_32x32.png' },
    { size: 64, name: 'icon_32x32@2x.png' },
    { size: 128, name: 'icon_128x128.png' },
    { size: 256, name: 'icon_128x128@2x.png' },
    { size: 256, name: 'icon_256x256.png' },
    { size: 512, name: 'icon_256x256@2x.png' },
    { size: 512, name: 'icon_512x512.png' },
    { size: 1024, name: 'icon_512x512@2x.png' }
  ];

  for (const s of sizes) {
    const dest = path.join(iconsetDir, s.name);
    execSync(`sips -z ${s.size} ${s.size} "${basePng}" --out "${dest}" > /dev/null 2>&1`);
  }

  const icnsPath = path.join(outDir, 'Findra.icns');
  execSync(`iconutil -c icns "${iconsetDir}" -o "${icnsPath}"`);
  console.log('✓ macOS .icns file generated at', icnsPath);

  // Also regenerate Findra.ico cleanly for Windows/cross-platform builds
  const icoSpecs = [
    { size: 16, file: 'icon_16x16.png' },
    { size: 32, file: 'icon_32x32.png' },
    { size: 64, file: 'icon_32x32@2x.png' },
    { size: 128, file: 'icon_128x128.png' },
    { size: 256, file: 'icon_256x256.png' }
  ];
  const icoEntries = icoSpecs.map((spec) => ({
    size: spec.size,
    buf: fs.readFileSync(path.join(iconsetDir, spec.file))
  }));
  const icoPath = path.join(outDir, 'Findra.ico');
  buildWindowsIco(icoEntries, icoPath);
  console.log('✓ Windows .ico file generated at', icoPath);

  app.quit();
});

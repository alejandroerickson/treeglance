// Draws art/app.svg into art/app.icns, the form macOS wants. Run it
// after changing the drawing:  npx electron scripts/make-icon.cjs
// Electron draws it, so nothing else has to be installed; iconutil is macOS's own.

const { app, BrowserWindow } = require("electron");
const { execFileSync } = require("node:child_process");
const { mkdirSync, readFileSync, rmSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

const ART = join(__dirname, "..", "art");
const SIZES = [16, 32, 64, 128, 256, 512, 1024];

app.disableHardwareAcceleration();
// Each size has a window of its own; closing one must not end the run.
app.on("window-all-closed", () => {});
/** A drawing that did not come out is tried once more: the first capture of a new window can fail. */
async function draw(svg, size) {
  for (let attempt = 0; ; attempt += 1) {
    const window = new BrowserWindow({ width: size, height: size, show: false, frame: false, transparent: true, webPreferences: { offscreen: true } });
    try {
      const page = `<style>html,body{margin:0;background:transparent;overflow:hidden}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`;
      await window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page)}`);
      return (await window.webContents.capturePage()).resize({ width: size, height: size, quality: "best" }).toPNG();
    } catch (error) {
      if (attempt > 0) throw error;
    } finally {
      window.destroy();
    }
  }
}

async function main() {
  const svg = readFileSync(join(ART, "app.svg"), "utf8");
  const set = join(ART, "app.iconset");
  rmSync(set, { recursive: true, force: true });
  mkdirSync(set);
  for (const size of SIZES) {
    const png = await draw(svg, size);
    if (size <= 512) writeFileSync(join(set, `icon_${size}x${size}.png`), png);
    if (size >= 32) writeFileSync(join(set, `icon_${size / 2}x${size / 2}@2x.png`), png);
  }
  rmSync(join(set, "icon_64x64.png"), { force: true });
  execFileSync("iconutil", ["-c", "icns", "-o", join(ART, "app.icns"), set]);
  rmSync(set, { recursive: true });
}

// Whatever happens, the run ends: a window that is left open would keep it going for ever.
app.whenReady().then(main).then(
  () => app.exit(0),
  (error) => {
    console.error(error);
    app.exit(1);
  },
);

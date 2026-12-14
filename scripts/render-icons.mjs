// Render a brand's raster icons from its favicon.svg (plan R6-05).
//
//   node scripts/render-icons.mjs public/hosts/storylib
//
// Writes apple-touch-icon.png (180), icon-512.png and favicon.ico (one 32×32
// PNG wrapped in an ICO header) next to the SVG. Uses headless Chrome, so the
// rasters match what a browser draws.
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const dir = resolve(process.argv[2] ?? "");
const svg = readFileSync(join(dir, "favicon.svg"), "utf8");

async function png(page, size) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:transparent"><img src="data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}" width="${size}" height="${size}" style="display:block"></body></html>`);
  await page.waitForFunction(() => document.images[0]?.complete);
  return page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
}

// An ICO holding a single PNG image (supported by every current browser).
function ico(pngBuf, size) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(1, 4);
  const entry = Buffer.alloc(16);
  entry.writeUInt8(size >= 256 ? 0 : size, 0); entry.writeUInt8(size >= 256 ? 0 : size, 1);
  entry.writeUInt8(0, 2); entry.writeUInt8(0, 3);
  entry.writeUInt16LE(1, 4); entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(pngBuf.length, 8); entry.writeUInt32LE(6 + 16, 12);
  return Buffer.concat([header, entry, pngBuf]);
}

const browser = await chromium.launch();
const page = await browser.newPage();
writeFileSync(join(dir, "apple-touch-icon.png"), await png(page, 180));
writeFileSync(join(dir, "icon-512.png"), await png(page, 512));
writeFileSync(join(dir, "favicon.ico"), ico(await png(page, 32), 32));
await browser.close();
console.log(`wrote apple-touch-icon.png, icon-512.png, favicon.ico in ${dir}`);

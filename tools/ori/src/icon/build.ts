// Writes every client's app icon from enso.ts: the iOS Icon Composer bundle (which build-app.sh also renders into the
// desktop app's .icns on the Mac) and the web favicons, touch icon and PWA icons. Rasterizes with Playwright's Chromium.
// Run from tools/ori: bun src/icon/build.ts
import { mkdir, rm } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { LIGHT, faviconSvg, glyphSvg, iconJson, iconSvg } from "./enso";

const ori = `${import.meta.dir}/../..`;
const bundle = `${ori}/src/ios/app/Resources/AppIcon.icon`;
const web = `${ori}/src/web/public`;

await rm(`${ori}/src/ios/app/Resources/Assets.xcassets/AppIcon.appiconset`, { recursive: true, force: true });
await mkdir(`${bundle}/Assets`, { recursive: true });
await Bun.write(`${bundle}/icon.json`, iconJson());
await Bun.write(`${bundle}/Assets/enso.svg`, glyphSvg());
await Bun.write(`${web}/icon.svg`, faviconSvg());

const browser = await chromium.launch();
const page = await browser.newPage();
async function png(svg: string, size: number): Promise<Buffer> {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
  return page.screenshot({ omitBackground: true, type: "png" });
}

const rounded = { rx: 228 };
await Bun.write(`${web}/apple-touch-icon.png`, await png(iconSvg(LIGHT), 180));
await Bun.write(`${web}/icon-192.png`, await png(iconSvg(LIGHT, rounded), 192));
await Bun.write(`${web}/icon-512.png`, await png(iconSvg(LIGHT, rounded), 512));
await Bun.write(`${web}/icon-maskable-512.png`, await png(iconSvg(LIGHT, { scale: 0.8 }), 512));

// favicon.ico holds PNG images, which every current browser reads.
const sizes = [16, 32, 48];
const images: Buffer[] = [];
for (const s of sizes) images.push(await png(iconSvg(LIGHT, { rx: 228, weight: s < 48 ? 1.5 : 1.25 }), s));
await browser.close();
const header = Buffer.alloc(6 + 16 * sizes.length);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
let offset = header.length;
sizes.forEach((s, i) => {
  const at = 6 + 16 * i;
  header.writeUInt8(s, at);
  header.writeUInt8(s, at + 1);
  header.writeUInt16LE(1, at + 4);
  header.writeUInt16LE(32, at + 6);
  header.writeUInt32LE(images[i].length, at + 8);
  header.writeUInt32LE(offset, at + 12);
  offset += images[i].length;
});
await Bun.write(`${web}/favicon.ico`, Buffer.concat([header, ...images]));

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Buddy } from "../client/art.jsx";
import sharp from "sharp";
for (const [name, pad] of [
  [180, 16],
  [192, 16],
  [512, 16],
  ["mask", 40],
]) {
  const size = Number(name) || 512;
  const svg = renderToStaticMarkup(
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox={[-pad, -pad, 160 + 2 * pad, 160 + 2 * pad].join(" ")}
    >
      <rect x="-50" y="-50" width="260" height="260" fill="#b9a8fa" />
      <Buddy mode="happy" />
    </svg>,
  );
  await sharp(Buffer.from(svg))
    .png()
    .toFile("public/icon-" + name + ".png");
}

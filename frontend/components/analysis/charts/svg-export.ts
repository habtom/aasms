import { saveBlob } from "@/lib/client";

const PNG_SCALE = 3;

/** An SVG figure as a file of its own: with its size, so that it opens at that size anywhere. */
export function svgFile(svg: SVGSVGElement): { markup: string; width: number; height: number } {
  const box = svg.viewBox?.baseVal;
  const { width, height } = box?.width ? box : svg.getBoundingClientRect();
  const copy = svg.cloneNode(true) as SVGSVGElement;
  copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  copy.setAttribute("width", String(width));
  copy.setAttribute("height", String(height));
  copy.setAttribute("viewBox", `0 0 ${width} ${height}`);
  copy.removeAttribute("style");
  copy.removeAttribute("class");
  return { markup: new XMLSerializer().serializeToString(copy), width, height };
}

/** Saves a figure as SVG, which stays sharp at any size, or as a PNG picture. */
export async function saveFigure(svg: SVGSVGElement, name: string, format: "svg" | "png") {
  const { markup, width, height } = svgFile(svg);
  const blob = new Blob([markup], { type: "image/svg+xml;charset=utf-8" });
  if (format === "svg") return saveBlob(blob, `${name}.svg`);

  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = width * PNG_SCALE;
    canvas.height = height * PNG_SCALE;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const png = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
    if (!png) throw new Error("The picture could not be drawn");
    saveBlob(png, `${name}.png`);
  } finally {
    URL.revokeObjectURL(url);
  }
}

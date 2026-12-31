const light = "#f3f5f9";
const dark = "#1d2129";
const neutral = "#747981";
const inset = 2;
const edge = 24 + 2 * inset;
const radius = 6;
const linear = Array.from({ length: 256 }, (_, value) => value <= 10 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4);

function luminance(red: number, green: number, blue: number) {
  return 0.2126 * linear[red] + 0.7152 * linear[green] + 0.0722 * linear[blue];
}

// 两种底色与主体的对比度在相对亮度约 0.20 处相等。
function background(brightness: number) {
  return brightness > 0.2 ? dark : light;
}

function svgBackground(svg: string) {
  // ACT: 多色图用填充、描边和渐变色标估算主体亮度，不在客户端逐个栅格化 SVG。
  let sum = 0;
  let count = 0;
  for (const [, color] of svg.matchAll(/(?:fill|stroke|stop-color)="(currentColor|#[\da-f]{3}|#[\da-f]{6})"/gi)) {
    count++;
    if (!color.startsWith("#")) continue;
    const rgb = parseInt(color.length === 4 ? color.slice(1).replace(/./g, "$&$&") : color.slice(1), 16);
    sum += luminance(rgb >> 16, (rgb >> 8) & 255, rgb & 255);
  }
  return background(count ? sum / count : 0);
}

// 内置图标画布均为 24×24，构建时一次性加入留白和圆角底。
export function withBackground(svg: string, monochrome: boolean) {
  const fill = monochrome ? light : svgBackground(svg);
  return svg.replace(/<svg[^>]*>/, header =>
    header.replace('viewBox="0 0 24 24"', `viewBox="-${inset} -${inset} ${edge} ${edge}" color="${fill === light ? dark : light}"`)
    + `<rect x="-${inset}" y="-${inset}" width="${edge}" height="${edge}" rx="${radius}" fill="${fill}"/>`,
  );
}

// 供应商图片仍由 img 直接加载，保留跨域显示和加载失败回退。
export function imageStyle(size: number, backgroundColor = neutral) {
  return { backgroundColor, padding: size * inset / edge + "px", borderRadius: radius / edge * 100 + "%" };
}

export function imageBackground(image: HTMLImageElement) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 16;
  const context = canvas.getContext("2d");
  if (!context) return neutral;
  try {
    context.drawImage(image, 0, 0, 16, 16);
    const pixels = context.getImageData(0, 0, 16, 16).data;
    let sum = 0;
    let weight = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const alpha = pixels[i + 3];
      sum += luminance(pixels[i], pixels[i + 1], pixels[i + 2]) * alpha;
      weight += alpha;
    }
    return weight ? background(sum / weight) : light;
  } catch {
    // 跨域图片可能禁止读取像素，中性灰能同时衬托黑色与白色。
    return neutral;
  }
}

export type CropRatio = { width: number; height: number; continuous?: boolean };

// 按此比例裁剪时，短边至少要能容纳一个像素。
export function fitsCropRatio(ratio: CropRatio, width: number, height: number) {
  const aspect = ratio.width / ratio.height;
  return aspect <= width && aspect >= 1 / height;
}

export function customCropRatio(width: number, height: number): CropRatio {
  const aspect = width / height;
  // 将 1920:1080、1.5:1 等化为小整数比，步长不超过现有预设的 16 像素。
  for (let h = 1; h <= 16; h++) {
    const w = Math.round(aspect * h);
    if (w > 16) break;
    if (w / h === aspect) return { width: w, height: h };
  }
  return { width: aspect, height: 1, continuous: true };
}

// 小整数比按整倍数取像素。原图和复杂比例使用连续缩放，最后对齐像素。
export function fitCropSize(ratio: CropRatio, maxWidth: number, maxHeight: number, scale = Infinity) {
  const limit = Math.min(maxWidth / ratio.width, maxHeight / ratio.height);
  const factor = ratio.continuous || limit < 1
    ? Math.min(limit, Math.max(1 / Math.min(ratio.width, ratio.height), scale))
    : Math.max(1, Math.min(Math.floor(limit), Math.round(scale)));
  return {
    width: Math.max(1, Math.round(ratio.width * factor)),
    height: Math.max(1, Math.round(ratio.height * factor)),
  };
}

import { packLocalTensor, type LocalModelClient } from "@toonflow/plugin-server/localModelClient";
import { detectSubtitleLines, floats, pixelRect, type PercentRect, type PixelRect } from "./videoTextDetection";

// 判断文字是否静止时，向前或向后各看半秒内的帧。
export function subtitleReach(frameRate: number) {
  return Math.max(3, Math.round(frameRate / 2));
}

// 预览：frames 是以第 index 帧为中心、前后各 reach 帧的画面；找不到文字时返回原缓冲区。
// 相邻帧只在判断文字是否连续出现时按需检测。
// ACT: 预览只看前后半秒，看不到这句字幕何时出现或消失，也不去找它前后的无字画面（见 createSubtitleRestorer）：
// 按半秒内不变的像素修补，画面在动时只有 STTN 去字这一步，字下的图案可能偏暗，整段处理的结果更好；以后可按需多取几帧。
export async function restoreSubtitleWindow(frames: Uint8Array[], index: number, width: number, height: number, area: PercentRect,
  frameRate: number, run: LocalModelClient["run"], signal: AbortSignal) {
  const found = new Map<number, Promise<PixelRect[]>>();
  const linesAt = (k: number) => {
    let lines = found.get(k);
    if (!lines) found.set(k, lines = textLines(frames[k]!, width, height, area, run, signal));
    return lines;
  };
  const lines = await persistentLines(await linesAt(index), index, frames.length, frameRate, linesAt);
  if (!lines.length) return frames[index]!;
  const region = pixelRect(width, height, area), mask = stillTextMask(frames, index, lineBox(lines, region), width, region, subtitleReach(frameRate));
  const motions = frames.slice(1).map((frame, k) => frameMotion(frames[k]!, frame, width, region)), result = new Uint8Array(frames[index]!);
  if (isMoving(motions)) {
    const ids = sttnFrameIds(index, frames.length), passes = await sttnPasses(ids.map(k => frames[k]!), ids, unionBox(lines), width, height, run, signal);
    if (!applySttn(passes, index, result, width, region, mask, lineBox(lines, region, 0.25), new Uint8Array(mask.length))) return result;
  }
  return inpaintMask(result, width, height, region, mask, run, signal);
}

// 整段处理：判断静止需要后续帧，画面延后 reach 帧输出，最后用 flush 取回剩余帧。
// 字幕下的真实背景常在无字幕的帧里或镜头平移后露出来：把选区原画面存为参考，后续帧按背景平移量直接沿用其中的真实像素，
// 只把从没露出过的部分交给模型。做法同视频物体擦除的关键帧。无字幕的帧总是更新参考；有字幕的帧只在一个像素都沿用不上时
// （开头、换镜头、背景对不上）才换成当前帧。检测到文字的地方不算真实背景（见 createReference），沿用来的和模型补出的像素也不再传给下一帧，
// 背景慢慢变化时不会一代代贴上过时的画面。
// 修补范围：字幕出现或消失的那一帧看得出哪些像素是文字（见 textChange），这样的行只修补文字和它的边缘，字间和字周围的画面原样保留；
// 看不出的行（视频开头就有、淡入、滚动的字幕）退回按半秒内不变的像素修补（见 stillTextMask），背景不动时接近整框；
// 检测到的文字行也可能是画面里的饰物、链条，每一行修补前先拿无字画面核对（见 overlayLines），不是字幕的原样保留。
// 沿用不上的部分：把这句字幕之前、之后的无字画面整张对齐过来，换成其中的真实像素（见 alignCleanFrames）；对不上的地方交给修补模型。
// 只修补文字的行缝隙细，画面动得慢时用 big-lama（纹理清楚，补的内容由紧邻的真实像素决定）；这句字幕期间画面动得快（见 tempo），
// 或按半秒内不变修补的行范围大、画面在动时，用多帧修补模型 STTN（前后帧一起看，大块也不逐帧跳动，字下的内容几帧前后露在字外时
// 能搬过来，但动得慢时字下原有的图案常被补成一团暗色）；静止用 big-lama。画面在动时对齐无字画面用的基准也是 STTN 的结果。
// 为了等到字幕结束后的无字画面，有字幕的帧最多延后 ahead 帧输出；离无字画面太远（前 horizon 帧、后 ahead 帧之外）时只有修补模型，
// 接近界限的半秒内两者渐变，不突然切换。
// ACT: 窗口内保留完整帧，最多 span + ahead + reach 帧：预读部分按 384MB 封顶（720p 约 4 秒，1080p 约 2 秒，4K 不到 1 秒），
// 加上 span + reach 帧（1080p 30fps 约 300MB，4K 约 1.2GB）；以后可把等待输出的帧暂存到磁盘。
// 检测不到的淡入淡出半透明字仍会被当作背景存下，下一句字幕可能沿用到它的淡影。
export function createSubtitleRestorer(width: number, height: number, area: PercentRect, frameRate: number, run: LocalModelClient["run"], signal: AbortSignal) {
  const region = pixelRect(width, height, area), reach = subtitleReach(frameRate), span = reach + 2 * sttnRadius;
  const horizon = Math.round(4 * frameRate), fade = Math.max(1, Math.round(frameRate / 2));
  const ahead = Math.max(span, Math.min(horizon, Math.floor(384 * 1024 * 1024 / (width * height * 3))));
  // steady 是各帧持续出现的文字行，比最新一帧晚 reach 帧才能确定。
  const frames: Uint8Array[] = [], found: PixelRect[][] = [], steady: PixelRect[][] = [], motions: number[] = [], passes = new Map<number, Promise<SttnPass[]>>();
  let first = 0, next = 0, repaired = false, reference: Reference | undefined, last: Shift = { x: 0, y: 0 };
  let cleanBefore: { frame: Uint8Array; lines: PixelRect[]; busy: PixelRect[]; at: number } | undefined;
  // text 是当前这句字幕的文字像素（选区大小），一句话期间文字不变，句内各帧共用；edges 是文字半透明的边缘（见 textChange），
  // rise 是文字出现那一帧各像素的颜色变化，等文字消失时拿来核对哪些是边缘。
  // changes 按帧序号缓存各帧相对上一帧的文字变化，
  // scanned 是已经往后找过文字消失的最后一帧，tempo 是这句字幕期间画面的运动量（见 medianMotion）。
  const text = new Uint8Array(region.w * region.h), edges = new Uint8Array(text.length), rise = new Int16Array(text.length * 3), changes = new Map<number, TextChange>();
  let scanned = 0, tempo = 0;
  // 上一帧里核对过的行（见 overlayLines）：overlays 确实是字幕，fakes 不是。
  let overlays: PixelRect[] = [], fakes: PixelRect[] = [];
  async function settle(count: number) {
    while (steady.length < count) steady.push(await persistentLines(found[steady.length]!, steady.length, frames.length, frameRate, async k => found[k]!));
  }
  // 第 k 帧能否当作 lines 的无字画面：lines 里没被这一帧的持续文字行盖住过半的行，面积占一半以上。别处零星的误检（链条、花纹）不影响判断，
  // 取样时会避开它们（见 alignCleanFrames）。
  function isClear(k: number, lines: PixelRect[]) {
    let free = 0, total = 0;
    for (const line of lines) {
      total += line.w * line.h;
      if (!overlaps(line, steady[k]!)) free += line.w * line.h;
    }
    return free * 2 >= total;
  }
  function changeAt(k: number) {
    let change = changes.get(first + k);
    if (!change) changes.set(first + k, change = textChange(frames, k, lineBox(steady[k - 1]!, region), lineBox(steady[k]!, region), width, region, reach));
    return change;
  }
  // 第 index 帧之后最近的、同一个镜头里没有 lines 的画面在缓冲区里的下标：连续 3 帧都没有（见 gone）才算，取中间一帧，
  // 偶尔一帧漏检的字幕不会被当成无字画面。
  function clearAfter(index: number, gone: (k: number) => boolean) {
    for (let k = index + 1; k + 2 < steady.length && !changeAt(k).cut && !changeAt(k + 1).cut; k++) if (gone(k) && gone(k + 1) && gone(k + 2)) return k + 1;
  }
  function cleanAfter(index: number) {
    return clearAfter(index, k => isClear(k, steady[index]!));
  }
  // 把 text 推进到第 index 帧。出现时背景恰好与文字同色的像素看不出跳变，要到这句字幕消失（或换成下一句）的那一刻才看得出，往后找到那一刻补上。
  function trackText(index: number, lines: PixelRect[], box: Uint8Array) {
    const change = index > 0 && lines.length ? changeAt(index) : undefined, started = change !== undefined && isMany(change.appeared.length, lines);
    // 新出现了文字（一句开始，或紧接着换成下一句），或换了镜头：变了色的旧文字清掉，没变色的是两句重叠的笔画、跨镜头的字幕，留下。
    if (started || change?.cut) {
      for (let i = 0; i < text.length; i++) {
        if (text[i] && jumps(frames[index - 1]!, frames[index]!, ((region.y + Math.floor(i / region.w)) * width + region.x + i % region.w) * 3)) text[i] = 0;
      }
    }
    if (started) {
      for (const i of change.appeared) text[i] = 1;
      for (const i of change.edges) edges[i] = 1;
      rise.fill(0);
      change.jumped.forEach((i, n) => rise.set(change.deltas.subarray(n * 3, n * 3 + 3), i * 3));
      scanned = first + index;
    }
    // 文字行消失后清掉它的文字像素。检测框逐帧有几个像素的出入，按外扩后的框清，免得把框边的文字像素清掉。
    const kept = lineBox(lines, region, 0.25);
    for (let i = 0; i < text.length; i++) if (!kept[i]) text[i] = edges[i] = 0;
    for (let k = Math.max(scanned - first, index) + 1; lines.length && k < steady.length; k++) {
      const later = changeAt(k);
      if (isMany(later.vanished.length, steady[k - 1]!)) {
        for (const i of later.vanished) if (box[i]) text[i] = 1;
        for (const i of later.edges) if (box[i]) edges[i] = 1;
        later.jumped.forEach((i, n) => { if (box[i] && isOpposite(rise, i * 3, later.deltas, n * 3)) edges[i] = 1; });
      }
      if (isMany(later.appeared.length, steady[k]!) || isClear(k, lines)) break;
      scanned = first + k;
    }
    // 一句话只在开头（文字刚出现，或视频一开始就有字）量一次，句内各帧用同一个去字模型，不中途切换。
    if (started || lines.length && (index === 0 || isClear(index - 1, lines))) tempo = medianMotion(motions.slice(index + 1, scanned - first + 1));
  }
  // 有字幕的帧要等后面的无字画面出现、每一行也都各自消失过（核对它是不是字幕要用，见 restore），或已预读满 ahead 帧。
  function isReady(index: number) {
    const lines = steady[index]!;
    return index + span < frames.length && (frames.length - 1 - index >= ahead + reach
      || (!lines.length || cleanAfter(index) !== undefined) && lines.every(line => clearAfter(index, k => !overlaps(line, steady[k]!)) !== undefined));
  }
  // 以第 center 帧（绝对序号）为中心的 STTN 结果，覆盖它前后的帧共用；文字范围取这些邻近帧的持续文字行。
  function passesAt(center: number) {
    let pending = passes.get(center);
    if (!pending) {
      const offset = first, at = center - offset, ids = sttnFrameIds(at, frames.length), lines: PixelRect[] = [];
      for (let k = Math.max(0, at - sttnRadius); k <= Math.min(steady.length - 1, at + sttnRadius); k++) lines.push(...steady[k]!);
      passes.set(center, pending = lines.length
        ? sttnPasses(ids.map(k => frames[k]!), ids.map(k => k + offset), unionBox(lines), width, height, run, signal) : Promise.resolve([]));
    }
    return pending;
  }
  async function restore() {
    const index = next++ - first, frame = frames[index]!, at = first + index, lines = steady[index]!;
    for (const center of passes.keys()) if (center < at - sttnRadius) passes.delete(center);
    for (const k of changes.keys()) if (k < at) changes.delete(k);
    const box = lineBox(lines, region);
    trackText(index, lines, box);
    // 换了镜头：之前的无字画面不再用。
    if (index > 0 && changeAt(index).cut) cleanBefore = undefined;
    // 没有要修补的文字：这一帧原样输出，并存为参考。
    const untouched = () => {
      reference = createReference(frame, width, region, found[index]!);
      last = { x: 0, y: 0 };
      return frame;
    };
    if (!lines.length) {
      overlays = fakes = [];
      return untouched();
    }
    // 这些文字刚出现：它之前的 3 帧是无字画面，取中间一帧（要与当前帧在同一个镜头里）。
    if (index >= 3 && !changeAt(index).cut && !changeAt(index - 1).cut && isClear(index - 1, lines) && isClear(index - 2, lines) && isClear(index - 3, lines)) {
      cleanBefore = { frame: frames[index - 2]!, lines: found[index - 2]!, busy: steady[index - 2]!, at: at - 2 };
    }
    // 字幕前后的无字画面。
    const after = cleanAfter(index), cleanFrames: CleanFrame[] = [];
    const add = (clean: { frame: Uint8Array; lines: PixelRect[]; busy: PixelRect[] }, distance: number, limit: number) => {
      if (distance < limit) cleanFrames.push({ frame: clean.frame, lines: clean.lines, busy: clean.busy, distance, confidence: Math.min(1, (limit - distance) / fade) });
    };
    if (cleanBefore) add(cleanBefore, at - cleanBefore.at, horizon);
    if (after !== undefined) add({ frame: frames[after]!, lines: found[after]!, busy: steady[after]! }, after - index, ahead);
    // 画面里的饰物、链条也会被持续认成文字，它们挪一个像素还会被当成文字出现：每一行修补前先拿无字画面核对（见 overlayLines），
    // 不是字幕的不修补。淡入淡出的字幕刚出现、快消失时很淡，拿这一行前后半秒里离两头最远的那一帧去核对。
    // 核对过是字幕的行，后面的帧不再核对；这一帧看不出来的，上一帧不是字幕就仍不修补，否则照旧修补。
    const proven = lines.filter(line => overlaps(line, overlays)), pending = lines.filter(line => !proven.includes(line));
    const probes = new Map<number, PixelRect[]>(), verdicts = new Map<PixelRect, boolean | undefined>(), witnesses = [...cleanFrames];
    for (const line of pending) {
      // 这一行在现有的无字画面里都还在（几行一先一后消失）：另找它自己消失后的画面。
      const own = witnesses.some(clean => !overlaps(line, clean.busy)) ? undefined : clearAfter(index, k => !overlaps(line, steady[k]!));
      if (own !== undefined) witnesses.push({ frame: frames[own]!, lines: [], busy: steady[own]!, distance: own - index, confidence: 1 });
      let forward = 0, backward = 0;
      while (forward < reach && index + forward + 1 < steady.length && overlaps(line, steady[index + forward + 1]!)) forward++;
      while (backward < reach && backward < index && overlaps(line, steady[index - backward - 1]!)) backward++;
      const probe = forward >= backward ? index + forward : index - backward;
      probes.set(probe, [...probes.get(probe) ?? [], line]);
    }
    for (const [probe, group] of probes) {
      (await overlayLines(frames[probe]!, width, height, group, witnesses, run, signal)).forEach((verdict, n) => verdicts.set(group[n]!, verdict));
    }
    fakes = pending.filter(line => verdicts.get(line) === false || verdicts.get(line) === undefined && overlaps(line, fakes));
    overlays = [...proven, ...pending.filter(line => verdicts.get(line))];
    // 看得出文字像素的行只修补文字（precise），其余的行（开头就有、淡入、滚动的字幕）仍按半秒内不变的像素修补（coarse）。
    const kept = lines.filter(line => !fakes.includes(line)), precise: PixelRect[] = [], coarse: PixelRect[] = [];
    for (const line of kept) {
      let count = 0;
      for (let y = line.y - region.y; y < line.y - region.y + line.h; y++) for (let x = line.x - region.x; x < line.x - region.x + line.w; x++) count += text[y * region.w + x]!;
      (isMany(count, [line]) ? precise : coarse).push(line);
    }
    if (!kept.length) return untouched();
    repaired = true;
    const mask = textMask(text, edges, lineBox(precise, region), region);
    if (coarse.length) {
      const still = stillTextMask(frames, index, box, width, region, reach), within = lineBox(coarse, region);
      for (let i = 0; i < mask.length; i++) if (within[i] && still[i]) mask[i] = 255;
    }
    const shift = reference && align(frame, width, height, region, reference, mask, last);
    const offset = shift && ringOffset(frame, width, region, reference!, mask, shift);
    const result = new Uint8Array(frame), rest = new Uint8Array(mask.length);
    let missing = false, reused = false;
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i]) continue;
      const x = i % region.w, y = (i - x) / region.w, kx = x - (shift?.x ?? 0), ky = y - (shift?.y ?? 0);
      if (!offset || !isReal(reference!, region, kx, ky)) { rest[i] = 255; missing = true; continue; }
      const target = ((region.y + y) * width + region.x + x) * 3;
      for (let c = 0; c < 3; c++) {
        result[target + c] = Math.max(0, Math.min(255, Math.round(bilinear(reference!.pixels, c, region.w * 3, 3, kx, ky, region.w, region.h) + offset(x, c))));
      }
      reused = true;
    }
    if (reused) last = shift!;
    else if (missing) {
      reference = createReference(frame, width, region, found[index]!);
      last = { x: 0, y: 0 };
    }
    if (!missing) return result;
    // 查漏的范围：笔画尖端压缩噪点大，常漏在修补范围外。只修补文字的行在文字周围 6 像素内查，其余的行各边外扩四分之一行高。
    // STTN 会把字下原有的图案补成暗色，拿它核对会把图案当成漏掉的文字，只用于后一种行；无字画面是真实像素，两种行都核对。
    const filled = new Uint8Array(rest), scope = lineBox(coarse, region, 0.25), around = grown(text, region.w, region.h, 6);
    const near = scope.map((value, i) => value || around[i] ? 1 : 0);
    const moving = isMoving(motions.slice(Math.max(0, index - sttnRadius), index + sttnRadius + 1));
    // 覆盖当前帧的各次 STTN 结果。宿主最多同时运行 2 个本地模型，逐个取。
    const sttnResults = async () => {
      const covering: SttnPass[] = [];
      for (let center = Math.max(0, Math.ceil((at - sttnRadius) / sttnRadius) * sttnRadius); center <= at + sttnRadius; center += sttnRadius) {
        covering.push(...await passesAt(center));
      }
      return covering;
    };
    // 交给 STTN 去字的行：按半秒内不变修补的行范围大，画面在动时用它；只修补文字的行在画面动得快时也用它，
    // 字下的内容几帧前后露在字外，它搬得过来，动得慢时它只能补成一团暗色，留给 big-lama 补细缝。
    // ACT: 6 按实测选定：用户近景素材（细字、布料慢动）各句的运动量 3.5–4.8，big-lama 好；AI 卡通 7.7–9.3、平移镜头 9.4 以上，STTN 的结果与真值相比
    // 高 2–3 dB。两类之间只隔 3，换素材可能判错；以后可把同一句里前后几帧露在字外的真实画面直接对齐过来，不靠模型搬。
    const bulk = tempo > 6 ? kept : coarse;
    if (bulk.length && moving) {
      const within = lineBox(bulk, region), part = rest.map((value, i) => within[i] ? value : 0);
      applySttn(await sttnResults(), at, result, width, region, part, scope, filled);
      for (let i = 0; i < rest.length; i++) if (within[i]) rest[i] = part[i]!;
    }
    // 再把字幕前后的无字画面对齐过来，换成真实像素。
    const alignTo = (target: Uint8Array) => alignCleanFrames(target, frame, width, height, region, mask, filled, near, unionBox(kept), cleanFrames, run, signal);
    const paint = (to: Uint8Array, fill: CleanFill, i: number, share: number) => {
      const pixel = ((region.y + Math.floor(i / region.w)) * width + region.x + i % region.w) * 3;
      for (let c = 0; c < 3; c++) to[pixel + c] = Math.max(0, Math.min(255, Math.round(fill.colors[i * 3 + c]! * share + to[pixel + c]! * (1 - share))));
    };
    if (!cleanFrames.length || !moving) {
      // 没有无字画面，或画面静止（输入不变时 big-lama 的输出也不变，可以直接拿来对齐）：先补完。
      const output = rest.some(value => value) ? await inpaintMask(result, width, height, region, rest, run, signal) : result;
      if (!cleanFrames.length) return output;
      const fill = await alignTo(output);
      for (let i = 0; i < rest.length; i++) if (fill.shares[i]! > 0) paint(output, fill, i, fill.shares[i]!);
      return output;
    }
    // 画面在动：对齐要一张去掉了文字、逐帧稳定、字下图案还在原位的画面，用 STTN 的结果（只用来对齐，不输出）。
    // ACT: 按用户近景素材实测选定，字幕带的闪烁值（相邻三帧的二阶差，自然运动约 3.3）：拿 STTN 的结果对齐 2.6；拿 big-lama 的结果对齐 3.7，
    // 字下的刺绣处 4.3（它补出的纹理逐帧不同，对过来的画面跟着抖）；按周围颜色抹平再对齐，字下的刺绣对不上，被补成布料。
    const target = new Uint8Array(result), part = new Uint8Array(rest);
    applySttn(await sttnResults(), at, target, width, region, part, new Uint8Array(rest.length), new Uint8Array(rest.length));
    smoothOver(target, width, region, part);
    const fill = await alignTo(target);
    // 完全对上的像素先换好，big-lama 补其余的时候看到的就是真实画面；交界处两者渐变。
    for (let i = 0; i < rest.length; i++) {
      if (fill.shares[i]! < 0.999) continue;
      paint(result, fill, i, 1);
      rest[i] = 0;
    }
    const output = rest.some(value => value) ? await inpaintMask(result, width, height, region, rest, run, signal) : result;
    for (let i = 0; i < rest.length; i++) if (fill.shares[i]! > 0 && fill.shares[i]! < 0.999) paint(output, fill, i, fill.shares[i]!);
    return output;
  }
  return {
    get repaired() { return repaired; },
    async push(frame: Uint8Array) {
      motions.push(frames.length ? frameMotion(frames.at(-1)!, frame, width, region) : 0);
      frames.push(frame);
      found.push(await textLines(frame, width, height, area, run, signal));
      await settle(frames.length - reach);
      const ready: Uint8Array[] = [];
      while (isReady(next - first)) ready.push(await restore());
      for (; first < next - span; first++) { frames.shift(); found.shift(); steady.shift(); motions.shift(); }
      return ready;
    },
    async flush() {
      await settle(frames.length);
      const ready: Uint8Array[] = [];
      while (next < first + frames.length) ready.push(await restore());
      return ready;
    },
  };
}

// 检测到的文字行，按行高外扩以盖住描边、阴影和压缩噪点，并限制在选区内。
async function textLines(frame: Uint8Array, width: number, height: number, area: PercentRect, run: LocalModelClient["run"], signal: AbortSignal) {
  const region = pixelRect(width, height, area);
  return (await detectSubtitleLines(frame, width, height, area, run, signal)).map(line => {
    const margin = Math.max(4, Math.round(line.h * 0.2));
    const x = Math.max(region.x, line.x - margin), y = Math.max(region.y, line.y - margin);
    return { x, y, w: Math.min(region.x + region.w, line.x + line.w + margin) - x, h: Math.min(region.y + region.h, line.y + line.h + margin) - y };
  });
}

// 烧录字幕会在同一位置连续出现，误检（花纹、斑点被认成文字）通常只闪现一两帧。
// 一行与相邻帧的检测框重叠过半才算连续出现，向前向后累计不足 0.2 秒的视为误检，不修补。
// ACT: 0.2 秒按实测选定：误检多为孤立单帧，真字幕连续数十帧。被持续误检的饰物、花纹过得了这一关：整段处理时另拿无字画面核对
//（见 overlayLines），预览没有无字画面可比，仍会把它们当作文字擦除。
async function persistentLines(lines: PixelRect[], index: number, count: number, frameRate: number, linesAt: (k: number) => Promise<PixelRect[]>) {
  const needed = Math.max(3, Math.round(frameRate / 5)), kept: PixelRect[] = [];
  for (const line of lines) {
    let length = 1;
    for (const step of [-1, 1]) {
      for (let k = index + step; k >= 0 && k < count && length < needed && overlaps(line, await linesAt(k)); k += step) length++;
    }
    if (length >= needed) kept.push(line);
  }
  return kept;
}

function overlaps(line: PixelRect, others: PixelRect[]) {
  let shared = 0;
  for (const other of others) {
    shared += Math.max(0, Math.min(line.x + line.w, other.x + other.w) - Math.max(line.x, other.x))
      * Math.max(0, Math.min(line.y + line.h, other.y + other.h) - Math.max(line.y, other.y));
  }
  return shared * 2 >= line.w * line.h;
}

// 选区大小的遮罩，文字行检测框（各边外扩 grow 倍行高）内为 255。
function lineBox(lines: PixelRect[], region: PixelRect, grow = 0) {
  const box = new Uint8Array(region.w * region.h);
  for (const line of lines) {
    const margin = Math.round(line.h * grow);
    const left = Math.max(0, line.x - region.x - margin), right = Math.min(region.w, line.x - region.x + line.w + margin);
    for (let y = Math.max(0, line.y - region.y - margin); y < Math.min(region.h, line.y - region.y + line.h + margin); y++) {
      box.fill(255, y * region.w + left, y * region.w + right);
    }
  }
  return box;
}

// 第 p 个字节起的像素在某段包含 index 帧、长 reach + 1 帧的窗口内各通道标准差都不超过 2。
// 窗口可在当前帧前后滑动，短句中段、刚出现或即将消失的字幕都能找到完整落在句内的一段。
// sums 是调用方提供的缓冲区，按帧存放三个通道值及其平方的前缀和。
function isStill(frames: ArrayLike<Uint8Array>, index: number, p: number, reach: number, sums: Float64Array) {
  const from = Math.max(0, index - reach), to = Math.min(frames.length - 1, index + reach), length = Math.min(reach, to - from) + 1;
  if (length < 3) return false;
  sums.fill(0, 0, 6);
  for (let s = from; s <= to; s++) {
    const k = (s - from + 1) * 6;
    for (let c = 0; c < 3; c++) {
      const v = frames[s]![p + c]!;
      sums[k + c] = sums[k + c - 6]! + v;
      sums[k + c + 3] = sums[k + c - 3]! + v * v;
    }
  }
  for (let start = Math.max(from, index - length + 1); start <= Math.min(index, to - length + 1); start++) {
    const a = (start - from) * 6, b = a + length * 6;
    let still = true;
    for (let c = 0; c < 3 && still; c++) {
      const mean = (sums[b + c]! - sums[a + c]!) / length;
      still = (sums[b + c + 3]! - sums[a + c + 3]!) / length - mean * mean <= 4;
    }
    if (still) return true;
  }
  return false;
}

// 烧录字幕在一句台词期间静止，AI 视频的背景持续变化：框内只修补半秒内几乎不变的像素（字心、描边、阴影），
// 字间和笔画间的真实背景原样保留，模型只补细缝。
// ACT: 标准差 2、半秒窗口、外扩 3 像素按合成字幕与用户近景素材实测选定。背景几乎不动的近景里静止像素接近整框，
// 效果退化为整框重画；静止像素不足一成（如滚动字幕）时也退回整框。淡入淡出期间文字本身在变，可能留下淡影。
// 看得出文字何时出现或消失的行不走这里（见 textChange），只有看不出的行才用。
function stillTextMask(frames: ArrayLike<Uint8Array>, index: number, box: Uint8Array, width: number, region: PixelRect, reach: number) {
  const still = new Uint8Array(box.length), sums = new Float64Array((2 * reach + 2) * 6);
  let boxed = 0, count = 0;
  for (let i = 0; i < box.length; i++) {
    if (!box[i]) continue;
    boxed++;
    const p = ((region.y + Math.floor(i / region.w)) * width + region.x + i % region.w) * 3;
    if (isStill(frames, index, p, reach, sums)) { still[i] = 1; count++; }
  }
  if (count * 10 < boxed) return box;
  // 外扩 3 像素盖住抗锯齿边缘（2 像素时文字压在运动边缘处会留下灰点），但不超出检测框。
  const mask = new Uint8Array(box.length), radius = 3;
  for (let i = 0; i < box.length; i++) {
    if (!still[i]) continue;
    const x = i % region.w, y = Math.floor(i / region.w);
    for (let dy = Math.max(-radius, -y); dy <= Math.min(radius, region.h - 1 - y); dy++) {
      for (let dx = Math.max(-radius, -x); dx <= Math.min(radius, region.w - 1 - x); dx++) {
        const j = (y + dy) * region.w + x + dx;
        if (box[j]) mask[j] = 255;
      }
    }
  }
  return mask;
}

const fewestText = 40;
// 一帧相对上一帧的文字变化（选区内的像素下标）：appeared 是新出现的文字，vanished 是刚消失的，edges 是这些文字半透明的边缘；
// jumped 是检测框内所有颜色跳变的像素，deltas 依次是它们三个通道的变化量。cut 是这一帧换了镜头，其余各项为空。
interface TextChange { appeared: number[]; vanished: number[]; edges: number[]; jumped: number[]; deltas: Int16Array; cut: boolean }

// 两次颜色变化（各三个通道）方向相反、幅度相近：文字出现时把像素推向文字的颜色，消失时原路退回。
// ACT: 两者之和不超过各自幅度之和的四成算相近：用户近景素材里文字旁两次都跳变的像素，这个比例实测为 0.08–0.28。
function isOpposite(a: Int16Array, i: number, b: Int16Array, k: number) {
  let sum = 0, size = 0;
  for (let c = 0; c < 3; c++) {
    sum += Math.abs(a[i + c]! + b[k + c]!);
    size += Math.abs(a[i + c]!) + Math.abs(b[k + c]!);
  }
  return sum <= size * 0.4 && (a[i]! !== 0 || a[i + 1]! !== 0 || a[i + 2]! !== 0);
}

// 两帧在第 p 个字节起的像素上颜色相差超过 20。
function jumps(a: Uint8Array, b: Uint8Array, p: number) {
  return Math.max(Math.abs(a[p]! - b[p]!), Math.abs(a[p + 1]! - b[p + 1]!), Math.abs(a[p + 2]! - b[p + 2]!)) > 20;
}

// 第 p 个字节起的像素在 from..to 帧内各通道标准差都不超过 limit。
function isSteady(frames: ArrayLike<Uint8Array>, from: number, to: number, p: number, limit: number) {
  const count = to - from + 1;
  for (let c = 0; c < 3; c++) {
    let sum = 0, squares = 0;
    for (let k = from; k <= to; k++) {
      const v = frames[k]![p + c]!;
      sum += v; squares += v * v;
    }
    if (squares / count - (sum / count) ** 2 > limit * limit) return false;
  }
  return true;
}

// 烧录字幕出现和消失都在一帧之间，一句话期间不变；画面里一直不动的背景没有这一下跳变，运动的物体跳变后不会停住半秒。
// 第 k 帧与上一帧颜色跳变的像素里，此后半秒不变的是新出现的文字（只看 shown，第 k 帧的文字行检测框），
// 此前半秒不变的是刚消失的文字（只看 hidden，上一帧的检测框）。两句字幕紧接着交替时两种都有。
// 文字半透明的边缘混着背景，跟着背景波动：标准差放宽到 8 的算边缘；背景动得大时这样也认不出，调用方再拿出现和消失两次的变化量核对
//（见 isOpposite）。边缘里紧挨文字的才并入修补范围（见 textMask）。
// ACT: 跳变 20、标准差 4 和 8 按用户近景素材实测选定（白字深色背景，漏在外面的边缘像素标准差 5.6）。淡入淡出的字幕没有一帧之间的跳变，
// 这里找不到，调用方退回 stillTextMask；出现和消失时背景都恰好与文字同色的像素也找不到，靠修补范围外扩和查漏补上。
function textChange(frames: ArrayLike<Uint8Array>, k: number, hidden: Uint8Array, shown: Uint8Array, width: number, region: PixelRect, reach: number): TextChange {
  const appeared: number[] = [], vanished: number[] = [], edges: number[] = [], jumped: number[] = [], deltas: number[] = [];
  // 换镜头时整个画面都在这一帧变了颜色，新镜头里不动的东西（饰物、花纹）看起来就像刚出现的文字：检测框外每隔 4 个像素取一个，
  // 三分之二以上都跳变的那一帧不找文字。
  // ACT: 三分之二按实测选定：用户素材两处换镜头是 0.86 和 0.93，快速平移的镜头最高 0.47。前后两个镜头相近时认不出来；
  // 恰好在换镜头时出现的字幕要等它消失才看得出文字像素，在那之前按半秒内不变的像素修补。
  let moved = 0, outside = 0;
  for (let y = 0; y < region.h; y += 4) {
    for (let x = 0; x < region.w; x += 4) {
      if (shown[y * region.w + x] || hidden[y * region.w + x]) continue;
      outside++;
      if (jumps(frames[k - 1]!, frames[k]!, ((region.y + y) * width + region.x + x) * 3)) moved++;
    }
  }
  if (moved * 3 > outside * 2) return { appeared, vanished, edges, jumped, deltas: new Int16Array(0), cut: true };
  const to = Math.min(frames.length - 1, k + reach), from = Math.max(0, k - 1 - reach);
  for (let i = 0; i < shown.length; i++) {
    if (!shown[i] && !hidden[i]) continue;
    const p = ((region.y + Math.floor(i / region.w)) * width + region.x + i % region.w) * 3;
    if (!jumps(frames[k - 1]!, frames[k]!, p)) continue;
    jumped.push(i);
    for (let c = 0; c < 3; c++) deltas.push(frames[k]![p + c]! - frames[k - 1]![p + c]!);
    const after = shown[i]! > 0 && to - k >= 2, before = hidden[i]! > 0 && k - 1 - from >= 2;
    if (after && isSteady(frames, k, to, p, 4)) appeared.push(i);
    if (before && isSteady(frames, from, k - 1, p, 4)) vanished.push(i);
    if (after && isSteady(frames, k, to, p, 8) || before && isSteady(frames, from, k - 1, p, 8)) edges.push(i);
  }
  // 跳变明细只在文字出现或消失的那一帧用得上，其余帧不留（画面在动时每帧都有上万个跳变的像素）。
  const kept = appeared.length >= fewestText || vanished.length >= fewestText;
  return { appeared, vanished, edges, jumped: kept ? jumped : [], deltas: Int16Array.from(kept ? deltas : []), cut: false };
}

// count 个像素够不够算作 lines 里出现或消失了文字：至少 fewestText 个，且不少于检测框面积的 2%。
// ACT: 实测一行字幕的文字像素占检测框的 15–20%，画面运动碰巧造成的只有零星几个。
function isMany(count: number, lines: PixelRect[]) {
  return count >= Math.max(fewestText, lines.reduce((sum, line) => sum + line.w * line.h, 0) * 0.02);
}

// 修补范围：box 内的文字像素，加上与它相连（4 像素以内）的边缘像素，再外扩 3 像素盖住更淡的光晕和阴影、填上笔画之间的细缝，不超出检测框。
// 周围 3x3 内不足 3 个文字像素的零星点不算。
function textMask(text: Uint8Array, edges: Uint8Array, box: Uint8Array, region: PixelRect) {
  const solid = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    if (!text[i] || !box[i]) continue;
    const x = i % region.w, y = (i - x) / region.w;
    let count = 0;
    for (let ny = Math.max(0, y - 1); ny <= Math.min(region.h - 1, y + 1); ny++) for (let nx = Math.max(0, x - 1); nx <= Math.min(region.w - 1, x + 1); nx++) count += text[ny * region.w + nx]!;
    if (count >= 3) solid[i] = 1;
  }
  let reached = solid;
  for (let n = 0; n < 4; n++) {
    const before = reached;
    reached = grown(before, region.w, region.h, 1).map((value, i) => value && (before[i] || edges[i]) ? 1 : 0);
  }
  // 闭运算（多外扩 2 像素再收回）：笔画之间剩下一两个像素宽的细缝，两边的阴影叠在一起，留着就是一道暗线。
  // ACT: 3 和 2 按用户近景素材实测选定：文字出现前后，文字外 1–4 像素的亮度平均变化为 -4.5、-2.6、-1.6、-1.2。阴影更宽的字幕外面还会留一圈淡影；
  // 只凭出现前后两帧量不准阴影有多宽（画面在动时各圈平均值有 ±2.5 的出入），以后可拿对齐后的无字画面来量。
  const outside = grown(grown(reached, region.w, region.h, 5).map(value => value ? 0 : 1), region.w, region.h, 2);
  return outside.map((value, i) => !value && box[i] ? 255 : 0);
}

// 参考画面：选区内的原画面、对齐用的亮度，以及哪些像素是可以沿用的真实背景。
interface Reference { pixels: Uint8Array; luma: Uint8Array; real: Uint8Array }
type Shift = { x: number; y: number };

const luma = (data: ArrayLike<number>, i: number) => (data[i]! * 77 + data[i + 1]! * 150 + data[i + 2]! * 29) >> 8;

// lines 是这一帧检测到的全部文字行（含一闪而过的）。框各边外扩四分之一行高，盖住描边、阴影和检测框每帧几像素的抖动，框内不算真实背景。
function createReference(frame: Uint8Array, width: number, region: PixelRect, lines: PixelRect[]): Reference {
  const pixels = new Uint8Array(region.w * region.h * 3), brightness = new Uint8Array(region.w * region.h);
  for (let y = 0; y < region.h; y++) {
    const source = ((region.y + y) * width + region.x) * 3;
    pixels.set(frame.subarray(source, source + region.w * 3), y * region.w * 3);
  }
  for (let i = 0; i < brightness.length; i++) brightness[i] = luma(pixels, i * 3);
  return { pixels, luma: brightness, real: lineBox(lines, region, 0.25).map(value => value ? 0 : 1) };
}

function isReal(reference: Reference, region: PixelRect, x: number, y: number) {
  return x >= 0 && y >= 0 && x <= region.w - 1 && y <= region.h - 1 && reference.real[Math.round(y) * region.w + Math.round(x)]! > 0;
}

// 从上一帧的位移 start 附近估计背景相对参考画面的平移：frame(p + shift) ≈ reference(p)。字幕和不可沿用的像素不参与比较，
// 亮度差截断到 24，少量局部运动不会拉偏结果；对不上时返回空。与视频物体擦除的对齐方式相同。
// ACT: 只估计平移，且相邻帧变化不超过 27 像素；推拉、旋转都对不上，退回逐帧修补。以后可换特征点求单应矩阵。
function align(frame: Uint8Array, width: number, height: number, region: PixelRect, reference: Reference, mask: Uint8Array, start: Shift) {
  const cost = (dx: number, dy: number, stride: number) => {
    let sum = 0, count = 0;
    for (let y = 0; y < region.h; y += stride) {
      const ty = y + dy;
      if (region.y + ty < 0 || region.y + ty >= height) continue;
      for (let x = 0; x < region.w; x += stride) {
        const tx = x + dx, i = y * region.w + x;
        if (!reference.real[i] || region.x + tx < 0 || region.x + tx >= width) continue;
        if (tx >= 0 && tx < region.w && ty >= 0 && ty < region.h && mask[ty * region.w + tx]) continue;
        sum += Math.min(24, Math.abs(luma(frame, ((region.y + ty) * width + region.x + tx) * 3) - reference.luma[i]!));
        count++;
      }
    }
    return count >= 64 ? sum / count : Infinity;
  };
  const search = (cx: number, cy: number, radius: number, step: number, stride: number) => {
    let best = { x: cx, y: cy, cost: Infinity };
    for (let dy = -radius; dy <= radius; dy += step) for (let dx = -radius; dx <= radius; dx += step) {
      const value = cost(cx + dx, cy + dy, stride);
      if (value < best.cost) best = { x: cx + dx, y: cy + dy, cost: value };
    }
    return best;
  };
  const coarse = search(Math.round(start.x), Math.round(start.y), 24, 3, 6);
  if (!Number.isFinite(coarse.cost)) return;
  const fine = search(coarse.x, coarse.y, 3, 1, 2);
  if (!(fine.cost <= 10)) return;
  const refine = (minus: number, plus: number) => {
    const curve = minus - 2 * fine.cost + plus;
    return curve > 0 ? Math.max(-0.5, Math.min(0.5, (minus - plus) / (2 * curve))) : 0;
  };
  return { x: fine.x + refine(cost(fine.x - 1, fine.y, 2), cost(fine.x + 1, fine.y, 2)),
    y: fine.y + refine(cost(fine.x, fine.y - 1, 2), cost(fine.x, fine.y + 1, 2)) };
}

// 笔画外 2 像素一圈的背景与参考画面比较，按 32 像素宽的竖条取各通道中位差、条间线性插值，跟上光线和画面局部的慢变化。
// 去掉这部分后平均残差仍超过 3，说明背景不只是平移（人物动作、推拉、换镜头），返回空，不沿用。
// ACT: 阈值 3 按实测选定：静止与平移画面的残差在 0.1–3，AI 视频里人物在动时多在 4 以上。
function ringOffset(frame: Uint8Array, width: number, region: PixelRect, reference: Reference, mask: Uint8Array, shift: Shift) {
  const bandWidth = 32, count = Math.ceil(region.w / bandWidth), ring = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const x = i % region.w, y = (i - x) / region.w;
    for (let ny = Math.max(0, y - 2); ny <= Math.min(region.h - 1, y + 2); ny++) {
      for (let nx = Math.max(0, x - 2); nx <= Math.min(region.w - 1, x + 2); nx++) ring[ny * region.w + nx] = 1;
    }
  }
  const bands = Array.from({ length: count }, () => [[], [], []] as number[][]), samples: number[][] = [];
  for (let i = 0; i < ring.length; i++) {
    const x = i % region.w, y = (i - x) / region.w, kx = x - shift.x, ky = y - shift.y;
    if (!ring[i] || mask[i] || !isReal(reference, region, kx, ky)) continue;
    const target = ((region.y + y) * width + region.x + x) * 3, sample = [x];
    for (let c = 0; c < 3; c++) {
      const difference = frame[target + c]! - bilinear(reference.pixels, c, region.w * 3, 3, kx, ky, region.w, region.h);
      bands[Math.floor(x / bandWidth)]![c]!.push(difference);
      sample.push(difference);
    }
    samples.push(sample);
  }
  const valid = bands.map(band => band[0]!.length >= 8 ? band.map(values => values.sort((a, b) => a - b)[values.length >> 1]!) : undefined);
  if (samples.length < 50 || !valid.some(Boolean)) return;
  // 样本太少的竖条借用最近的有效竖条。
  const medians = valid.map((_, b) => {
    for (let d = 0; ; d++) {
      const median = valid[b - d] ?? valid[b + d];
      if (median) return median;
    }
  });
  const offset = (x: number, c: number) => {
    const position = Math.max(0, Math.min(count - 1, (x + 0.5) / bandWidth - 0.5)), b = Math.floor(position), f = position - b;
    return medians[b]![c]! * (1 - f) + medians[Math.min(count - 1, b + 1)]![c]! * f;
  };
  let error = 0;
  for (const [x, ...differences] of samples) for (let c = 0; c < 3; c++) error += Math.abs(differences[c]! - offset(x!, c));
  return error <= 3 * 3 * samples.length ? offset : undefined;
}

// STTN（多帧修补）一次看 sttnFrames 帧 640x120 的画面：中心前后各 sttnRadius 帧，再隔 sttnRadius 帧往外取参考。
// 模型只接受带字幕的原画面，自己识别并去掉文字，不需要遮罩；输出只用在要修补的像素上。
// ACT: 13 帧按单个张量 64MB 上限与显卡单次约 0.65 秒（CPU 约 5.5 秒）选定；参考帧只取缓冲区内的，看不到更远的画面。
const sttnWidth = 640, sttnHeight = 120, sttnRadius = 4, sttnFrames = 13;
interface ModelTile { x: number; y: number; scale: number }
interface SttnPass { tile: ModelTile; ids: number[]; output: Float32Array }

// 选区内相邻两帧的亮度平均差（隔点取样）。
function frameMotion(previous: Uint8Array, frame: Uint8Array, width: number, region: PixelRect) {
  let sum = 0, count = 0;
  for (let y = region.y; y < region.y + region.h; y += 2) {
    for (let x = region.x; x < region.x + region.w; x += 2, count++) sum += Math.abs(luma(frame, (y * width + x) * 3) - luma(previous, (y * width + x) * 3));
  }
  return count ? sum / count : 0;
}

// 几帧亮度差的中位数；取中位数，重复帧和偶尔一跳不改变结果。
function medianMotion(motions: number[]) {
  return [...motions].sort((a, b) => a - b)[motions.length >> 1] ?? 0;
}

// 前后几帧亮度差的中位数超过 1.5 算画面在动。
// ACT: 1.5 按实测选定：静止画面 0–0.4（压缩噪点），用户近景布料 5.5，AI 视频约 11，平移镜头约 19。
function isMoving(motions: number[]) {
  return medianMotion(motions) > 1.5;
}

// 以 center 为中心送进 STTN 的帧下标：先是邻近帧，再隔 sttnRadius 帧往两侧取参考。
function sttnFrameIds(center: number, count: number) {
  const ids: number[] = [];
  for (let k = Math.max(0, center - sttnRadius); k <= Math.min(count - 1, center + sttnRadius); k++) ids.push(k);
  for (let distance = 2 * sttnRadius; ids.length < sttnFrames && distance < count; distance += sttnRadius) {
    for (const k of [center - distance, center + distance]) if (k >= 0 && k < count && ids.length < sttnFrames) ids.push(k);
  }
  return ids;
}

function unionBox(lines: PixelRect[]): PixelRect {
  const left = Math.min(...lines.map(line => line.x)), top = Math.min(...lines.map(line => line.y));
  return { x: left, y: top, w: Math.max(...lines.map(line => line.x + line.w)) - left, h: Math.max(...lines.map(line => line.y + line.h)) - top };
}

// 盖住文字范围的模型窗口（帧坐标），modelWidth x modelHeight 是模型的输入尺寸。字太高时整块缩小送入（按 STTN 的高度算，上下至少各留 16 像素，
// 各模型用同一个缩放比例），太宽时横向分块，块间至少重叠四分之一。单行字幕在 720p、1080p 里通常不用缩放，按原分辨率处理。
function modelTiles(width: number, height: number, box: PixelRect, modelWidth: number, modelHeight: number): ModelTile[] {
  const scale = Math.min(Math.max(1, (box.h + 32) / sttnHeight), width / modelWidth, height / modelHeight);
  // 窗口落在整像素上：不缩放时原样取像素，半像素插值会让字变糊，模型认不出就会留下笔画。
  const w = modelWidth * scale, h = modelHeight * scale, y = Math.round(Math.max(0, Math.min(height - h, box.y + (box.h - h) / 2)));
  const from = box.x - 16, to = box.x + box.w + 16, count = to - from <= w ? 1 : Math.ceil((to - from - w) / (w * 0.75)) + 1;
  return Array.from({ length: count }, (_, k) => {
    const x = count === 1 ? (from + to - w) / 2 : from + (to - from - w) * k / (count - 1);
    return { x: Math.round(Math.max(0, Math.min(width - w, x))), y, scale };
  });
}

// 每个窗口跑一次 STTN；frames 与 ids 一一对应，ids 用于之后按帧取结果。输出值在 -1..1。
async function sttnPasses(frames: Uint8Array[], ids: number[], box: PixelRect, width: number, height: number,
  run: LocalModelClient["run"], signal: AbortSignal) {
  const plane = sttnWidth * sttnHeight, passes: SttnPass[] = [];
  for (const tile of modelTiles(width, height, box, sttnWidth, sttnHeight)) {
    signal.throwIfAborted();
    const data = new Float32Array(frames.length * 3 * plane);
    frames.forEach((frame, k) => {
      for (let v = 0; v < sttnHeight; v++) {
        const sy = tile.y + (v + 0.5) * tile.scale - 0.5;
        for (let u = 0; u < sttnWidth; u++) {
          const sx = tile.x + (u + 0.5) * tile.scale - 0.5;
          for (let c = 0; c < 3; c++) data[(k * 3 + c) * plane + v * sttnWidth + u] = bilinear(frame, c, width * 3, 3, sx, sy, width, height) / 127.5 - 1;
        }
      }
    });
    const dims = [frames.length, 3, sttnHeight, sttnWidth];
    const { outputs } = await run({ id: "sttn", inputs: { frames: packLocalTensor("float32", dims, data) }, outputs: ["output"] }, signal);
    signal.throwIfAborted();
    if (outputs.output?.dims.join(",") !== dims.join(",")) throw new Error("模型输出尺寸或格式与图片不符");
    passes.push({ tile, ids, output: floats(outputs.output) });
  }
  return passes;
}

// 把覆盖第 target 帧的各次 STTN 结果平均后写进 rest 标记的像素，并清掉这些标记；返回是否还有没盖到的像素。
// 分块重叠处按到块左右边缘的距离渐变，避免接缝。
// scope（文字行附近）里不在 rest 中、与 STTN 结果（它自己会去字）相差 40 以上的像素是漏掉的文字，也换掉，并在 extra 里标出。
function applySttn(passes: SttnPass[], target: number, result: Uint8Array, width: number, region: PixelRect, rest: Uint8Array,
  scope: Uint8Array, extra: Uint8Array) {
  const plane = sttnWidth * sttnHeight, sums = new Float32Array(rest.length * 3), weights = new Float32Array(rest.length);
  const beside = scope.map((value, i) => value || rest[i] ? 1 : 0);
  for (const { tile, ids, output } of passes) {
    const k = ids.indexOf(target), right = tile.x + sttnWidth * tile.scale;
    if (k < 0) continue;
    for (let i = 0; i < rest.length; i++) {
      if (!beside[i]) continue;
      const x = region.x + i % region.w, y = region.y + Math.floor(i / region.w);
      const u = (x + 0.5 - tile.x) / tile.scale - 0.5, v = (y + 0.5 - tile.y) / tile.scale - 0.5;
      if (u < -0.5 || v < -0.5 || u > sttnWidth - 0.5 || v > sttnHeight - 0.5) continue;
      const weight = Math.max(0.01, Math.min(1, (x + 0.5 - tile.x) / 16, (right - x - 0.5) / 16));
      for (let c = 0; c < 3; c++) sums[i * 3 + c]! += weight * bilinear(output, (k * 3 + c) * plane, sttnWidth, 1, u, v, sttnWidth, sttnHeight);
      weights[i]! += weight;
    }
  }
  let remaining = false;
  for (let i = 0; i < rest.length; i++) {
    if (!beside[i]) continue;
    if (!weights[i]) { remaining ||= rest[i]! > 0; continue; }
    const pixel = ((region.y + Math.floor(i / region.w)) * width + region.x + i % region.w) * 3;
    const color = [0, 1, 2].map(c => Math.max(0, Math.min(255, Math.round((sums[i * 3 + c]! / weights[i]! + 1) * 127.5))));
    if (!rest[i]) {
      if (Math.abs(result[pixel]! - color[0]!) + Math.abs(result[pixel + 1]! - color[1]!) + Math.abs(result[pixel + 2]! - color[2]!) <= 40 * 3) continue;
      extra[i] = 255;
    }
    result.set(color, pixel);
    rest[i] = 0;
  }
  return remaining;
}

// RAFT 光流：输入两帧 480x360 的画面（0–255），输出第一帧每个像素到第二帧对应位置的位移。
const raftWidth = 480, raftHeight = 360;
// 无字画面：lines 是这一帧检测到的零星文字，distance 是与当前帧相隔的帧数，confidence 在接近可用界限时从 1 降到 0。
interface CleanFrame { frame: Uint8Array; lines: PixelRect[]; busy: PixelRect[]; distance: number; confidence: number }

function raftFrame(frame: Uint8Array, width: number, height: number, tile: ModelTile) {
  const plane = raftWidth * raftHeight, data = new Float32Array(3 * plane);
  for (let v = 0; v < raftHeight; v++) {
    const sy = tile.y + (v + 0.5) * tile.scale - 0.5;
    for (let u = 0; u < raftWidth; u++) {
      const sx = tile.x + (u + 0.5) * tile.scale - 0.5;
      for (let c = 0; c < 3; c++) data[c * plane + v * raftWidth + u] = bilinear(frame, c, width * 3, 3, sx, sy, width, height);
    }
  }
  return data;
}

async function raftFlow(from: Float32Array, to: Float32Array, run: LocalModelClient["run"], signal: AbortSignal) {
  const dims = [1, 3, raftHeight, raftWidth];
  const { outputs } = await run({ id: "raft", inputs: { 0: packLocalTensor("float32", dims, from), 1: packLocalTensor("float32", dims, to) }, outputs: ["12006"] }, signal);
  signal.throwIfAborted();
  const flow = outputs["12006"];
  if (flow?.dims.join(",") !== [1, 2, raftHeight, raftWidth].join(",")) throw new Error("模型输出尺寸或格式与图片不符");
  return floats(flow);
}

// w x h 的遮罩外扩 r 像素。
function grown(mask: Uint8Array, w: number, h: number, r: number) {
  const out = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const x = i % w, y = (i - x) / w;
    for (let ny = Math.max(0, y - r); ny <= Math.min(h - 1, y + r); ny++) out.fill(1, ny * w + Math.max(0, x - r), ny * w + Math.min(w - 1, x + r) + 1);
  }
  return out;
}

// 把 unknown 内的值换成周围已知值的平滑过渡：先按行在左右已知值间线性插值，再做四邻平均。
function membrane(values: Float32Array, unknown: Uint8Array, w: number, h: number) {
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w;) {
      if (!unknown[y * w + x]) { x++; continue; }
      const start = x;
      while (x < w && unknown[y * w + x]) x++;
      const left = start > 0 ? values[y * w + start - 1]! : undefined, right = x < w ? values[y * w + x]! : undefined;
      for (let k = start; k < x; k++) {
        const f = (k - start + 1) / (x - start + 1);
        values[y * w + k] = left === undefined ? right ?? 0 : right === undefined ? left : left * (1 - f) + right * f;
      }
    }
  }
  for (let n = 0; n < 40; n++) {
    for (let i = 0; i < values.length; i++) {
      if (!unknown[i]) continue;
      const x = i % w, y = (i - x) / w;
      values[i] = (values[y * w + Math.max(0, x - 1)]! + values[y * w + Math.min(w - 1, x + 1)]! + values[Math.max(0, y - 1) * w + x]! + values[Math.min(h - 1, y + 1) * w + x]!) / 4;
    }
  }
}

// 把选区里 holes 标记的像素换成周围颜色的平滑过渡，直接改 frame。
function smoothOver(frame: Uint8Array, width: number, region: PixelRect, holes: Uint8Array) {
  let left = region.w, top = region.h, right = 0, bottom = 0;
  for (let i = 0; i < holes.length; i++) {
    if (!holes[i]) continue;
    const x = i % region.w, y = (i - x) / region.w;
    left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
  }
  if (right <= left) return;
  // 外扩 1 像素，取到洞外的颜色。
  left = Math.max(0, left - 1); top = Math.max(0, top - 1); right = Math.min(region.w, right + 1); bottom = Math.min(region.h, bottom + 1);
  const w = right - left, h = bottom - top, unknown = new Uint8Array(w * h), values = new Float32Array(w * h);
  const pixelAt = (j: number) => ((region.y + top + Math.floor(j / w)) * width + region.x + left + j % w) * 3;
  for (let j = 0; j < w * h; j++) unknown[j] = holes[(top + Math.floor(j / w)) * region.w + left + j % w] ? 1 : 0;
  for (let c = 0; c < 3; c++) {
    for (let j = 0; j < w * h; j++) values[j] = frame[pixelAt(j) + c]!;
    membrane(values, unknown, w, h);
    for (let j = 0; j < w * h; j++) if (unknown[j]) frame[pixelAt(j) + c] = Math.max(0, Math.min(255, Math.round(values[j]!)));
  }
}

// 无字画面对齐后的结果（选区大小）：colors 是换上去的真实颜色，shares 是它该占的比例（0 是对不上，1 是完全换掉，之间是交界处的渐变）。
interface CleanFill { colors: Float32Array; shares: Float32Array }

// 把字幕前后的无字画面整张对齐到当前帧，取其中的真实像素换掉 targets 标记的像素。result 是对齐与核对用的当前帧：文字已经去掉
//（修补模型补过，或按周围颜色抹平），只读不改。
// 每张无字画面：用光流求当前帧各像素在它里面的位置，来回两个方向的光流对得上（相差不超过 1 像素）才算可信，
// 被可信像素包围的零星小洞也算可信；它与当前帧在文字外一圈的色差平滑地补进文字区靠近接缝的部分，跟上光线变化。
// 两张都可信时，颜色接近就按时间远近混合，相差大就取更接近 result 的那张（另一张多半被挡住或对错了位置）；
// 都不可信的像素不换，交界处渐变 2 像素。每个像素只从真实画面取样一次，不经逐帧传递，不会越传越歪。
// 修补范围里与无字画面几乎一样的像素其实没被文字盖住（外扩的一圈、被当成静止文字圈进来的平整背景），沿用原帧，只补上文字阴影造成的明暗差。
// scope（文字行附近）里没修补、与每张可信的无字画面都相差 40 以上的像素是漏掉的文字，一并换掉，也不拿它们算色差。
// ACT: 文字外一圈平均色差超过 30 的无字画面整张不用（换了镜头）：同一镜头内实测为 4–20。两张颜色相差 24 算不接近，按用户近景与合成字幕素材实测选定。
// 只有一张无字画面可信的像素没有第二张可以核对；光流在两种运动交界处偶尔出错，以后可加相邻帧之间的一致性检查。
async function alignCleanFrames(result: Uint8Array, original: Uint8Array, width: number, height: number, region: PixelRect, mask: Uint8Array,
  targets: Uint8Array, scope: Uint8Array, box: PixelRect, cleanFrames: CleanFrame[], run: LocalModelClient["run"], signal: AbortSignal): Promise<CleanFill> {
  const apart = (a: ArrayLike<number>, i: number, b: ArrayLike<number>, k: number) => Math.abs(a[i]! - b[k]!) + Math.abs(a[i + 1]! - b[k + 1]!) + Math.abs(a[i + 2]! - b[k + 2]!);
  const colors = new Float32Array(targets.length * 3), alphas = new Float32Array(targets.length), weights = new Float32Array(targets.length);
  let left = region.w, top = region.h, right = 0, bottom = 0;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const x = i % region.w, y = (i - x) / region.w;
    left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
  }
  const ring = 6, plane = raftWidth * raftHeight;
  for (const tile of modelTiles(width, height, box, raftWidth, raftHeight)) {
    signal.throwIfAborted();
    // 这一块要处理的范围（帧坐标）：文字区外扩一圈，且在模型窗口内。
    const tileRight = tile.x + raftWidth * tile.scale, tileBottom = tile.y + raftHeight * tile.scale;
    const x0 = Math.max(0, Math.ceil(tile.x), region.x + left - ring), x1 = Math.min(width, Math.floor(tileRight), region.x + right + ring);
    const y0 = Math.max(0, Math.ceil(tile.y), region.y + top - ring), y1 = Math.min(height, Math.floor(tileBottom), region.y + bottom + ring);
    const w = x1 - x0, h = y1 - y0, size = w * h;
    if (w <= 0 || h <= 0) continue;
    const pixelAt = (j: number) => ((y0 + Math.floor(j / w)) * width + x0 + j % w) * 3;
    const regionAt = (j: number) => {
      const x = x0 + j % w - region.x, y = y0 + Math.floor(j / w) - region.y;
      return x >= 0 && y >= 0 && x < region.w && y < region.h ? y * region.w + x : -1;
    };
    const hole = new Uint8Array(size);
    for (let j = 0; j < size; j++) hole[j] = mask[regionAt(j)] ? 1 : 0;
    const near = grown(hole, w, h, ring), doubt = hole.map((value, j) => !value && scope[regionAt(j)] ? 1 : 0), current = raftFrame(result, width, height, tile);
    const candidates: { color: Float32Array; valid: Uint8Array; leftover: Uint8Array; clean: CleanFrame }[] = [];
    for (const clean of cleanFrames) {
      const other = raftFrame(clean.frame, width, height, tile);
      const toClean = await raftFlow(current, other, run, signal), fromClean = await raftFlow(other, current, run, signal);
      const hidden = clean.lines.map(line => {
        const margin = Math.round(line.h * 0.25);
        return { x: line.x - margin, y: line.y - margin, w: line.w + 2 * margin, h: line.h + 2 * margin };
      });
      const color = new Float32Array(size * 3), inside = new Uint8Array(size), consistent = new Uint8Array(size), miss = new Float32Array(size);
      for (let j = 0; j < size; j++) {
        if (!near[j]) continue;
        const u = (x0 + j % w + 0.5 - tile.x) / tile.scale - 0.5, v = (y0 + Math.floor(j / w) + 0.5 - tile.y) / tile.scale - 0.5;
        const du = bilinear(toClean, 0, raftWidth, 1, u, v, raftWidth, raftHeight), dv = bilinear(toClean, plane, raftWidth, 1, u, v, raftWidth, raftHeight);
        const ru = u + du, rv = v + dv;
        if (ru < 1 || rv < 1 || ru > raftWidth - 2 || rv > raftHeight - 2) continue;
        const rx = tile.x + (ru + 0.5) * tile.scale - 0.5, ry = tile.y + (rv + 0.5) * tile.scale - 0.5;
        if (hidden.some(line => rx >= line.x && rx < line.x + line.w && ry >= line.y && ry < line.y + line.h)) continue;
        inside[j] = 1;
        for (let c = 0; c < 3; c++) color[j * 3 + c] = bicubic(clean.frame, c, width * 3, 3, rx, ry, width, height);
        const eu = du + bilinear(fromClean, 0, raftWidth, 1, ru, rv, raftWidth, raftHeight), ev = dv + bilinear(fromClean, plane, raftWidth, 1, ru, rv, raftWidth, raftHeight);
        miss[j] = eu * eu + ev * ev;
        if (miss[j]! <= 1) consistent[j] = 1;
      }
      // 没有纹理的暗处、平整处，来回光流会差一两个像素，颜色却没错，不用的话整片交给修补模型，有的帧会补成别的颜色；东西真的挪了位置的地方
      //（摆动的流苏、挂件）差得多，它的边缘也有一圈只差一两个像素的像素，取来的却是别的内容。按对不上的像素连成的片来分：
      // 一片里最多只差 5 像素的，其中差 2 像素以内的也算可信；有差得更多的，整片都不算。
      // ACT: 5 和 2 按带真值的合成字幕实测选定：暗处平整区各片的最大偏差是 1.5–4.8 像素，摆动的流苏处是 4.5–37；上限取 4–6 时两类素材都比不放宽好
      //（+0.4 dB 和 +0.1 dB），取 8 时流苏处退回原样，不分片一律放宽到 2 像素则流苏处差 0.7 dB。两类的界限挨得近，换素材可能分错。
      const visited = new Uint8Array(size), patch: number[] = [], cap = 5 ** 2;
      for (let start = 0; start < size; start++) {
        if (visited[start] || !inside[start] || consistent[start]) continue;
        patch.length = 0;
        patch.push(start);
        visited[start] = 1;
        let worst = 0;
        for (let n = 0; n < patch.length; n++) {
          const j = patch[n]!, x = j % w;
          worst = Math.max(worst, miss[j]!);
          for (const k of [x ? j - 1 : -1, x < w - 1 ? j + 1 : -1, j - w, j + w]) {
            if (k < 0 || k >= size || visited[k] || !inside[k] || consistent[k]) continue;
            visited[k] = 1;
            patch.push(k);
          }
        }
        if (worst <= cap) for (const j of patch) if (miss[j]! <= 4) visited[j] = 2;
      }
      for (let j = 0; j < size; j++) if (visited[j] === 2) consistent[j] = 1;
      // 闭运算：外扩 1 像素再收回 1 像素，补上被可信像素包围的小洞。
      const outside = grown(grown(consistent, w, h, 1).map(value => value ? 0 : 1), w, h, 1);
      const valid = inside.map((value, j) => value && (consistent[j] || !outside[j]) ? 1 : 0);
      const leftover = doubt.map((value, j) => value && valid[j] && apart(color, j * 3, result, pixelAt(j)) > 40 * 3 ? 1 : 0);
      const unknown = valid.map((value, j) => hole[j] || leftover[j] || !value ? 1 : 0);
      // 色差只在接缝附近可信：离已知像素 6 像素内照补，再远逐渐少补，14 像素外不补。文字区只有外面一圈已知像素时，把那一圈的色差
      // 一路推进几十像素深的中间会带偏一片；细字的笔画缝里就有已知像素，都在 6 像素内。far 是各像素到最近已知像素的步数（上下左右）。
      // ACT: 6 和 14 按实测选定：粗体合成字幕不限距离时文字区整片偏暗 10 级，用户近景素材的细字需要笔画缝里的色差才看不出修补块。
      const difference = new Float32Array(size), far = new Uint16Array(size);
      for (let j = 0; j < size; j++) if (unknown[j]) far[j] = Math.min(999, (j % w ? far[j - 1]! : 999) + 1, (j >= w ? far[j - w]! : 999) + 1);
      for (let j = size - 1; j >= 0; j--) if (unknown[j]) far[j] = Math.min(far[j]!, ((j + 1) % w ? far[j + 1]! : 999) + 1, (j + w < size ? far[j + w]! : 999) + 1);
      let error = 0, count = 0;
      for (let c = 0; c < 3; c++) {
        for (let j = 0; j < size; j++) {
          const gap = unknown[j] ? 0 : result[pixelAt(j) + c]! - color[j * 3 + c]!;
          difference[j] = Math.max(-40, Math.min(40, gap));
          if (!unknown[j]) { error += Math.abs(gap); count++; }
        }
        membrane(difference, unknown, w, h);
        for (let j = 0; j < size; j++) color[j * 3 + c]! += difference[j]! * Math.max(0, Math.min(1, (14 - far[j]!) / 8));
      }
      if (count && error / count <= 30) candidates.push({ color, valid, leftover, clean });
    }
    if (!candidates.length) continue;
    const fill = new Float32Array(size * 3), alpha = new Float32Array(size), fillable = new Uint8Array(size);
    for (let j = 0; j < size; j++) {
      let chosen = candidates.filter(candidate => candidate.valid[j]);
      const repaired = targets[regionAt(j)]! > 0;
      if (!repaired && !(chosen.length && chosen.every(candidate => candidate.leftover[j]))) continue;
      fillable[j] = 1;
      if (chosen.length === 2) {
        // 修补过的像素取更接近修补结果的那张；漏掉的文字处 result 还是文字，取时间上更近的那张。
        const [a, b] = chosen as [typeof chosen[0], typeof chosen[0]], pixel = pixelAt(j);
        if (apart(a.color, j * 3, b.color, j * 3) > 24 * 3) {
          chosen = [(repaired ? apart(a.color, j * 3, result, pixel) <= apart(b.color, j * 3, result, pixel) : a.clean.distance <= b.clean.distance) ? a : b];
        }
      }
      let total = 0;
      for (const { color, clean } of chosen) {
        const weight = clean.confidence / (clean.distance + 1);
        for (let c = 0; c < 3; c++) fill[j * 3 + c]! += weight * color[j * 3 + c]!;
        total += weight;
        alpha[j] = Math.max(alpha[j]!, clean.confidence);
      }
      for (let c = 0; c < 3 && total; c++) fill[j * 3 + c]! /= total;
    }
    // 无字画面与原帧（original，去字前）几乎一样的像素其实没被文字盖住，沿用原帧，纹理一个像素都不动；紧挨文字的几个像素不沿用，免得留下描边的淡影。
    // 文字的阴影让这些像素整片暗了几级：补上它们与无字画面色差的局部中位数（周围 5x5 内同类像素）。阴影是一片同向的偏差，中位数跟得上，
    // 不补的话笔画之间留下暗线；对齐差一个像素造成的色差只是细细一条，不影响中位数。
    const textual = new Uint8Array(size);
    for (let j = 0; j < size; j++) if (alpha[j] && apart(fill, j * 3, original, pixelAt(j)) > 12 * 3) textual[j] = 1;
    const beside = grown(textual, w, h, 2), kept = alpha.map((value, j) => value && !beside[j] ? 1 : 0), lifted = new Float32Array(size * 3), sample: number[] = [];
    for (let j = 0; j < size; j++) {
      if (!kept[j]) continue;
      const x = j % w, y = (j - x) / w;
      for (let c = 0; c < 3; c++) {
        sample.length = 0;
        for (let ny = Math.max(0, y - 2); ny <= Math.min(h - 1, y + 2); ny++) {
          for (let nx = Math.max(0, x - 2); nx <= Math.min(w - 1, x + 2); nx++) {
            if (kept[ny * w + nx]) sample.push(fill[(ny * w + nx) * 3 + c]! - original[pixelAt(ny * w + nx) + c]!);
          }
        }
        lifted[j * 3 + c] = original[pixelAt(j) + c]! + sample.sort((p, q) => p - q)[sample.length >> 1]!;
      }
    }
    for (let j = 0; j < size; j++) {
      if (!kept[j]) continue;
      fill.set(lifted.subarray(j * 3, j * 3 + 3), j * 3);
      alpha[j] = 1;
    }
    for (let j = 0; j < size; j++) {
      const i = regionAt(j);
      if (!alpha[j]) continue;
      const x = j % w, y = (j - x) / w;
      let covered = 0, count = 0;
      for (let ny = Math.max(0, y - 2); ny <= Math.min(h - 1, y + 2); ny++) {
        for (let nx = Math.max(0, x - 2); nx <= Math.min(w - 1, x + 2); nx++) {
          if (!fillable[ny * w + nx]) continue;
          count++;
          if (alpha[ny * w + nx]) covered++;
        }
      }
      // 分块重叠处按到块左右边缘的距离渐变。
      const weight = Math.max(0.01, Math.min(1, (x0 + x + 0.5 - tile.x) / 16, (tileRight - x0 - x - 0.5) / 16)), soft = alpha[j]! * covered / count;
      for (let c = 0; c < 3; c++) colors[i * 3 + c]! += weight * soft * fill[j * 3 + c]!;
      alphas[i]! += weight * soft;
      weights[i]! += weight;
    }
  }
  const shares = new Float32Array(targets.length);
  for (let i = 0; i < targets.length; i++) {
    if (!alphas[i]) continue;
    shares[i] = alphas[i]! / weights[i]!;
    for (let c = 0; c < 3; c++) colors[i * 3 + c]! /= alphas[i]!;
  }
  return { colors, shares };
}

// lines 里各行是不是叠在画面上的字幕：true 是，false 不是，undefined 看不出来。画面里本来就有的饰物、链条、花纹也会被持续认成文字，
// 字幕来了又走，它们一直都在：按光流求出当前帧各像素在无字画面里的位置（不管那里零星检测到过什么），是字幕的话框里会多出文字，
// 是画面里的东西则无字画面的同一处也有它。
// 多出来的像素：在每张可用的无字画面里，对应位置周围 5x5 内都找不到相差 40 以内的颜色（光流差一两个像素不算），够多（见 isMany）就是字幕。
// 框外 8 像素一圈有一半以上也找不到的无字画面不可用（换了镜头，或这一处对不上）；没有可用的，或它们盖不住半个框时看不出来。
// ACT: 5x5、40 和 8 像素按实测选定：用户素材里被认成文字的饰物、链条核对 260 多次，多出的像素最多 11 个；合成字幕（硬切、淡入）占框的 8% 以上。
// 文字不到框的 2% 又没有一下子出现或消失的字幕（淡入的省略号）会被当成画面里的东西；以后可加文字识别来分辨。
async function overlayLines(frame: Uint8Array, width: number, height: number, lines: PixelRect[], cleanFrames: CleanFrame[],
  run: LocalModelClient["run"], signal: AbortSignal): Promise<(boolean | undefined)[]> {
  if (!lines.length || !cleanFrames.length) return lines.map(() => undefined);
  const margin = 8, plane = raftWidth * raftHeight;
  // 每行一块（框各边外扩 margin）：0 没看过，1 看过但找不到，2 找得到。
  const states = lines.map(line => new Uint8Array((line.w + 2 * margin) * (line.h + 2 * margin)));
  for (const tile of modelTiles(width, height, unionBox(lines), raftWidth, raftHeight)) {
    const current = raftFrame(frame, width, height, tile);
    for (const clean of cleanFrames) {
      const flow = await raftFlow(current, raftFrame(clean.frame, width, height, tile), run, signal);
      lines.forEach((line, n) => {
        // 这张无字画面里这一行还在（两行字幕一先一后消失）：不能拿它核对这一行。
        if (overlaps(line, clean.busy)) return;
        const w = line.w + 2 * margin, found = new Uint8Array(states[n]!.length);
        let around = 0, missed = 0;
        for (let p = 0; p < found.length; p++) {
          const x = line.x - margin + p % w, y = line.y - margin + Math.floor(p / w);
          if (x < 0 || y < 0 || x >= width || y >= height) continue;
          const u = (x + 0.5 - tile.x) / tile.scale - 0.5, v = (y + 0.5 - tile.y) / tile.scale - 0.5;
          if (u < 0 || v < 0 || u > raftWidth - 1 || v > raftHeight - 1) continue;
          const ru = u + bilinear(flow, 0, raftWidth, 1, u, v, raftWidth, raftHeight), rv = v + bilinear(flow, plane, raftWidth, 1, u, v, raftWidth, raftHeight);
          const rx = Math.round(tile.x + (ru + 0.5) * tile.scale - 0.5), ry = Math.round(tile.y + (rv + 0.5) * tile.scale - 0.5);
          if (rx < 2 || ry < 2 || rx >= width - 2 || ry >= height - 2) continue;
          found[p] = 1;
          for (let oy = -2; oy <= 2 && found[p] === 1; oy++) {
            for (let ox = -2; ox <= 2; ox++) {
              const i = (y * width + x) * 3, k = ((ry + oy) * width + rx + ox) * 3;
              if (Math.abs(frame[i]! - clean.frame[k]!) + Math.abs(frame[i + 1]! - clean.frame[k + 1]!) + Math.abs(frame[i + 2]! - clean.frame[k + 2]!) <= 40 * 3) { found[p] = 2; break; }
            }
          }
          if (x >= line.x && x < line.x + line.w && y >= line.y && y < line.y + line.h) continue;
          around++;
          if (found[p] === 1) missed++;
        }
        if (!around || missed * 2 > around) return;
        for (let p = 0; p < found.length; p++) states[n]![p] = Math.max(states[n]![p]!, found[p]!);
      });
    }
  }
  return lines.map((line, n) => {
    let fresh = 0, known = 0;
    for (let y = 0; y < line.h; y++) {
      for (let x = 0; x < line.w; x++) {
        const state = states[n]![(y + margin) * (line.w + 2 * margin) + x + margin]!;
        if (state) known++;
        if (state === 1) fresh++;
      }
    }
    return known * 2 < line.w * line.h ? undefined : isMany(fresh, [line]);
  });
}

async function inpaintMask(frame: Uint8Array, width: number, height: number, region: PixelRect, mask: Uint8Array,
  run: LocalModelClient["run"], signal: AbortSignal) {
  let left = width, top = height, right = 0, bottom = 0;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const x = region.x + i % region.w, y = region.y + Math.floor(i / region.w);
    left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
  }
  const result = new Uint8Array(frame);
  // big-lama 只接受 512 正方形输入，扁长裁块会被拉伸变形。每块取居中的正方形画面等比缩放进出，四周各留 64 像素上下文，
  // 只写回中间部分；所有块都从同一张原帧取样。单行字幕在长宽都不小于 512 的画面里裁块正好 512，不需要缩放。
  const side = Math.min(width, height, Math.max(512, bottom - top + 256)), tileSize = Math.max(1, side >> 1, side - 128);
  for (let y = top; y < bottom; y += tileSize) {
    for (let x = left; x < right; x += tileSize) {
      signal.throwIfAborted();
      const tile = { x, y, w: Math.min(tileSize, right - x), h: Math.min(tileSize, bottom - y) };
      const crop = { x: Math.max(0, Math.min(width - side, x + (tile.w - side >> 1))),
        y: Math.max(0, Math.min(height - side, y + (tile.h - side >> 1))), w: side, h: side };
      await repairTile(frame, result, width, tile, crop, mask, region, run, signal);
    }
  }
  return result;
}

// 按 offset + y * row + x * column 读取的双线性取样，越界坐标贴边。
function bilinear(data: ArrayLike<number>, offset: number, row: number, column: number, x: number, y: number, w: number, h: number) {
  x = Math.max(0, Math.min(w - 1, x)); y = Math.max(0, Math.min(h - 1, y));
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
  const a = offset + y0 * row + x0 * column, b = x0 + 1 < w ? column : 0, d = y0 + 1 < h ? row : 0;
  return (data[a]! * (1 - fx) + data[a + b]! * fx) * (1 - fy) + (data[a + d]! * (1 - fx) + data[a + d + b]! * fx) * fy;
}

// Catmull-Rom 三次插值，取样方式同 bilinear；比双线性清楚，用于从无字画面取真实像素。
function bicubic(data: ArrayLike<number>, offset: number, row: number, column: number, x: number, y: number, w: number, h: number) {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const kernel = (t: number) => [((-0.5 * t + 1) * t - 0.5) * t, (1.5 * t - 2.5) * t * t + 1, ((-1.5 * t + 2) * t + 0.5) * t, (0.5 * t - 0.5) * t * t];
  const wx = kernel(x - x0), wy = kernel(y - y0);
  let sum = 0;
  for (let j = 0; j < 4; j++) {
    const line = offset + Math.max(0, Math.min(h - 1, y0 - 1 + j)) * row;
    for (let i = 0; i < 4; i++) sum += data[line + Math.max(0, Math.min(w - 1, x0 - 1 + i)) * column]! * wx[i]! * wy[j]!;
  }
  return sum;
}

async function repairTile(frame: Uint8Array, result: Uint8Array, width: number, tile: PixelRect, crop: PixelRect,
  mask: Uint8Array, region: PixelRect, run: LocalModelClient["run"], signal: AbortSignal) {
  const masked = (x: number, y: number) => x >= region.x && x < region.x + region.w && y >= region.y && y < region.y + region.h
    && mask[(y - region.y) * region.w + x - region.x]! > 0;
  let hasText = false;
  for (let y = tile.y; y < tile.y + tile.h && !hasText; y++) for (let x = tile.x; x < tile.x + tile.w && !hasText; x++) hasText = masked(x, y);
  if (!hasText) return;
  const size = 512, plane = size * size, scale = crop.w / size, origin = (crop.y * width + crop.x) * 3;
  const image = new Float32Array(3 * plane), hole = new Float32Array(plane);
  // 缩小时只要对应的原像素中有一个需要修补就算修补，避免细笔画在缩放中漏掉。
  const span = (k: number) => [Math.floor(k * scale), Math.max(Math.floor(k * scale) + 1, Math.ceil((k + 1) * scale))] as const;
  for (let y = 0; y < size; y++) {
    const sy = (y + 0.5) * scale - 0.5, [top, bottom] = span(y);
    for (let x = 0; x < size; x++) {
      const sx = (x + 0.5) * scale - 0.5, i = y * size + x, [left, right] = span(x);
      for (let c = 0; c < 3; c++) image[c * plane + i] = bilinear(frame, origin + c, width * 3, 3, sx, sy, crop.w, crop.h) / 255;
      for (let my = top; my < bottom && !hole[i]; my++) for (let mx = left; mx < right && !hole[i]; mx++) if (masked(crop.x + mx, crop.y + my)) hole[i] = 1;
    }
  }
  // big-lama 用场景图训练，复杂纹理和直线结构补得比人脸训练的 LaMa-Dilated 好。它的傅里叶单元由五维矩阵乘法实现，
  // DirectML 无法执行，固定走 CPU。输出为 0–255，已和原图合成。
  // ACT: CPU 每块约 1.3 秒（16 核 8 线程实测），比 LaMa-Dilated 走显卡慢约 9 倍；以后可改写傅里叶单元的计算图让它走显卡。
  const { outputs } = await run({ id: "bigLama", device: "cpu", inputs: {
    image: packLocalTensor("float32", [1, 3, size, size], image), mask: packLocalTensor("float32", [1, 1, size, size], hole),
  }, outputs: ["output"] }, signal);
  signal.throwIfAborted();
  const tensor = outputs.output;
  if (tensor?.dims.join(",") !== [1, 3, size, size].join(",")) throw new Error("模型输出尺寸或格式与图片不符");
  const pixels = floats(tensor).map(value => value / 255);
  // 修补区整体可能带几级色偏：比较修补区边缘的生成值与紧邻的原像素，按平均差校正，避免平整背景上出现色块。
  const offset = [0, 0, 0];
  let edges = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      if (!hole[i]) continue;
      for (const j of [x > 0 ? i - 1 : -1, x + 1 < size ? i + 1 : -1, y > 0 ? i - size : -1, y + 1 < size ? i + size : -1]) {
        if (j < 0 || hole[j]) continue;
        edges++;
        for (let c = 0; c < 3; c++) offset[c]! += image[c * plane + j]! - pixels[c * plane + i]!;
      }
    }
  }
  if (edges) for (let c = 0; c < 3; c++) offset[c]! /= edges;
  for (let y = tile.y; y < tile.y + tile.h; y++) {
    const oy = (y - crop.y + 0.5) / scale - 0.5;
    for (let x = tile.x; x < tile.x + tile.w; x++) {
      if (!masked(x, y)) continue;
      const ox = (x - crop.x + 0.5) / scale - 0.5, target = (y * width + x) * 3;
      for (let c = 0; c < 3; c++) result[target + c] = Math.max(0, Math.min(255, Math.round(255 * (bilinear(pixels, c * plane, size, 1, ox, oy, size, size) + offset[c]!))));
    }
  }
}

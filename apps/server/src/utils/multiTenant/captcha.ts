import { randomInt } from "node:crypto";

// 直接画笔迹，避免 SVG 的文字节点泄露答案。略去容易混淆的 I、O 等字母。
const letters = {
  A: "M0 22L8 0L16 22M3 14L13 14", B: "M1 0L1 22L9 22C18 22 18 11 9 11L1 11M9 11C17 11 17 0 9 0L1 0",
  C: "M15 3C-3 -10 -3 32 15 19", D: "M1 0L1 22L6 22C19 22 19 0 6 0Z",
  E: "M15 0L1 0L1 22L15 22M1 11L12 11", F: "M15 0L1 0L1 22M1 11L12 11",
  G: "M15 4C-3 -12 -3 34 15 20L15 12L9 12", H: "M1 0L1 22M15 0L15 22M1 11L15 11",
  J: "M3 0L14 0L14 15C14 24 1 24 1 16", K: "M1 0L1 22M15 0L1 13M7 8L16 22",
  M: "M0 22L0 0L8 13L16 0L16 22", N: "M1 22L1 0L15 22L15 0",
  P: "M1 22L1 0L9 0C18 0 18 12 9 12L1 12", R: "M1 22L1 0L9 0C18 0 18 12 9 12L1 12M8 12L16 22",
  S: "M15 3C2 -7 -6 10 8 11C22 13 14 29 1 19", T: "M0 0L16 0M8 0L8 22",
  U: "M1 0L1 15C1 25 15 25 15 15L15 0", V: "M0 0L8 22L16 0",
  W: "M0 0L3 22L8 9L13 22L16 0", X: "M0 0L16 22M16 0L0 22",
  Y: "M0 0L8 12L16 0M8 12L8 22", Z: "M0 0L16 0L0 22L16 22",
};
const glyphs = Object.entries(letters);

export function drawCaptcha() {
  let answer = "";
  let paths = "";
  for (let i = 0; i < 4; i++) {
    const [letter, shape] = glyphs[randomInt(glyphs.length)];
    answer += letter;
    const d = shape.replace(/-?\d+/g, value => String(Number(value) + randomInt(-1, 2)));
    const transform = `translate(${i * 28 + randomInt(8, 13)} ${randomInt(6, 13)}) rotate(${randomInt(-15, 16)} 8 11)`;
    paths += `<path transform="${transform}" d="${d}"/>`;
  }
  const lines = Array.from({ length: 3 }, () => `M0 ${randomInt(40)} Q60 ${randomInt(-25, 65)} 120 ${randomInt(40)}`);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40" fill="none">
    <rect width="120" height="40" fill="#eef3fa"/>
    <g stroke="#233c65" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round">${paths}</g>
    <path stroke="#5476a6" stroke-width="1.5" opacity=".6" d="${lines.join(" ")}"/>
  </svg>`;
  return { answer, svg };
}

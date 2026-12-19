import { $ } from "bun";

// Docker 构建和 Linux 站点打包都在各自的临时目录中编译，版本与 Windows 运行库一致。
const version = "1.8.2";
const sha256 = "bcee25589bb8052d9e155369f6759a05729a2022d2a8085c1aa4345108523077";
const source = `https://codeload.github.com/ggml-org/whisper.cpp/tar.gz/refs/tags/v${version}`;
const directory = process.argv[2];
if (!directory || process.platform !== "linux") throw new Error("请指定 Linux 下的独立编译目录");

const run = $.cwd(directory);
await run`curl --proto '=https' -fsS --retry 3 --connect-timeout 15 -o whisper.tar.gz ${source}`;
await run`echo ${sha256 + "  whisper.tar.gz"} | sha256sum -c -`;
await run`tar -xzf whisper.tar.gz --strip-components=1`;
// 镜像会在不同 CPU 上运行，不能沿用构建机的指令集或依赖额外的 ggml 动态库。
const disabled = ["WHISPER_BUILD_TESTS", "WHISPER_BUILD_SERVER", "BUILD_SHARED_LIBS", "GGML_OPENMP", "GGML_NATIVE",
  "GGML_SSE42", "GGML_AVX", "GGML_AVX2", "GGML_BMI2", "GGML_F16C", "GGML_FMA"];
await run`cmake -S . -B build -DCMAKE_BUILD_TYPE=Release ${disabled.map(option => "-D" + option + "=OFF")}`;
await run`cmake --build build --target whisper-cli --parallel 4`;

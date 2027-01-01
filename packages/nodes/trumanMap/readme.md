# 白模预演TrumanMap

在画布中搭建三维白模场景：用 AI、整套影视景或素材库布景，安排人物走位与对白，自动分镜运镜，并导出预演小样、镜头表和分镜图，适合拍摄前的白模预演。

## 输入与输出

- 输入支持剧本或说明文字；连接后 AI 和按对白分镜以它为准，场景为空时可“按剧本一键预演”。
- 右上角“导出”可勾选导出预演小样（MP4，720p 或 1080p）、镜头表（含每镜截图的网页，可打印或另存 PDF）和分镜到画布。
- 分镜到画布会在节点右侧逐镜创建图片节点，可继续连接图生图、图生视频；需要启用图片节点插件。

## 使用方法

1. 点击节点封面打开场景编辑器。
2. 搭景：空场景可选一键布景中的常见影视景、粘贴剧本，或在对话框描述要求让 AI 搭建；也可从素材库拖入建筑、家具和人物，用画笔铺地形、地貌、道路和河流。
3. 演绎：拖动人物脚底的蓝圈画出走位路线，点击锚点调整到达时间、速度和停靠；也可让 AI 安排表演和动作。
4. 分镜：在时间轴点击“分镜”自动排机位并剪辑，或按对白分镜；在取景窗中调整景别、焦段和运镜。
5. 在“世界 → 天气 → 云型”叠加卷积云、积云、体积云、乌云等，分别调节每层强度。到“时间”选清晨或傍晚，朝太阳方向看云底和云边的颜色变化。“世界 → 光照”提供日戏、黄昏、火烧云、夜戏、阴天和雨夜预设。选“火烧云”会切换到当地日落前十分钟，并用多云和体积云替换当前天气。
6. 选中人物、物体或地面位置，点击左侧“打光”，添加聚光灯、点光源、面光源或平行光。拖动灯泡移动灯位，拖动准星改变照射目标。每个场景最多 8 盏灯，其中 1 盏聚光灯可投射阴影。
7. 按 Ctrl+S 保存，关闭场景时自动保存；完成后从右上角导出。

## 布光、关键帧与人物追光

- 打开“打光”，从悬浮工具条添加灯具。点灯泡或时间轴上的灯名选灯，拖红、绿、蓝三轴移动，点旋转按钮后拖动圆环改变朝向。准星按钮可切换为移动照射目标。点光源向四周发光，只调灯位。灯在视野外时，点悬浮条上的灯名聚焦。
- 在时间轴定位，点“打帧”或灯名旁的加号，记录位置、照向、颜色和强度。之后换个时间拖动操作轴，或从“调光”修改颜色和强度，会自动写入该时刻的关键帧。两帧之间自动过渡，首帧之前和末帧之后保持对应帧的状态。
- 双击灯光轨道可添加关键帧。点菱形定位，拖动改时间，左右键微调，Delete 删除。每盏灯最多 128 个关键帧。
- 选中聚光灯，点“追光”选择人物。“固定灯位”会转动灯头对准人物，“随人移动”还会跟随人物位移。追光期间手动照向暂停生效，灯位、颜色和强度关键帧仍可编辑。关闭追光后恢复原来的照向。

- 在“布光预设”中切换三点布光、伦勃朗、蝴蝶光、分割光、冷暖霓虹或月夜逆光。切换时只替换刚添加的一组。手动调整组内任意灯具或点击“保留并新增”后，下一套会叠加到现有灯光上。
- 选中一盏灯，可调颜色、色温和强度，或把“常亮”改为“闪烁”“呼吸”“雷电”。峰值决定最亮时的强度，幅度控制明暗变化。闪烁与呼吸可调周期，雷电可调两次主闪之间的间隔。
- 起始时间以成片开头为零点。要让雷电只出现一次，在时间轴定位，选中该灯并在“调光”中点击“当前帧”，关闭“循环”。没有演绎和机位时，从添加第一盏灯开始计时。
- “循环试播”会跳过起始时间，在场景暂停时也能预览当前灯效。试播、灯位辅助线和“仅当前灯”“仅环境”都只影响编辑视口。导出按成片时间采样各灯的实际设置。

## 操作

- 点击场景右上角的键盘图标查看按键和触屏手势，可在默认、Blender、C4D、Unity 和 UE 之间切换视角操作模式。选择保存在本机，不随场景共享。
- 默认模式下，中键拖动平移，按住右键环视，WASD 移动，空格上升，Shift 下降。滚轮朝指针位置推近或拉远，环视时朝画面中心推拉。
- Blender 模式下，中键拖动环绕，Shift 或 Ctrl 配合中键平移或推拉。按 Shift 加反引号进入漫游，移动鼠标环视，WASD 移动，左键或回车确认，右键或 Esc 恢复原视角。
- C4D 模式下，按住 1、2、3 配合左键拖动，分别平移、推拉、环绕。按 O 聚焦所选物体，H 查看全部。
- Unity 和 UE 模式下，按住右键用 WASD 飞行，滚轮调速。Unity 用 E/Q 沿镜头升降，按住 Shift 加速。UE 用 E/Q 垂直升降，R/F 沿镜头升降，左键拖动空白处前进后退或转向，Ctrl+Alt 配合左键框选。
- 模式切换作用于主视口，取景窗和物体编辑沿用白模预演的操作。
- 按住物体可直接拖动；框选多件后可整批拖动，滚轮或 R 旋转，Shift 抬高，Ctrl+D 复制。
- 场景编辑支持撤销和重做。

## AI

- 对话使用 Toonflow Agent 中配置的文本模型，模型需要支持工具调用；每次最多附 4 张参考图。
- 新建造型时使用内置的“白模预演TrumanMap”建模工具；首次使用需联网下载建模引擎，服务端需要 Node.js 22.2 及以上。

场景保存在工作区的 `assets/<节点ID>/scene.json`，生成的模型也保存在该目录；插件不会自动删除作品或缓存。

## 许可

本地素材为原创程序化几何。AI 部分派生自 Holodeck（MIT），其 examples 数据为 CC0，范围见 https://github.com/instruktlabs/holodeck/blob/96eb3121e62f15aa7e761d75cbbfa3efcdbafda2/LICENSING.md 。

人形动作来自 Quaternius 的 Universal Animation Library（https://quaternius.com/packs/universalanimationlibrary.html 及 https://quaternius.com/packs/universalanimationlibrary2.html ），采用 CC0 1.0 Universal，已重定向到插件人物骨架。

以下 MIT 条款适用于 Holodeck 派生内容和加载解压器 fzstd 0.1.1：

MIT License

Holodeck: Copyright (c) 2026 Matthew Kissinger
fzstd: Copyright (c) 2020 Arjun Barrett

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

SunCalc 2.1.1（BSD-2-Clause），来源 https://github.com/mourner/suncalc/tree/v2.1.1 。

Copyright (c) 2026, Volodymyr Agafonkin
All rights reserved.

Redistribution and use in source and binary forms, with or without modification, are
permitted provided that the following conditions are met:

   1. Redistributions of source code must retain the above copyright notice, this list of
      conditions and the following disclaimer.

   2. Redistributions in binary form must reproduce the above copyright notice, this list
      of conditions and the following disclaimer in the documentation and/or other materials
      provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY
EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE
COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION)
HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR
TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

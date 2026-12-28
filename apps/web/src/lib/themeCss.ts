// 自定义规则只在宿主指定的区域内生效。先在离线样式表中解析，检查通过后才挂到页面。
const nodeBody = '[data-theme-part="canvas"] .vue-flow__node .nodeSkeleton:not(.documentNode) > .cardContainer > .contentCard > .el-card__body';
const protectedParts = ".el-color-picker, .el-button--primary, .themePreview, .themeCssDialog, .settingsDialog, .singleAgentDialog";
function excludeParts(selectors: string) {
  return `:not(:where(${selectors}, :is(${selectors}) *))`;
}
const localOnly = excludeParts(protectedParts + ", .vue-flow");
const nodeOnly = excludeParts(protectedParts);
const partSelector = /^(?:(html\.dark|html\[theme-mode="(?:light|dark)"\]) )?\[data-theme-part="(home|sidebar|settings|agent|userMessage|assistantMessage|composer|canvas)"\](.*)$/;
const state = /:(?:hover|focus-visible|focus-within|focus|active|disabled|checked|first-child|last-child)\b/g;

function scopedSelector(selector: string) {
  const match = partSelector.exec(selector.trim());
  if (!match) throw new Error(`自定义 CSS 请选择可换肤区域，例如 [data-theme-part="sidebar"] .sidebarItem。请修改 ${selector}`);
  const [, mode, part, tail] = match;
  const prefix = mode ? mode + " " : "";
  const root = `[data-theme-part="${part}"]`;
  // 以宿主锚点为起点，只能选后代，不能通过兄弟选择器、通配符或伪元素离开区域。
  if (tail.replace(state, "").replace(/\.[\w-]+/g, "").replace(/[ >]/g, "")) {
    throw new Error(`区域后只支持类名、子级、后代和交互状态选择器，请修改 ${selector}`);
  }
  if (part === "settings") {
    if (tail !== " .groupHeader") throw new Error("设置区域仅支持 .groupHeader 标题，不能覆盖通用设置控件");
    // 标题同行还有“恢复默认设置”等操作，不能随标题一起被隐藏。
    return prefix + root + tail + " > h3";
  }
  if (part === "canvas") {
    if (!/^ \.vue-flow__node \.contentCard(?=[ .:]|$)/.test(tail)) throw new Error("画布只允许修改 .vue-flow__node .contentCard 的卡片内部样式");
    return prefix + nodeBody + tail.slice(" .vue-flow__node .contentCard".length) + nodeOnly;
  }
  return prefix + root + tail + localOnly;
}

// 检查浏览器展开后的属性，简写、动画帧和普通声明走相同的限制。
const propertyGroups = [
  /^(?:color|background(?:-[a-z-]+)?|box-shadow|text-shadow|opacity|outline(?:-[a-z-]+)?)$/,
  /^border(?:-(?:top|left|right|bottom|inline|block|start|end|width|style|color|image|source|slice|outset|repeat))+$/,
  /^(?:font-weight|font-style|letter-spacing|word-spacing|line-height|text-align|text-decoration(?:-[a-z-]+)?|white-space(?:-[a-z-]+)?)$/,
  /^(?:display|flex(?:-[a-z-]+)?|grid(?:-[a-z-]+)?|order|(?:justify|align|place)-(?:content|items|self))$/,
  /^(?:(?:row-|column-)?gap|(?:margin|padding)(?:-[a-z-]+)?|(?:min-|max-)?(?:height|width|inline-size|block-size))$/,
  /^(?:transform|transform-origin|translate|rotate|animation(?:-[a-z-]+)?|transition(?:-[a-z-]+)?)$/,
];
function allowedProperty(name: string) {
  return propertyGroups.some(group => group.test(name));
}

const animationName = /^[a-zA-Z][\w-]*$/;

function checkDeclarations(style: CSSStyleDeclaration, frame = false) {
  for (const name of style) {
    if (!allowedProperty(name) || (frame && /^(animation|transition)/.test(name))) {
      throw new Error(`主题 CSS 不支持 ${name}，请保留通用设置控制的外观`);
    }
    if (style.getPropertyPriority(name)) throw new Error("主题 CSS 不能使用 !important");
    // 整条简写由 var() 提供时，浏览器会留下无法检查取值的子属性。
    if ((name === "animation-name" || name === "transition-property") && !style.getPropertyValue(name).trim()) {
      throw new Error("请明确指定动画名称或过渡属性，不支持用变量替代整条动效声明");
    }
  }
  if (style.transform && !/^(?:none|(?:(?:translate|rotate)(?:[XYZ]|3d)?\([-\d.,%a-z\s+]+\)\s*)+)$/i.test(style.transform)) {
    throw new Error("主题 CSS 的 transform 仅支持平移和旋转，缩放由通用设置控制");
  }
  if (style.transitionProperty && style.transitionProperty.split(",").some(name => !allowedProperty(name.trim()) && name.trim() !== "none")) {
    throw new Error("请为 transition 明确指定允许过渡的属性");
  }
}

export function compileThemeCss(source: string) {
  if (typeof CSSStyleSheet === "undefined" || !CSSStyleSheet.prototype.replaceSync) {
    throw new Error("当前浏览器无法安全解析自定义 CSS，请升级浏览器或清空自定义 CSS");
  }
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(source);
  const names = new Set<string>();
  const animated: CSSStyleDeclaration[] = [];
  function visit(rules: CSSRuleList) {
    for (const rule of rules) {
      if (rule instanceof CSSStyleRule) {
        if (rule.cssRules?.length) throw new Error("请将嵌套选择器展开成独立的区域规则");
        checkDeclarations(rule.style);
        const original = rule.selectorText;
        rule.selectorText = original.split(",").map(scopedSelector).join(", ");
        if (rule.selectorText === original) throw new Error("浏览器无法限制主题样式的作用区域");
        if (rule.style.animationName) animated.push(rule.style);
      } else if (rule instanceof CSSKeyframesRule) {
        if (!animationName.test(rule.name)) throw new Error("动画名称须以英文字母开头，只能包含英文、数字、下划线和短横线");
        names.add(rule.name);
        rule.name = "toonflowThemeLocal" + rule.name;
        for (const frame of rule.cssRules) checkDeclarations((frame as CSSKeyframeRule).style, true);
      } else if ("cssRules" in rule && /^@(?:media|supports|container|layer)\b/.test(rule.cssText)) {
        visit(rule.cssRules as CSSRuleList);
      } else throw new Error("主题 CSS 只支持区域规则、媒体查询、条件规则和关键帧");
    }
  }
  visit(sheet.cssRules);
  if (!sheet.cssRules.length) throw new Error("未找到有效的 CSS 规则，请修改或清空自定义 CSS");
  // 使用独立的动画名称，既不替换宿主动画，也不能借用宿主动画改变受保护的属性。
  for (const style of animated) {
    style.animationName = style.animationName.split(",").map(value => {
      const name = value.trim();
      if (name === "none") return name;
      if (!names.has(name)) throw new Error(`请在主题中定义动画 ${name}`);
      return "toonflowThemeLocal" + name;
    }).join(", ");
  }
  return Array.from(sheet.cssRules, rule => rule.cssText).join("\n");
}

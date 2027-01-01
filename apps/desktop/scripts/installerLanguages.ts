import { readFileSync, writeAtomicSync } from "@toonflow/file";
import { catalogName, isRtlLocale, supportedLocales } from "@toonflow/i18n";
import { buildCatalogs } from "@toonflow/i18n/build";
import type { Locale } from "@toonflow/i18n";
import { dirname, join, resolve } from "node:path";

type Messages = Record<string, string>;
type Catalog = { setup: Messages; runtime: Messages; wizard?: Messages };

// Windows LANGID 和 NSIS 内置语言名。缺少原生语言包的向导与安装器文案一起编译。
const windowsLanguages: Record<Locale, [number, string?]> = {
  en: [1033, "English"], "zh-CN": [2052, "SimpChinese"], "zh-TW": [1028, "TradChinese"],
  ja: [1041, "Japanese"], ru: [1049, "Russian"], vi: [1066, "Vietnamese"], th: [1054, "Thai"],
  ko: [1042, "Korean"], hi: [1081, "Hindi"], id: [1057, "Indonesian"], ms: [1086, "Malay"],
  fil: [1124], bn: [1093], ur: [1056], ta: [1097], te: [1098], mr: [1102], pa: [1094],
  ar: [1025, "Arabic"], fa: [1065, "Farsi"], tr: [1055, "Turkish"], pt: [1046, "PortugueseBR"],
};

function readCatalog(code: Locale): Catalog {
  const path = resolve(import.meta.dir, "../installer/locales", `${catalogName(code)}.json`);
  return JSON.parse(readFileSync(path, "utf8"));
}

function loadLanguages() {
  const source = readCatalog("zh-CN");
  const parameters = (text: string) => text.match(/\{\d+\}|[{}]/g)?.sort().join();
  return supportedLocales.map(({ code, name }) => {
    const [id, builtIn] = windowsLanguages[code];
    const catalog = code === "zh-CN" ? source : readCatalog(code);
    for (const group of ["setup", "runtime"] as const) {
      for (const [key, original] of Object.entries(source[group])) {
        const text = catalog[group][key];
        if (typeof text !== "string" || !text.trim() || parameters(text) !== parameters(original)) {
          throw new Error(`安装器文案缺失或参数不匹配：${code}.${group}.${key}`);
        }
      }
    }
    return { code, name, id, builtIn, ...catalog };
  });
}

// 简繁中文共用主语言编号。pa-Arab 和 pa-Arab-PK 不使用应用提供的古木基文字译文。
const variants = new Map([
  [0x0404, 1028], [0x0c04, 1028], [0x1404, 1028], [0x7c04, 1028],
  [0x0846, 1033], [0x7c46, 1033],
]);

export function runtimeLanguageSource() {
  const languages = loadLanguages();
  const keys = Object.keys(languages[0].runtime);
  const cases = languages.map(({ id, runtime, setup }) => {
    const values = [...keys.map(key => runtime[key]), setup.log].map(text => JSON.stringify(text));
    return `            case ${id}: return new string[] { ${values.join(", ")} };`;
  });
  return [
    "internal static class runtimeText",
    "{",
    '    [System.Runtime.InteropServices.DllImport("kernel32.dll", EntryPoint = "GetUserDefaultUILanguage")]',
    "    private static extern ushort userLanguage();",
    "    private static int languageId()",
    "    {",
    "        int id = userLanguage();",
    ...Array.from(variants, ([id, target]) => `        if (id == ${id}) return ${target};`),
    "        switch (id & 0x3ff)",
    "        {",
    ...languages.filter(item => item.code !== "zh-TW").map(({ id }) => `            case ${id & 0x3ff}: return ${id};`),
    "            default: return 1033;",
    "        }",
    "    }",
    "    private static string[] load(int id)",
    "    {",
    "        switch (id)",
    "        {",
    ...cases,
    "            default: return null;",
    "        }",
    "    }",
    "    private static string[] messages;",
    "    internal static bool rtl { get; private set; }",
    "    internal static void initialize(int language)",
    "    {",
    "        messages = load(language);",
    "        if (messages == null)",
    "        {",
    "            language = languageId();",
    "            messages = load(language);",
    "        }",
    `        rtl = ${languages.filter(item => isRtlLocale(item.code)).map(item => `language == ${item.id}`).join(" || ")};`,
    "    }",
    ...[...keys, "log"].map((key, index) => `    internal static string ${key} { get { return messages[${index}]; } }`),
    "}",
  ].join("\n");
}

function nsisString(value: string) {
  return `"${value.replaceAll("$", () => "$$").replaceAll('"', '$\\"').replace(/\r?\n/g, "$\\r$\\n")}"`;
}

function writeWizard(directory: string, english: string, language: ReturnType<typeof loadLanguages>[number]) {
  const { code, name, id, runtime, wizard } = language;
  if (!wizard) throw new Error(`缺少 NSIS 向导文案：${code}`);
  const w = (key: string) => {
    const text = wizard[key];
    if (!text?.trim() || /["$\r\n]/.test(text)) throw new Error(`无效的 NSIS 向导文案：${code}.${key}`);
    return text;
  };
  const prefix = (key: string) => `"${w(key)}: "`;
  const fields: Messages = {
    SetupCaption: w("setupCaption"), UninstallCaption: w("uninstallCaption"),
    DirSubCaption: w("folder"), InstallingSubCaption: w("installing"), CompletedSubCaption: w("done"),
    ConfirmSubCaption: w("uninstall"), UninstallingSubCaption: w("uninstalling"), UnCompletedSubCaption: w("done"),
    BackBtn: w("back"), NextBtn: w("next"), InstallBtn: w("install"), UninstallBtn: w("uninstall"),
    CancelBtn: runtime.cancel, CloseBtn: w("close"), BrowseBtn: w("browse"), ShowDetailsBtn: w("details"),
    ClickNext: w("clickNext"), ClickInstall: w("clickInstall"), ClickUninstall: w("clickUninstall"),
    Completed: w("done"), DirText: `${w("folderText")} $_CLICK`, DirSubText: w("folder"), DirBrowseText: w("folderHint"),
    SpaceAvailable: prefix("free"), SpaceRequired: prefix("required"),
    UninstallingText: w("uninstallingHint"), UninstallingSubText: w("folder"),
    FileError: `${w("fileError")}\\r\\n$0`, FileError_NoIgnore: `${w("fileError")}\\r\\n$0`,
    CantWrite: prefix("writeError"), CopyFailed: w("copyFailed"), CopyTo: prefix("copyTo"),
    CouldNotLoad: prefix("loadError"), CreateFolder: prefix("createFolder"), CreateShortcut: prefix("shortcut"),
    CreatedUninstaller: prefix("uninstaller"), Delete: prefix("deleteFile"), DeleteOnReboot: prefix("deleteOnReboot"),
    ErrorCreatingShortcut: prefix("shortcutError"), ErrorCreating: prefix("createError"), ErrorDecompressing: w("decompressError"),
    ExecShell: prefix("execute"), Exec: prefix("execute"), Extract: prefix("extract"), ErrorWriting: prefix("writeError"),
    InvalidOpcode: w("invalid"), OutputFolder: prefix("output"), RemoveFolder: prefix("removeFolder"),
    RenameOnReboot: prefix("rename"), Rename: prefix("rename"), Skipped: prefix("skipped"), CopyDetails: w("copyDetails"),
    LogInstall: language.setup.log,
  };
  // 沿用编译器自带的 NLF 结构，只替换当前向导使用的字段。未使用的许可和组件选择页留给 NSIS。
  const body = english.slice(english.indexOf("# ^Branding")).replace(/^# \^(\w+)\r?\n[^\r\n]*/gm, (line, key) => {
    if (!Object.hasOwn(fields, key)) return line;
    const value = fields[key];
    delete fields[key];
    return `# ^${key}\n${value}`;
  });
  if (!english.includes("NLF v6") || Object.keys(fields).length) throw new Error("NSIS 语言文件格式不匹配。");
  writeAtomicSync(join(directory, `${code}.nlf`), `\uFEFFNLF v6\n${id}\n-\n-\n1200\n${isRtlLocale(code) ? "RTL" : "-"}\n${body}`);

  const pages = {
    TEXT_DIRECTORY_TITLE: w("folderTitle"), TEXT_DIRECTORY_SUBTITLE: w("folderHint"),
    TEXT_INSTALLING_TITLE: w("installing"), TEXT_INSTALLING_SUBTITLE: w("installingHint"),
    TEXT_FINISH_TITLE: w("installed"), TEXT_FINISH_SUBTITLE: w("installedHint"),
    TEXT_ABORT_TITLE: w("aborted"), TEXT_ABORT_SUBTITLE: w("abortedHint"),
    UNTEXT_UNINSTALLING_TITLE: w("uninstalling"), UNTEXT_UNINSTALLING_SUBTITLE: w("uninstallingHint"),
    UNTEXT_FINISH_TITLE: w("uninstalled"), UNTEXT_FINISH_SUBTITLE: w("uninstalledHint"),
    UNTEXT_ABORT_TITLE: w("uninstallAborted"), UNTEXT_ABORT_SUBTITLE: w("uninstallAbortedHint"),
    TEXT_FINISH_INFO_TITLE: w("installed"), TEXT_FINISH_INFO_TEXT: `${w("installedHint")}\n\n${w("finishHint")}`,
    TEXT_FINISH_RUN: w("run"), BUTTONTEXT_FINISH: w("finish"),
    TEXT_FINISH_INFO_REBOOT: w("restartHint"), TEXT_FINISH_REBOOTNOW: w("restartNow"),
    TEXT_FINISH_REBOOTLATER: w("restartLater"), TEXT_FINISH_SHOWREADME: w("readme"),
  };
  writeAtomicSync(join(directory, `${code}.nsh`), [
    `\uFEFF!insertmacro LANGFILE "${code}" = "${name}" "${code}"`,
    ...Object.entries(pages).map(([key, text]) => `\${LangFileString} MUI_${key} ${nsisString(text)}`),
    "",
  ].join("\n"));
}

export function writeInstallerLanguages(directory: string, makensis: string) {
  const compiler = Bun.which(makensis) ?? makensis;
  const english = readFileSync(join(dirname(compiler), "Contrib/Language files/English.nlf"), "utf8");
  const languages = loadLanguages();
  const { keys, values } = buildCatalogs();
  function translate(code: Locale, key: string) {
    const text = code === "zh-CN" ? key : values[code]?.[keys.indexOf(key)];
    if (!text) throw new Error(`缺少安装器语言选择文案：${code}.${key}`);
    return text;
  }
  const pickerSource = join(directory, "languageOptions.cs");
  writeAtomicSync(pickerSource, [
    "internal sealed partial class languageOption",
    "{",
    "    private static readonly languageOption[] options = {",
    ...languages.map(({ code, id, name, runtime }) => {
      const labels = { name, label: translate(code, "语言"), confirm: translate(code, "确定"), cancel: runtime.cancel };
      const fields = Object.entries(labels).map(([key, text]) => `${key} = ${JSON.stringify(text)}`);
      return `        new languageOption { id = ${id}, rtl = ${isRtlLocale(code)}, ${fields.join(", ")} },`;
    }),
    "    };",
    "}",
    "",
  ].join("\n"));
  const lines: string[] = [];
  for (const language of languages.sort((a, b) => Number(b.code === "en") - Number(a.code === "en"))) {
    if (language.builtIn) lines.push(`!insertmacro MUI_LANGUAGE "${language.builtIn}"`);
    else {
      writeWizard(directory, english, language);
      lines.push(`!insertmacro MUI_LANGUAGEEX "${directory}" "${language.code}"`);
    }
    for (const [key, text] of Object.entries(language.setup)) {
      lines.push(`LangString ${key} ${language.id} ${nsisString(text)}`);
    }
  }
  lines.push(
    "!macro applySupportedLanguage",
    ...languages.map(({ id }) => `  StrCmp $2 ${id} 0 +2\n    StrCpy $LANGUAGE ${id}`),
    "!macroend",
    "!macro selectLanguage",
    "  System::Call 'kernel32::GetUserDefaultUILanguage() i.r0'",
    "  IntOp $0 $0 & 0xffff",
    "  IntOp $1 $0 & 0x3ff",
    "  StrCpy $LANGUAGE 1033",
    ...languages.filter(item => item.code !== "zh-TW").map(({ id }) => `  StrCmp $1 ${id & 0x3ff} 0 +2\n    StrCpy $LANGUAGE ${id}`),
    ...Array.from(variants, ([id, target]) => `  StrCmp $0 ${id} 0 +2\n    StrCpy $LANGUAGE ${target}`),
    "  !insertmacro applySupportedLanguage",
    // .onInit 返回后 NSIS 才切换语言表，备用对话框按预选语言直接填入标签。
    ...languages.map(({ code, id }) =>
      `  StrCmp $LANGUAGE ${id} 0 +2\n    StrCpy $languageLabel ${nsisString(translate(code, "语言"))}`),
    "!macroend",
    "",
  );
  const path = join(directory, "installerLanguages.nsh");
  writeAtomicSync(path, "\uFEFF" + lines.join("\n"));
  return { installerLanguages: path, pickerSource };
}

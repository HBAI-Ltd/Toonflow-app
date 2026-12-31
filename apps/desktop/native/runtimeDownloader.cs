using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

internal static class runtimeDownloader
{
    // 启动器补装运行时时没有命令行语言，只读取当前安装副本的选择。
    private static int installedLanguage()
    {
        try
        {
            using (var user = RegistryKey.OpenBaseKey(RegistryHive.CurrentUser, RegistryView.Registry32))
            using (var key = user.OpenSubKey(runtimeConfig.uninstallKey))
            {
                if (key == null) return 0;
                string root = Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "../../.."));
                if (!String.Equals(key.GetValue("toonflowInstallDirectory") as string, root, StringComparison.OrdinalIgnoreCase)) return 0;
                return key.GetValue("toonflowInstallerLanguage") as int? ?? 0;
            }
        }
        catch (IOException) { return 0; }
        catch (UnauthorizedAccessException) { return 0; }
        catch (System.Security.SecurityException) { return 0; }
    }

    [STAThread]
    private static int Main(string[] args)
    {
        const string languageOption = "--language=";
        bool quiet = args.Length > 1 && args[args.Length - 1] == "--quiet";
        int count = args.Length - (quiet ? 1 : 0);
        ushort language = 0;
        if (count == 2 && args[1].StartsWith(languageOption, StringComparison.Ordinal)
            && UInt16.TryParse(args[1].Substring(languageOption.Length), out language))
            count--;
        runtimeText.initialize(language == 0 ? installedLanguage() : language);
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        try
        {
            if (count != 1 || !Regex.IsMatch(args[0], "^[a-zA-Z]:[\\\\/]")
                || args[0].IndexOfAny(new[] { '\r', '\n', '"', '\0' }) >= 0)
                throw new ArgumentException(runtimeText.invalidPath);
            string directory = Path.GetFullPath(args[0]).TrimEnd('\\', '/');
            if (directory.Length <= 3 || !Directory.Exists(directory))
                throw new ArgumentException(runtimeText.invalidPath);
            using (var window = new downloadWindow(directory, quiet))
            {
                if (quiet) return window.runQuiet();
                Application.Run(window);
                return window.exitCode;
            }
        }
        catch (Exception error)
        {
            if (quiet) Console.Error.WriteLine(error.Message);
            else MessageBox.Show(error.Message, runtimeText.title, MessageBoxButtons.OK, MessageBoxIcon.Error,
                MessageBoxDefaultButton.Button1, runtimeText.rtl ? MessageBoxOptions.RightAlign | MessageBoxOptions.RtlReading : 0);
            return 1;
        }
    }
}

internal sealed class downloadWindow : Form
{
    private const string archiveDigest = runtimeConfig.archiveDigest;
    private const string binaryDigest = runtimeConfig.binaryDigest;
    private const long archiveSize = runtimeConfig.archiveSize;
    private const long binarySize = runtimeConfig.binarySize;
    private readonly string targetDirectory;
    private readonly string cacheDirectory;
    private readonly bool quietMode;
    private readonly Label statusLabel;
    private readonly Label detailLabel;
    private readonly ProgressBar progressBar;
    private readonly ComboBox sourceSelector;
    private readonly TextBox sourceAddressBox;
    private readonly ComboBox proxySelector;
    private readonly Button startButton;
    private readonly Button localButton;
    private readonly Panel advancedPanel;
    private readonly Panel offlinePanel;
    private readonly Label chooseStep;
    private readonly LinkLabel localStatus;
    private readonly LinkLabel copyLink;
    private readonly LinkLabel advancedToggle;
    private readonly LinkLabel offlineToggle;
    private readonly TextBox technicalDetails;
    private readonly System.Windows.Forms.Timer copyTimer = new System.Windows.Forms.Timer { Interval = 2000 };
    private bool advancedExpanded;
    private bool dragActive;
    private bool scanning;
    // null 表示没有待办；空字符串表示暂停后弹出文件选择框；其他值为暂停后要导入的文件。
    private string pendingLocal;
    private string candidateFile;
    private string latestTechnical = "";
    private static readonly Color errorColor = Color.FromArgb(196, 43, 28);
    // ACT: 未跟随用户改过位置的“下载”文件夹（需 SHGetKnownFolderPath）；找不到时仍可拖入或手动选择。
    private static readonly string downloadsDirectory = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads");
    private const string runtimeDescription = "Bun " + runtimeConfig.version + " · Windows " + runtimeConfig.architecture + " · SHA-256";
    private readonly string logDescription;
    private static readonly string archiveName = runtimeConfig.archiveMember.Split('/')[0];
    private static readonly string expectedFile = archiveName + ".zip (Bun " + runtimeConfig.version + ")";
    private static string displayFile { get { return displayPath(expectedFile); } }
    private readonly Button cancelButton;
    private volatile bool cancelled;
    private volatile HttpWebRequest activeRequest;
    private readonly object probeLock = new object();
    private readonly HashSet<HttpWebRequest> probeRequests = new HashSet<HttpWebRequest>();
    private volatile bool probesStopped;
    private int peakProbeRequests;
    private bool busy;
    private bool closing;
    private int attemptNumber;
    private readonly object logLock = new object();
    public int exitCode = 2;

    public downloadWindow(string directory, bool quiet)
    {
        quietMode = quiet;
        targetDirectory = directory;
        cacheDirectory = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "local.toonflow.desktop", "runtime", "bun", runtimeConfig.version, "windows" + runtimeConfig.architecture);
        SuspendLayout();
        DoubleBuffered = true;
        ResizeRedraw = true;
        Text = runtimeText.title;
        logDescription = runtimeText.log + ": " + Path.Combine(cacheDirectory, "download.log");
        Font = SystemFonts.MessageBoxFont;
        if (runtimeText.rtl)
        {
            RightToLeft = RightToLeft.Yes;
            RightToLeftLayout = true;
        }
        AutoScaleDimensions = new SizeF(96, 96);
        AutoScaleMode = AutoScaleMode.Dpi;
        ClientSize = new Size(640, 294);
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        MinimizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        statusLabel = new Label { Left = 24, Top = 20, Width = 592, Height = 48, Text = runtimeText.prepare };
        progressBar = new ProgressBar { Left = 24, Top = 74, Width = 592, Height = 22, Minimum = 0, Maximum = 1000, Style = ProgressBarStyle.Continuous, MarqueeAnimationSpeed = 30 };
        detailLabel = new Label { Left = 24, Top = 108, Width = 592, Height = 70, Text = String.Format(runtimeText.size, Math.Ceiling(archiveSize / 1000000.0)) };
        advancedToggle = new LinkLabel { Left = 24, Top = 186, Width = 284, Height = 38, Text = runtimeText.sources + " ▼",
            LinkBehavior = LinkBehavior.HoverUnderline, LinkColor = SystemColors.HotTrack, TabIndex = 2,
            AccessibleName = runtimeText.sources, AccessibleDescription = runtimeText.collapsed };
        offlineToggle = new LinkLabel { Left = 330, Top = 186, Width = 286, Height = 38, Text = runtimeText.offline + " ▼",
            LinkBehavior = LinkBehavior.HoverUnderline, LinkColor = SystemColors.HotTrack, TabIndex = 3,
            AccessibleName = runtimeText.offline, AccessibleDescription = runtimeText.collapsed };
        advancedPanel = new Panel { Left = 24, Top = 228, Width = 592, Height = 272, AutoScroll = true, Visible = false, TabIndex = 4 };
        // 离线步骤预留多行说明。地址和技术信息中的路径始终从左到右显示。
        var downloadStep = new Label { Left = 0, Top = 0, Width = 408, Height = 60, TextAlign = ContentAlignment.MiddleLeft,
            Text = String.Format(runtimeText.downloadStep, displayFile) };
        copyLink = new LinkLabel { Left = 420, Top = 0, Width = 172, Height = 60, Text = runtimeText.copy, TextAlign = ContentAlignment.MiddleRight,
            LinkBehavior = LinkBehavior.HoverUnderline, LinkColor = SystemColors.HotTrack, TabIndex = 0, AccessibleName = runtimeText.copy };
        var offlineAddresses = new TextBox { Left = 0, Top = 64, Width = 592, Height = 18 * runtimeConfig.sourceAddresses.Length + 28, Multiline = true, ReadOnly = true,
            RightToLeft = RightToLeft.No, ScrollBars = ScrollBars.Both, WordWrap = false, Text = String.Join("\r\n", runtimeConfig.sourceAddresses), AccessibleName = runtimeText.urls, TabIndex = 1 };
        int chooseTop = offlineAddresses.Bottom + 8;
        chooseStep = new Label { Left = 0, Top = chooseTop, Width = 408, Height = 64, TextAlign = ContentAlignment.MiddleLeft, Text = runtimeText.chooseStep };
        localButton = new Button { Left = 420, Top = chooseTop + 10, Width = 172, Height = 44, Text = runtimeText.choose, TabIndex = 2,
            AccessibleDescription = String.Format(runtimeText.selectFile, displayFile) };
        localStatus = new LinkLabel { Left = 0, Top = chooseTop + 70, Width = 592, Height = 56, LinkArea = new LinkArea(0, 0), UseMnemonic = false,
            LinkBehavior = LinkBehavior.HoverUnderline, LinkColor = SystemColors.HotTrack, TabIndex = 3 };
        offlinePanel = new Panel { Left = 24, Top = 228, Width = 592, Height = localStatus.Bottom + 4, AutoScroll = true, Visible = false, TabIndex = 5 };
        offlinePanel.Controls.AddRange(new Control[] { downloadStep, copyLink, offlineAddresses, chooseStep, localButton, localStatus });
        var sourceLabel = new Label { Left = 0, Top = 0, Width = 186, Height = 36, Text = runtimeText.source };
        sourceSelector = new ComboBox { Left = 196, Top = 0, Width = 396, DropDownStyle = ComboBoxStyle.DropDownList, AccessibleName = runtimeText.source, TabIndex = 0 };
        sourceSelector.Items.AddRange(runtimeConfig.sourceNames);
        sourceSelector.Items.Add(runtimeText.custom);
        sourceSelector.SelectedIndex = 0;
        var proxyLabel = new Label { Left = 0, Top = 40, Width = 186, Height = 36, Text = runtimeText.network };
        proxySelector = new ComboBox { Left = 196, Top = 40, Width = 396, DropDownStyle = ComboBoxStyle.DropDownList, AccessibleName = runtimeText.network, TabIndex = 1 };
        proxySelector.Items.AddRange(new object[] { runtimeText.proxy, runtimeText.direct });
        proxySelector.SelectedIndex = 0;
        var addressLabel = new Label { Left = 0, Top = 80, Width = 186, Height = 36, Text = runtimeText.url };
        sourceAddressBox = new TextBox { Left = 196, Top = 80, Width = 396, RightToLeft = RightToLeft.No, Text = runtimeConfig.sourceAddresses[0], ReadOnly = true, AccessibleName = runtimeText.url, TabIndex = 2 };
        technicalDetails = new TextBox { Left = 0, Top = 120, Width = 592, Height = 140, Multiline = true, ReadOnly = true, RightToLeft = RightToLeft.No,
            ScrollBars = ScrollBars.Vertical, Text = runtimeDescription + "\r\n" + logDescription,
            AccessibleName = runtimeText.details, TabIndex = 3 };
        latestTechnical = technicalDetails.Text;
        technicalDetails.LostFocus += delegate { showTechnical(latestTechnical); };
        advancedPanel.Controls.AddRange(new Control[] { sourceLabel, sourceSelector, proxyLabel, proxySelector, addressLabel, sourceAddressBox, technicalDetails });
        startButton = new Button { Left = 262, Top = 238, Width = 172, Height = 36, Text = runtimeText.pause, Enabled = false, Anchor = AnchorStyles.Bottom | AnchorStyles.Right, TabIndex = 0 };
        cancelButton = new Button { Left = 444, Top = 238, Width = 172, Height = 36, Text = runtimeText.cancel, Anchor = AnchorStyles.Bottom | AnchorStyles.Right, TabIndex = 1 };
        Controls.AddRange(new Control[] { statusLabel, progressBar, detailLabel, advancedToggle, offlineToggle, advancedPanel, offlinePanel, startButton, cancelButton });
        advancedToggle.LinkClicked += delegate { togglePanel(advancedPanel); };
        offlineToggle.LinkClicked += delegate { togglePanel(offlinePanel); };
        copyLink.LinkClicked += delegate { copyAddresses(); };
        copyTimer.Tick += delegate { copyTimer.Stop(); copyLink.Text = runtimeText.copy; };
        localStatus.LinkClicked += delegate { if (candidateFile != null) chooseLocalFile(candidateFile); };
        startButton.Click += delegate { if (busy) requestStop(false); else startDownload(); };
        localButton.Click += delegate { chooseLocalFile(); };
        cancelButton.Click += delegate { requestStop(true); };
        // 整个窗口都可以拖入文件。
        enableDrop(this);
        FormClosed += delegate { copyTimer.Dispose(); };
        sourceSelector.SelectedIndexChanged += delegate
        {
            int selected = sourceSelector.SelectedIndex;
            sourceAddressBox.ReadOnly = selected >= 0 && selected < runtimeConfig.sourceAddresses.Length;
            sourceAddressBox.Text = sourceAddressBox.ReadOnly ? runtimeConfig.sourceAddresses[selected] : "";
            settingsChanged();
        };
        proxySelector.SelectedIndexChanged += delegate { settingsChanged(); };
        sourceAddressBox.TextChanged += delegate { settingsChanged(); };
        FormClosing += delegate(object sender, FormClosingEventArgs args)
        {
            if (busy) { args.Cancel = true; requestStop(true); }
        };
        AcceptButton = startButton;
        Shown += delegate { startDownload(); };
        ResumeLayout(false);
        PerformLayout();
    }

    public int runQuiet()
    {
        try
        {
            prepareRuntime(runtimeConfig.sourceAddresses[0], false, runtimeConfig.sourceNames[0]);
            return 0;
        }
        catch (Exception error)
        {
            Console.Error.WriteLine(error.Message);
            return 1;
        }
    }

    // 下载源配置与离线安装共用折叠区，同一时间只展开一个。
    private void togglePanel(Panel panel)
    {
        SuspendLayout();
        bool expand = !panel.Visible;
        var area = Screen.FromControl(this).WorkingArea;
        int baseHeight = ClientSize.Height - (advancedPanel.Visible ? advancedPanel.Height : offlinePanel.Visible ? offlinePanel.Height : 0);
        advancedPanel.Visible = false;
        offlinePanel.Visible = false;
        if (expand)
        {
            // 小屏幕上只滚动展开区域，暂停和取消始终留在窗口内。
            panel.AutoScrollPosition = Point.Empty;
            int contentHeight = panel == advancedPanel ? technicalDetails.Bottom + 12 : localStatus.Bottom + 4;
            int available = area.Height - (Height - ClientSize.Height) - baseHeight;
            panel.Height = Math.Min(contentHeight, Math.Max(48, available));
            panel.Visible = true;
        }
        ClientSize = new Size(ClientSize.Width, baseHeight + (expand ? panel.Height : 0));
        if (offlinePanel.Visible) findCandidate();
        if (!expand) (panel == advancedPanel ? advancedToggle : offlineToggle).Focus();
        advancedExpanded = advancedPanel.Visible;
        if (advancedExpanded) showTechnical(latestTechnical);
        advancedToggle.Text = runtimeText.sources + (advancedExpanded ? " ▲" : " ▼");
        advancedToggle.AccessibleDescription = advancedExpanded ? runtimeText.expanded : runtimeText.collapsed;
        offlineToggle.Text = runtimeText.offline + (offlinePanel.Visible ? " ▲" : " ▼");
        offlineToggle.AccessibleDescription = offlinePanel.Visible ? runtimeText.expanded : runtimeText.collapsed;
        ResumeLayout(true);
        if (Bottom > area.Bottom) Top = Math.Max(area.Top, area.Bottom - Height);
    }
    private void showTechnical(string text)
    {
        latestTechnical = text;
        if (advancedExpanded && !technicalDetails.Focused && technicalDetails.Text != text) technicalDetails.Text = text;
    }

    private void setProgressMode(bool checking)
    {
        var style = checking ? ProgressBarStyle.Marquee : ProgressBarStyle.Continuous;
        if (progressBar.Style != style) progressBar.Style = style;
    }

    private void showStatus(string status, string detail)
    {
        if (statusLabel.Text != status) statusLabel.Text = status;
        if (detailLabel.Text != detail) detailLabel.Text = detail;
    }
    private void settingsChanged()
    {
        if (closing) return;
        if (busy) requestStop(false);
        else
        {
            showStatus(runtimeText.settingsChanged, runtimeText.resumeHint);
            startButton.Text = runtimeText.resume;
        }
    }

    private void copyAddresses()
    {
        try
        {
            Clipboard.SetText(expectedFile + "\r\n" + String.Join("\r\n", runtimeConfig.sourceAddresses));
            copyLink.Text = runtimeText.copied;
        }
        catch (System.Runtime.InteropServices.ExternalException)
        {
            copyLink.Text = runtimeText.copyFailed;
        }
        copyTimer.Stop();
        copyTimer.Start();
    }

    private static string displayPath(string path)
    {
        return runtimeText.rtl ? "\u200e" + path + "\u200e" : path;
    }

    private void showLocalStatus(string text, Color color, string linkText = null)
    {
        localStatus.Text = linkText == null ? text : text + "  " + linkText;
        localStatus.LinkArea = linkText == null ? new LinkArea(0, 0) : new LinkArea(localStatus.Text.Length - linkText.Length, linkText.Length);
        localStatus.ForeColor = color;
    }

    private void enableDrop(Control control)
    {
        control.AllowDrop = true;
        control.DragEnter += dragEnter;
        control.DragLeave += delegate { setDragActive(false); };
        control.DragDrop += delegate(object sender, DragEventArgs args)
        {
            setDragActive(false);
            string file = droppedFile(args.Data);
            if (file != null) chooseLocalFile(file);
        };
        foreach (Control child in control.Controls) enableDrop(child);
    }

    private static string droppedFile(IDataObject data)
    {
        var files = data.GetData(DataFormats.FileDrop) as string[];
        return files != null && files.Length == 1 && File.Exists(files[0]) ? files[0] : null;
    }

    private void dragEnter(object sender, DragEventArgs args)
    {
        args.Effect = !closing && droppedFile(args.Data) != null ? DragDropEffects.Copy : DragDropEffects.None;
        setDragActive(args.Effect == DragDropEffects.Copy);
    }

    private void setDragActive(bool active)
    {
        if (dragActive == active) return;
        dragActive = active;
        if (active && !offlinePanel.Visible) togglePanel(offlinePanel);
        chooseStep.Text = active ? runtimeText.drop : runtimeText.chooseStep;
        chooseStep.ForeColor = active ? SystemColors.HotTrack : SystemColors.ControlText;
    }

    // ACT: 只看“下载”文件夹和可移动磁盘根目录的第一层，按文件名和大小粗筛；最终仍走完整 SHA-256 校验。需要覆盖更多位置时再加入安装包所在目录。
    private void findCandidate()
    {
        if (scanning || candidateFile != null) return;
        scanning = true;
        string prefix = archiveName.ToLowerInvariant();
        Task.Factory.StartNew(delegate
        {
            var folders = new List<string> { downloadsDirectory };
            try
            {
                foreach (var drive in DriveInfo.GetDrives())
                    if (drive.DriveType == DriveType.Removable && drive.IsReady) folders.Add(drive.RootDirectory.FullName);
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
            string found = null;
            foreach (string folder in folders)
            {
                try
                {
                    foreach (string file in Directory.EnumerateFiles(folder))
                    {
                        string name = Path.GetFileName(file).ToLowerInvariant();
                        long size = new FileInfo(file).Length;
                        if ((name.StartsWith(prefix) && name.EndsWith(".zip") && !name.Contains("baseline") && size == archiveSize)
                            || (name == "bun.exe" && size == binarySize)) { found = file; break; }
                    }
                }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
                if (found != null) break;
            }
            try
            {
                BeginInvoke((Action)delegate
                {
                    scanning = false;
                    if (found == null || closing) return;
                    candidateFile = found;
                    if (!busy && localStatus.Text.Length == 0) showLocalStatus(String.Format(runtimeText.found, displayPath(found)), SystemColors.ControlText, runtimeText.useFile);
                });
            }
            catch (InvalidOperationException) { }
        });
    }

    private void chooseLocalFile(string path = null)
    {
        if (closing) return;
        if (!offlinePanel.Visible) togglePanel(offlinePanel);
        if (busy)
        {
            // 先暂停当前下载，等后台任务结束后再导入或弹出文件选择器。
            pendingLocal = path ?? "";
            requestStop(false);
            return;
        }
        if (path == null)
        {
            using (var dialog = new OpenFileDialog
            {
                Title = String.Format(runtimeText.selectFile, displayFile),
                Filter = "Bun (" + archiveName + ".zip; bun.exe)|*.zip;*.exe|" + runtimeText.allFiles + " (*.*)|*.*",
                InitialDirectory = candidateFile != null ? Path.GetDirectoryName(candidateFile) : Directory.Exists(downloadsDirectory) ? downloadsDirectory : "",
                FileName = candidateFile != null ? Path.GetFileName(candidateFile) : archiveName + ".zip",
                CheckFileExists = true,
                Multiselect = false,
                RestoreDirectory = true
            })
            {
                if (dialog.ShowDialog(this) != DialogResult.OK) return;
                path = dialog.FileName;
            }
        }
        startDownload(path);
    }

    private void startDownload(string localFile = null)
    {
        if (busy || closing) return;
        string address = sourceAddressBox.Text.Trim();
        Uri uri;
        if (localFile == null && (!Uri.TryCreate(address, UriKind.Absolute, out uri) || uri.Scheme != Uri.UriSchemeHttps
            || uri.UserInfo.Length != 0 || uri.Fragment.Length != 0))
        {
            showStatus(runtimeText.invalidUrl, runtimeText.urlHint);
            showTechnical(runtimeDescription + "\r\n" + runtimeText.urlHint);
            return;
        }
        bool direct = proxySelector.SelectedIndex == 1;
        string sourceName = sourceSelector.SelectedItem.ToString();
        busy = true;
        cancelled = false;
        attemptNumber++;
        // 本地文件校验很快且复制不可中断，此时不提供暂停。
        startButton.Enabled = localFile == null;
        startButton.Text = runtimeText.pause;
        localButton.Enabled = localFile == null;
        cancelButton.Enabled = true;
        statusLabel.Text = localFile == null ? runtimeText.checkCache : runtimeText.verify;
        detailLabel.Text = runtimeText.wait;
        if (localFile != null) showLocalStatus(runtimeText.verify + " " + displayPath(Path.GetFileName(localFile)), SystemColors.GrayText);
        showTechnical(runtimeDescription + "\r\n" + (localFile == null ? runtimeText.source + ": " + sourceName + " · " + (direct ? runtimeText.direct : runtimeText.proxy) : localFile)
            + "\r\n" + logDescription);
        setProgressMode(true);
        Task.Factory.StartNew(delegate
        {
            Exception failure = null;
            try { prepareRuntime(address, direct, sourceName, localFile); }
            catch (Exception error) { failure = error; }
            BeginInvoke((Action)delegate
            {
                busy = false;
                activeRequest = null;
                localButton.Enabled = true;
                setProgressMode(false);
                if (closing)
                {
                    exitCode = 2;
                    Close();
                }
                else if (cancelled)
                {
                    statusLabel.Text = runtimeText.paused;
                    detailLabel.Text = runtimeText.saved;
                    startButton.Text = runtimeText.resume;
                    startButton.Enabled = true;
                    if (localFile != null) showLocalStatus("", SystemColors.ControlText);
                    if (pendingLocal != null)
                    {
                        string next = pendingLocal;
                        pendingLocal = null;
                        chooseLocalFile(next.Length == 0 ? null : next);
                    }
                }
                else if (failure == null)
                {
                    exitCode = 0;
                    Close();
                }
                else if (localFile != null)
                {
                    exitCode = 1;
                    statusLabel.Text = runtimeText.unusable;
                    detailLabel.Text = runtimeText.chooseAgain;
                    showLocalStatus(failure is UnauthorizedAccessException
                        ? runtimeText.accessDenied
                        : failure is InvalidDataException || failure is FileNotFoundException ? failure.Message
                            : runtimeText.importFailed, errorColor);
                    showTechnical(runtimeDescription + "\r\n" + localFile + "\r\n" + failure.Message);
                    startButton.Text = runtimeText.resume;
                    startButton.Enabled = true;
                }
                else
                {
                    exitCode = 1;
                    string message = Regex.Replace(failure.Message, @"https?://[^\s""<>]+", "[URL]");
                    bool network = failure is WebException || failure is TimeoutException || failure is EndOfStreamException;
                    statusLabel.Text = failure is WebException ? runtimeText.connectFailed : runtimeText.failed;
                    detailLabel.Text = failure is UnauthorizedAccessException
                        ? runtimeText.accessDenied
                        : network
                            ? runtimeText.offlineHint
                            : runtimeText.retryHint;
                    showTechnical(runtimeDescription + "\r\n" + message + "\r\n" + logDescription);
                    startButton.Text = runtimeText.retry;
                    startButton.Enabled = true;
                    if (network) findCandidate();
                }
            });
        });
    }

    private void requestStop(bool close)
    {
        if (close) closing = true;
        if (!busy)
        {
            if (close) { exitCode = 2; Close(); }
            return;
        }
        cancelled = true;
        setProgressMode(false);
        startButton.Enabled = false;
        if (closing)
        {
            pendingLocal = null;
            localButton.Enabled = false;
            advancedToggle.Enabled = false;
            offlineToggle.Enabled = false;
            sourceSelector.Enabled = false;
            sourceAddressBox.Enabled = false;
            proxySelector.Enabled = false;
            cancelButton.Enabled = false;
        }
        statusLabel.Text = closing ? runtimeText.cancelling : runtimeText.pausing;
        detailLabel.Text = runtimeText.keep;
        HttpWebRequest request = activeRequest;
        if (request != null) request.Abort();
        stopProbes();
    }
    private void throwIfCancelled()
    {
        if (cancelled) throw new OperationCanceledException();
    }

    private void updateProgress(string status, string detail, long received, string technicalSource = null)
    {
        if (quietMode) return;
        int attempt = attemptNumber;
        BeginInvoke((Action)delegate
        {
            if (attempt != attemptNumber || closing || cancelled || !busy) return;
            setProgressMode(false);
            showStatus(status, detail);
            if (technicalSource != null) showTechnical(runtimeDescription + "\r\n" + technicalSource + "\r\n" + logDescription);
            int value = (int)Math.Max(0, Math.Min(1000, received * 1000 / archiveSize));
            if (progressBar.Value != value) progressBar.Value = value;
        });
    }

    private void log(string message)
    {
        lock (logLock)
            File.AppendAllText(Path.Combine(cacheDirectory, "download.log"),
                DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " " + message + Environment.NewLine, new UTF8Encoding(false));
    }

    private static void ensurePlainPath(string path)
    {
        for (string current = Path.GetFullPath(path); !String.IsNullOrEmpty(current); current = Path.GetDirectoryName(current))
        {
            try
            {
                if ((File.GetAttributes(current) & FileAttributes.ReparsePoint) != 0)
                    throw new IOException(runtimeText.noLinks + " " + current);
            }
            catch (FileNotFoundException) { }
            catch (DirectoryNotFoundException) { }
        }
    }

    private bool fileMatches(string path, long size, string digest)
    {
        ensurePlainPath(path);
        if (!File.Exists(path) || new FileInfo(path).Length != size) return false;
        using (var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read))
        using (var sha = SHA256.Create())
            return String.Equals(BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", ""), digest, StringComparison.OrdinalIgnoreCase);
    }

    private static void publishFile(string source, string destination)
    {
        ensurePlainPath(source);
        ensurePlainPath(destination);
        if (File.Exists(destination)) File.Replace(source, destination, null);
        else File.Move(source, destination);
    }

    private void prepareRuntime(string address, bool direct, string sourceName, string localFile = null)
    {
        ensurePlainPath(cacheDirectory);
        ensurePlainPath(targetDirectory);
        if (!Directory.Exists(targetDirectory)) throw new DirectoryNotFoundException(runtimeText.invalidPath);
        string target = Path.Combine(targetDirectory, "bun.exe");
        if (fileMatches(target, binarySize, binaryDigest)) return;
        Directory.CreateDirectory(cacheDirectory);
        var timer = Stopwatch.StartNew();
        using (var mutex = new Mutex(false, "Local\\toonflowBun" + runtimeConfig.version + "Windows" + runtimeConfig.architecture))
        {
            bool locked = false;
            try
            {
                while (!locked)
                {
                    throwIfCancelled();
                    if (timer.Elapsed.TotalMinutes >= 30) throw new TimeoutException(runtimeText.cacheTimeout);
                    try { locked = mutex.WaitOne(500); }
                    catch (AbandonedMutexException) { locked = true; }
                }
                if (localFile != null) importLocal(localFile);
                else log("start; preferredSource=" + sourceName + "; preferredMode=" + (direct ? "direct" : "systemProxy"));
                string cachedBinary = Path.Combine(cacheDirectory, "bun.exe");
                if (!fileMatches(cachedBinary, binarySize, binaryDigest))
                {
                    string archivePath = Path.Combine(cacheDirectory, "bun.zip");
                    bool needsDownload = !fileMatches(archivePath, archiveSize, archiveDigest);
                    if (needsDownload) downloadArchive(archivePath, address, direct, sourceName);
                    throwIfCancelled();
                    updateProgress(runtimeText.prepare, needsDownload ? runtimeText.downloaded : runtimeText.wait, archiveSize);
                    extractRuntime(archivePath, cachedBinary);
                }
                else log("verified runtime cache hit");
                throwIfCancelled();
                if (!fileMatches(target, binarySize, binaryDigest))
                {
                    string temporary = Path.Combine(targetDirectory, "bun" + Guid.NewGuid().ToString("N") + ".tmp");
                    try
                    {
                        File.Copy(cachedBinary, temporary, false);
                        if (!fileMatches(temporary, binarySize, binaryDigest)) throw new InvalidDataException(runtimeText.badHash);
                        throwIfCancelled();
                        publishFile(temporary, target);
                    }
                    finally { if (File.Exists(temporary)) File.Delete(temporary); }
                }
                log("runtime ready; target=" + target);
            }
            catch (Exception error)
            {
                if (locked) log("failed; type=" + error.GetType().Name + "; " + Regex.Replace(error.Message, @"https?://[^\s""<>]+", "[URL]"));
                throw;
            }
            finally { if (locked) mutex.ReleaseMutex(); }
        }
    }

    // ACT: 本地文件与下载走同一锁定校验，只接受与清单一致的 ZIP 或 bun.exe；通过后放入缓存，后续解压与安装沿用下载流程。
    private void importLocal(string source)
    {
        var info = new FileInfo(source);
        if (!info.Exists) throw new FileNotFoundException(runtimeText.missing);
        log("local import start; name=" + info.Name + "; size=" + info.Length);
        bool binary = info.Length == binarySize;
        if (!binary && info.Length != archiveSize) throw new InvalidDataException(localMismatch(info.Name, false));
        string temporary = Path.Combine(cacheDirectory, "bun" + Guid.NewGuid().ToString("N") + ".tmp");
        try
        {
            // 先复制再校验副本，避免校验后源文件被替换。
            File.Copy(source, temporary, false);
            throwIfCancelled();
            if (!fileMatches(temporary, info.Length, binary ? binaryDigest : archiveDigest))
                throw new InvalidDataException(localMismatch(info.Name, true));
            publishFile(temporary, Path.Combine(cacheDirectory, binary ? "bun.exe" : "bun.zip"));
            log("local import verified; kind=" + (binary ? "binary" : "archive"));
        }
        catch (Exception error)
        {
            log("local import failed; type=" + error.GetType().Name);
            throw;
        }
        finally { if (File.Exists(temporary)) File.Delete(temporary); }
    }

    private static string localMismatch(string fileName, bool sizeMatched)
    {
        string name = Path.GetFileNameWithoutExtension(fileName).ToLowerInvariant();
        if (name.StartsWith("bun-") && name.Contains("baseline"))
            return String.Format(runtimeText.baseline, displayFile);
        if (name.StartsWith("bun-") && !name.StartsWith(archiveName.ToLowerInvariant()))
            return String.Format(runtimeText.wrongPlatform, displayFile);
        return String.Format(sizeMatched ? runtimeText.corrupt : runtimeText.wrongVersion, displayFile);
    }

    private sealed class downloadRoute
    {
        public string address;
        public string name;
        public bool direct;
        public int order;
        public int probes;
        public int successes;
        public double slowestRate;
        public long slowestMilliseconds;
    }

    private string archivePartPath(string address)
    {
        if (Array.Exists(runtimeConfig.sourceAddresses, value => String.Equals(value, address, StringComparison.Ordinal)))
            return Path.Combine(cacheDirectory, "bun.zip.part");
        using (var sha = SHA256.Create())
            return Path.Combine(cacheDirectory, "bunCustom" + BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(address))).Replace("-", "").Substring(0, 16).ToLowerInvariant() + ".zip.part");
    }

    private static string routeLabel(downloadRoute route)
    {
        return route.name + " / " + (route.direct ? runtimeText.direct : runtimeText.proxy);
    }

    private void reportSelection(string technical)
    {
        if (quietMode) return;
        int attempt = attemptNumber;
        BeginInvoke((Action)delegate
        {
            if (attempt != attemptNumber || closing || cancelled || !busy) return;
            setProgressMode(true);
            showStatus(runtimeText.selectRoute, runtimeText.probe);
            showTechnical(runtimeDescription + "\r\n" + technical + "\r\n" + logDescription);
        });
    }

    private void selectRoutes(List<downloadRoute> routes)
    {
        var budget = Stopwatch.StartNew();
        var results = new List<string>();
        int nextRoute = -1;
        int selectionDeadline = 6000;
        Exception failure = null;
        lock (probeLock)
        {
            probesStopped = cancelled;
            peakProbeRequests = 0;
        }
        reportSelection(runtimeText.probe);
        var workers = new Task[Math.Min(4, routes.Count)];
        log("probe stage start; routes=" + routes.Count + "; concurrency=" + workers.Length + "; budgetMs=6000; sampleTimeoutMs=2000");
        // ACT: 最多4路、总预算6秒；可靠候选就绪后再比较500ms，未测或失败的线路仍保留作下载后备。
        for (int worker = 0; worker < workers.Length; worker++)
        {
            workers[worker] = Task.Factory.StartNew(delegate
            {
                try
                {
                    while (!cancelled && !probesStopped)
                    {
                        int index = Interlocked.Increment(ref nextRoute);
                        if (index >= routes.Count) break;
                        var route = routes[index];
                        for (int round = 0; round < 2; round++)
                        {
                            int remaining = (int)(6000 - budget.ElapsedMilliseconds);
                            if (cancelled || probesStopped || remaining <= 0) break;
                            route.probes++;
                            try
                            {
                                long elapsed = probeRoute(route, Math.Min(2000, remaining));
                                double rate = 32768 / Math.Max(0.001, elapsed / 1000.0);
                                route.slowestRate = route.successes == 0 ? rate : Math.Min(route.slowestRate, rate);
                                route.slowestMilliseconds = Math.Max(route.slowestMilliseconds, elapsed);
                                route.successes++;
                                if (route.successes == 2)
                                    Interlocked.CompareExchange(ref selectionDeadline, Math.Min(6000, (int)budget.ElapsedMilliseconds + 500), 6000);
                                log("probe success; route=" + routeLabel(route) + "; sample=" + (round + 1) + "; bytes=32768; ms=" + elapsed);
                            }
                            catch (Exception error)
                            {
                                if (cancelled || probesStopped) { route.probes--; break; }
                                if (!(error is WebException || error is TimeoutException || error is EndOfStreamException || error is InvalidDataException)) throw;
                                log("probe failed; route=" + routeLabel(route) + "; sample=" + (round + 1) + "; type=" + error.GetType().Name);
                                break;
                            }
                        }
                    }
                }
                catch (Exception error)
                {
                    lock (probeLock) { if (failure == null) failure = error; }
                    stopProbes();
                }
            }, CancellationToken.None, TaskCreationOptions.LongRunning, TaskScheduler.Default);
        }
        try
        {
            while (!Task.WaitAll(workers, 50))
            {
                if (cancelled || probesStopped || budget.ElapsedMilliseconds >= Interlocked.CompareExchange(ref selectionDeadline, 0, 0)) break;
            }
        }
        finally
        {
            stopProbes();
            // Abort唤醒异步请求等待；收束全部worker后，才允许排序、重新开始或进入正式下载。
            Task.WaitAll(workers);
        }
        log("probe stage complete; elapsedMs=" + budget.ElapsedMilliseconds + "; peakConcurrentRequests=" + peakProbeRequests);
        throwIfCancelled();
        if (failure != null) throw failure;
        foreach (var result in routes)
            if (result.probes > 0) results.Add(routeLabel(result) + ": " + result.successes + "/" + result.probes
                + " · " + (result.slowestRate / 1000).ToString("F0") + " KB/s");
        reportSelection(String.Join("\r\n", results));
        routes.Sort(delegate(downloadRoute left, downloadRoute right)
        {
            double leftReliability = left.probes == 0 ? 0 : (double)left.successes / left.probes;
            double rightReliability = right.probes == 0 ? 0 : (double)right.successes / right.probes;
            int comparison = rightReliability.CompareTo(leftReliability);
            if (comparison == 0) comparison = right.successes.CompareTo(left.successes);
            if (comparison == 0) comparison = right.slowestRate.CompareTo(left.slowestRate);
            if (comparison == 0) comparison = left.slowestMilliseconds.CompareTo(right.slowestMilliseconds);
            return comparison == 0 ? left.order.CompareTo(right.order) : comparison;
        });
    }

    private void stopProbes()
    {
        HttpWebRequest[] requests;
        lock (probeLock)
        {
            probesStopped = true;
            requests = new HttpWebRequest[probeRequests.Count];
            probeRequests.CopyTo(requests);
        }
        foreach (var request in requests) request.Abort();
    }

    private static T completeProbe<T>(IAsyncResult operation, Func<IAsyncResult, T> complete, HttpWebRequest request, Stopwatch timer, int timeoutMilliseconds)
    {
        using (var completed = operation.AsyncWaitHandle)
        {
            int remaining = timeoutMilliseconds - (int)timer.ElapsedMilliseconds;
            if (remaining <= 0 || !completed.WaitOne(remaining)) request.Abort();
            return complete(operation);
        }
    }

    private long probeRoute(downloadRoute route, int timeoutMilliseconds)
    {
        const int sampleBytes = 32768;
        ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
        var timer = Stopwatch.StartNew();
        var uri = new Uri(route.address);
        for (int redirect = 0; redirect <= 5; redirect++)
        {
            throwIfCancelled();
            if (probesStopped) throw new OperationCanceledException();
            validateDownloadAddress(uri, route.address);
            int remaining = timeoutMilliseconds - (int)timer.ElapsedMilliseconds;
            if (remaining <= 0) throw new TimeoutException();
            var request = (HttpWebRequest)WebRequest.Create(uri);
            request.AllowAutoRedirect = false;
            request.Timeout = remaining;
            request.ReadWriteTimeout = remaining;
            request.UserAgent = "ToonflowRuntime/1.0";
            request.Proxy = route.direct ? null : WebRequest.GetSystemWebProxy();
            request.AddRange(0, sampleBytes - 1);
            lock (probeLock)
            {
                if (cancelled || probesStopped) throw new OperationCanceledException();
                probeRequests.Add(request);
                peakProbeRequests = Math.Max(peakProbeRequests, probeRequests.Count);
            }
            try
            {
                var responseOperation = request.BeginGetResponse(null, null);
                using (var response = (HttpWebResponse)completeProbe(responseOperation, request.EndGetResponse, request, timer, timeoutMilliseconds))
                {
                    int status = (int)response.StatusCode;
                    if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308)
                    {
                        Uri next;
                        if (!Uri.TryCreate(uri, response.Headers[HttpResponseHeader.Location], out next)) throw new InvalidDataException(runtimeText.redirect);
                        uri = next;
                        continue;
                    }
                    if (status == 206)
                    {
                        Match range = Regex.Match(response.Headers[HttpResponseHeader.ContentRange] ?? "", @"^bytes (\d+)-(\d+)/(\d+)$");
                        long from, to, total;
                        if (!range.Success || !Int64.TryParse(range.Groups[1].Value, out from) || !Int64.TryParse(range.Groups[2].Value, out to)
                            || !Int64.TryParse(range.Groups[3].Value, out total) || from != 0 || total != archiveSize || to < sampleBytes - 1 || to >= archiveSize)
                            throw new InvalidDataException(runtimeText.range);
                    }
                    else if (status != 200 || (response.ContentLength >= 0 && response.ContentLength != archiveSize))
                        throw new InvalidDataException(runtimeText.badSize);
                    byte[] buffer = new byte[sampleBytes];
                    int received = 0;
                    using (var input = response.GetResponseStream())
                    {
                        while (received < buffer.Length)
                        {
                            throwIfCancelled();
                            if (probesStopped) throw new OperationCanceledException();
                            int count;
                            try
                            {
                                var readOperation = input.BeginRead(buffer, received, buffer.Length - received, null, null);
                                count = completeProbe(readOperation, input.EndRead, request, timer, timeoutMilliseconds);
                            }
                            catch (IOException error) { throw new WebException(runtimeText.interrupted, error, WebExceptionStatus.ReceiveFailure, null); }
                            if (count == 0) throw new EndOfStreamException(runtimeText.badSize);
                            received += count;
                        }
                        // 不支持Range而返回200也可使用；仅读取这32KiB，不保存、不计入下载进度。
                        if (buffer[0] != 0x50 || buffer[1] != 0x4b || buffer[2] != 3 || buffer[3] != 4)
                            throw new InvalidDataException(runtimeText.badZip);
                        request.Abort();
                    }
                    throwIfCancelled();
                    if (probesStopped) throw new OperationCanceledException();
                    if (timer.ElapsedMilliseconds > timeoutMilliseconds) throw new TimeoutException();
                    return timer.ElapsedMilliseconds;
                }
            }
            catch (WebException error)
            {
                if (error.Response != null) error.Response.Close();
                throw;
            }
            finally
            {
                request.Abort();
                lock (probeLock) probeRequests.Remove(request);
            }
        }
        throw new InvalidDataException(runtimeText.redirect);
    }

    private static void validateDownloadAddress(Uri uri, string address)
    {
        if (uri.Scheme != Uri.UriSchemeHttps || uri.UserInfo.Length != 0
            || (uri.Host != new Uri(address).Host && uri.Host != "github.com" && uri.Host != "release-assets.githubusercontent.com"
                && uri.Host != "registry.npmmirror.com" && uri.Host != "cdn.npmmirror.com" && uri.Host != "cnpmcore.oss-accelerate.aliyuncs.com"
                && uri.Host != "downloads.sourceforge.net" && !uri.Host.EndsWith(".dl.sourceforge.net", StringComparison.OrdinalIgnoreCase)))
            throw new InvalidDataException(runtimeText.redirect);
    }

    private void downloadArchive(string archivePath, string preferredAddress, bool preferredDirect, string preferredName)
    {
        var addresses = new List<string> { preferredAddress };
        foreach (string candidate in runtimeConfig.sourceAddresses)
            if (!addresses.Exists(value => String.Equals(value, candidate, StringComparison.Ordinal))) addresses.Add(candidate);
        var routes = new List<downloadRoute>();
        var checkedParts = new HashSet<string>(StringComparer.Ordinal);
        foreach (string address in addresses)
        {
            throwIfCancelled();
            string partPath = archivePartPath(address);
            if (checkedParts.Add(partPath) && fileMatches(partPath, archiveSize, archiveDigest))
            {
                throwIfCancelled();
                publishFile(partPath, archivePath);
                return;
            }
        }
        foreach (bool direct in new[] { preferredDirect, !preferredDirect })
        {
            foreach (string address in addresses)
            {
                int sourceIndex = Array.FindIndex(runtimeConfig.sourceAddresses, value => String.Equals(value, address, StringComparison.Ordinal));
                string name = sourceIndex >= 0 ? runtimeConfig.sourceNames[sourceIndex] : preferredName;
                routes.Add(new downloadRoute { address = address, name = name, direct = direct, order = routes.Count });
            }
        }
        selectRoutes(routes);
        var failures = new List<string>();
        Exception lastFailure = null;
        foreach (var route in routes)
        {
            throwIfCancelled();
            string partPath = archivePartPath(route.address);
            ensurePlainPath(partPath);
            var timer = Stopwatch.StartNew();
            try
            {
                long retained = File.Exists(partPath) ? new FileInfo(partPath).Length : 0;
                if (retained >= archiveSize)
                {
                    if (fileMatches(partPath, archiveSize, archiveDigest))
                    {
                        throwIfCancelled();
                        publishFile(partPath, archivePath);
                        return;
                    }
                    File.Delete(partPath);
                    retained = 0;
                }
                updateProgress(failures.Count == 0 ? runtimeText.connecting : runtimeText.alternate,
                    retained > 0 ? runtimeText.resuming : runtimeText.wait, retained,
                    routeLabel(route));
                log("route attempt; route=" + routeLabel(route) + "; offset=" + retained);
                for (int transfer = 0; transfer < 2; transfer++)
                {
                    throwIfCancelled();
                    long resumeBytes = File.Exists(partPath) ? new FileInfo(partPath).Length : 0;
                    downloadZip(partPath, route.address, route.direct, timer);
                    throwIfCancelled();
                    updateProgress(runtimeText.checking, runtimeText.wait, archiveSize);
                    if (!fileMatches(partPath, archiveSize, archiveDigest))
                    {
                        File.Delete(partPath);
                        updateProgress(runtimeText.prepare, runtimeText.redownload, 0);
                        if (resumeBytes > 0 && transfer == 0)
                        {
                            log("resumed content checksum mismatch; retrying current route from zero");
                            continue;
                        }
                        throw new InvalidDataException(runtimeText.badHash);
                    }
                    throwIfCancelled();
                    publishFile(partPath, archivePath);
                    return;
                }
            }
            catch (Exception error)
            {
                throwIfCancelled();
                if (!(error is WebException || error is TimeoutException || error is EndOfStreamException || error is InvalidDataException)) throw;
                activeRequest = null;
                lastFailure = error;
                string message = Regex.Replace(error.Message, @"https?://[^\s""<>]+", "[URL]");
                failures.Add(routeLabel(route) + ": " + message);
                log("route failed; route=" + routeLabel(route) + "; type=" + error.GetType().Name + "; " + message);
            }
        }
        throwIfCancelled();
        throw new WebException(runtimeText.connectFailed + "\r\n" + String.Join("\r\n", failures), lastFailure, WebExceptionStatus.ConnectFailure, null);
    }
    private void downloadZip(string partPath, string address, bool direct, Stopwatch timer)
    {
        ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
        long offset = File.Exists(partPath) ? new FileInfo(partPath).Length : 0;
        var uri = new Uri(address);
        var transferTimer = Stopwatch.StartNew();
        long lastProgress = -1000;
        for (int redirect = 0; redirect <= 5; redirect++)
        {
            throwIfCancelled();
            validateDownloadAddress(uri, address);
            int remaining = (int)Math.Min(Int32.MaxValue, 1800000 - timer.ElapsedMilliseconds);
            if (remaining <= 0) throw new TimeoutException(runtimeText.timeout);
            var request = (HttpWebRequest)WebRequest.Create(uri);
            activeRequest = request;
            if (cancelled) { request.Abort(); throwIfCancelled(); }
            request.AllowAutoRedirect = false;
            request.Timeout = Math.Min(15000, remaining);
            request.ReadWriteTimeout = Math.Min(30000, remaining);
            request.UserAgent = "ToonflowRuntime/1.0";
            request.Proxy = direct ? null : WebRequest.GetSystemWebProxy();
            if (offset > 0) request.AddRange(offset);
            log("request; host=" + uri.Host + "; offset=" + offset);
            using (var timeout = new System.Threading.Timer(delegate { request.Abort(); }, null, remaining, Timeout.Infinite))
            {
                HttpWebResponse response;
                try { response = (HttpWebResponse)request.GetResponse(); }
                catch (WebException error)
                {
                    var failedResponse = error.Response as HttpWebResponse;
                    if (failedResponse != null)
                    {
                        int failedStatus = (int)failedResponse.StatusCode;
                        failedResponse.Close();
                        if (failedStatus == 416 && offset > 0)
                        {
                            log("range rejected; restarting from zero");
                            File.Delete(partPath);
                            updateProgress(runtimeText.connecting, runtimeText.restart, 0);
                            activeRequest = null;
                            downloadZip(partPath, address, direct, timer);
                            return;
                        }
                    }
                    throw;
                }
                using (response)
                {
                    int status = (int)response.StatusCode;
                    if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308)
                    {
                        string location = response.Headers[HttpResponseHeader.Location];
                        if (String.IsNullOrEmpty(location)) throw new InvalidDataException(runtimeText.redirect);
                        Uri next;
                        if (!Uri.TryCreate(uri, location, out next)) throw new InvalidDataException(runtimeText.redirect);
                        uri = next;
                        continue;
                    }
                    long start = 0;
                    if (status == 206)
                    {
                        Match range = Regex.Match(response.Headers[HttpResponseHeader.ContentRange] ?? "", @"^bytes (\d+)-(\d+)/(\d+)$");
                        long from, to, total;
                        if (!range.Success || !Int64.TryParse(range.Groups[1].Value, out from)
                            || !Int64.TryParse(range.Groups[2].Value, out to) || !Int64.TryParse(range.Groups[3].Value, out total)
                            || from != offset || total != archiveSize || to != archiveSize - 1)
                            throw new InvalidDataException(runtimeText.range);
                        start = offset;
                    }
                    else if (status != 200) throw new InvalidDataException("HTTP " + status);
                    if (response.ContentLength >= 0 && response.ContentLength != archiveSize - start)
                        throw new InvalidDataException(runtimeText.badSize);
                    using (var input = response.GetResponseStream())
                    using (var output = new FileStream(partPath, start > 0 ? FileMode.Append : FileMode.Create, FileAccess.Write, FileShare.None))
                    {
                        byte[] buffer = new byte[81920];
                        long received = start;
                        updateProgress(runtimeText.downloading, start == 0 && offset > 0
                            ? runtimeText.restart : runtimeText.wait, start);
                        while (true)
                        {
                            int count;
                            try { count = input.Read(buffer, 0, buffer.Length); }
                            catch (IOException error) { throw new WebException(runtimeText.interrupted, error, WebExceptionStatus.ReceiveFailure, null); }
                            if (count == 0) break;
                            throwIfCancelled();
                            received += count;
                            if (received > archiveSize) throw new InvalidDataException(runtimeText.badSize);
                            output.Write(buffer, 0, count);
                            if (transferTimer.ElapsedMilliseconds - lastProgress >= 200)
                            {
                                lastProgress = transferTimer.ElapsedMilliseconds;
                                double speed = (received - start) / Math.Max(0.001, transferTimer.Elapsed.TotalSeconds);
                                updateProgress(runtimeText.downloading, String.Format("{0:F1} / {1:F1} MB · {2:F0} KB/s",
                                    received / 1000000.0, archiveSize / 1000000.0, speed / 1000.0), received);
                            }
                        }
                        output.Flush(true);
                        if (received != archiveSize) throw new EndOfStreamException(runtimeText.interrupted);
                    }
                    log("download complete");
                    return;
                }
            }
        }
        throw new InvalidDataException(runtimeText.redirect);
    }

    private void extractRuntime(string archivePath, string destination)
    {
        string temporary = Path.Combine(cacheDirectory, "bun" + Guid.NewGuid().ToString("N") + ".tmp");
        try
        {
            using (var archive = ZipFile.OpenRead(archivePath))
            {
                ZipArchiveEntry runtime = null;
                foreach (var entry in archive.Entries)
                {
                    if (entry.FullName.StartsWith("/") || entry.FullName.Contains("\\") || entry.FullName.Contains(":"))
                        throw new InvalidDataException(runtimeText.badZip);
                    foreach (string part in entry.FullName.Split('/'))
                        if (part == "..") throw new InvalidDataException(runtimeText.badZip);
                    if (entry.FullName != runtimeConfig.archiveMember) continue;
                    if (runtime != null || entry.Length != binarySize) throw new InvalidDataException(runtimeText.badZip);
                    runtime = entry;
                }
                if (runtime == null) throw new InvalidDataException(runtimeText.badZip + " " + runtimeConfig.archiveMember);
                using (var input = runtime.Open())
                using (var output = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                {
                    byte[] buffer = new byte[81920];
                    long received = 0;
                    int count;
                    while ((count = input.Read(buffer, 0, buffer.Length)) != 0)
                    {
                        throwIfCancelled();
                        received += count;
                        if (received > binarySize) throw new InvalidDataException(runtimeText.badSize);
                        output.Write(buffer, 0, count);
                    }
                    output.Flush(true);
                }
            }
            if (!fileMatches(temporary, binarySize, binaryDigest)) throw new InvalidDataException(runtimeText.badHash);
            throwIfCancelled();
            publishFile(temporary, destination);
            log("extracted runtime SHA-256 verified");
        }
        finally { if (File.Exists(temporary)) File.Delete(temporary); }
    }
}

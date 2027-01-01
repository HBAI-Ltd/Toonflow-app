using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Runtime.Serialization.Json;
using System.Windows.Forms;
using System.Xml;
using Microsoft.Win32;

// Windows x64 单机版的顶层窗口。首页准备好时在同一窗口内显示子视图，窗口和消息循环保留到应用退出。
internal sealed class startupWindow : Form
{
    [DllImport("user32.dll")]
    private static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")]
    private static extern uint GetDpiForSystem();
    [DllImport("user32.dll")]
    private static extern uint GetDpiForWindow(IntPtr window);
    [DllImport("user32.dll")]
    private static extern bool AdjustWindowRectExForDpi([In, Out] int[] rect, int style, bool menu, int extended, uint dpi);
    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int key, ref int value, int size);
    [DllImport("user32.dll")]
    private static extern bool IsChild(IntPtr parent, IntPtr child);
    [DllImport("user32.dll")]
    private static extern bool IsZoomed(IntPtr window);
    [DllImport("user32.dll")]
    private static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags);
    [DllImport("user32.dll")]
    private static extern IntPtr SetFocus(IntPtr window);
    [DllImport("user32.dll")]
    private static extern bool PostMessage(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")]
    private static extern bool ReleaseCapture();
    [DllImport("user32.dll")]
    private static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll")]
    private static extern IntPtr SendMessage(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);
    [DllImport("gdi32.dll")]
    private static extern bool GdiFlush();

    // 开场第 0 帧完全透明，从羽笔轮廓已经可见的位置开始，首屏不留纯色空窗。
    private const int introOffset = 220;
    private readonly Stopwatch clock = new Stopwatch();
    private startupPlayer player;
    private Rectangle area
    {
        get
        {
            Size size = player.frame.Size;
            return new Rectangle((ClientSize.Width - size.Width) / 2, (ClientSize.Height - size.Height) / 2, size.Width, size.Height);
        }
    }
    private IntPtr content;
    private bool drawFailed, closing;

    protected override CreateParams CreateParams
    {
        get
        {
            var options = base.CreateParams;
            // WS_CLIPCHILDREN | WS_THICKFRAME | WS_SYSMENU | WS_MINIMIZEBOX | WS_MAXIMIZEBOX
            options.Style |= 0x020f0000;
            return options;
        }
    }

    private static bool findField(XmlDictionaryReader reader, string name)
    {
        while (reader.IsStartElement())
        {
            if (reader.LocalName == name) return true;
            reader.Skip();
        }
        return false;
    }

    private static void readObject(string path, Action<XmlDictionaryReader> read)
    {
        if (!File.Exists(path)) return;
        using (var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
        using (var reader = JsonReaderWriterFactory.CreateJsonReader(stream, XmlDictionaryReaderQuotas.Max))
        {
            reader.ReadStartElement("root");
            read(reader);
        }
    }

    public static startupWindow open(string bin)
    {
        startupWindow window = null;
        try
        {
            string data = Environment.GetEnvironmentVariable("TOONFLOW_DATA_DIR") ?? @"..\..\data";
            data = Path.GetFullPath(Path.Combine(bin, data));
            string mode = Environment.GetEnvironmentVariable("TOONFLOW_MODE");
            bool enabled = true;
            string theme = null;
            if (mode == null) readObject(Path.Combine(data, "startup.json"), reader =>
            {
                if (findField(reader, "mode") && reader.GetAttribute("type") == "string") mode = reader.ReadElementContentAsString();
            });
            // 多租户仍由主机窗口管理启动，不访问单机设置。
            if (mode != null && mode != "standalone") return null;
            readObject(Path.Combine(data, "settings.json"), reader =>
            {
                if (!findField(reader, "settings")) return;
                reader.ReadStartElement();
                if (!findField(reader, "ui")) return;
                reader.ReadStartElement();
                while (reader.IsStartElement())
                {
                    if (reader.LocalName == "startupAnimation" && reader.GetAttribute("type") == "boolean") enabled = reader.ReadElementContentAsBoolean();
                    else if (reader.LocalName == "theme" && reader.GetAttribute("type") == "string") theme = reader.ReadElementContentAsString();
                    else reader.Skip();
                }
            });
            if (!enabled) return null;
            bool light = theme == "light" || (theme == "system" && Equals(Registry.GetValue(
                @"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize", "AppsUseLightTheme", 1), 1));
            SetProcessDpiAwarenessContext(new IntPtr(-4));
            window = new startupWindow();
            window.prepare(light);
            // 先在合成器隐藏的窗口中同步画完首帧，避免 Show 到首次 WM_PAINT 之间露出白底。
            int cloak = 1;
            bool cloaked = DwmSetWindowAttribute(window.Handle, 13, ref cloak, sizeof(int)) >= 0;
            window.Show();
            window.Refresh();
            GdiFlush();
            cloak = 0;
            if (cloaked) Marshal.ThrowExceptionForHR(DwmSetWindowAttribute(window.Handle, 13, ref cloak, sizeof(int)));
            window.clock.Start();
            Environment.SetEnvironmentVariable("TOONFLOW_STARTUP_WINDOW", window.Handle.ToInt64().ToString());
            return window;
        }
        catch (Exception error)
        {
            if (window != null) window.Dispose();
            // 动画初始化失败时不发布窗口句柄，桌面入口仍可使用原来的播放器。
            Debug.WriteLine(error);
            return null;
        }
    }

    private void prepare(bool light)
    {
        string root = AppDomain.CurrentDomain.BaseDirectory;
        Text = "Toonflow";
        FormBorderStyle = FormBorderStyle.None;
        AutoScaleMode = AutoScaleMode.None;
        StartPosition = FormStartPosition.Manual;
        DoubleBuffered = true;
        BackColor = light ? Color.White : Color.FromArgb(20, 20, 20);
        Icon = new Icon(Path.Combine(root, @"..\app.ico"));
        // 与 createMainWindow 的逻辑尺寸一致，缩放、拖动和最大化始终由这个窗口处理。
        Rectangle work = Screen.PrimaryScreen.WorkingArea;
        double scale = GetDpiForSystem() / 96.0;
        int width = Math.Min((int)Math.Round(1280 * scale), work.Width - (int)Math.Round(64 * scale));
        int height = Math.Min((int)Math.Round(960 * scale), work.Height - (int)Math.Round(64 * scale));
        Bounds = new Rectangle(work.X + (work.Width - width + 1) / 2, work.Y + (work.Height - height + 1) / 2, width, height);
        int dark = light ? 0 : 1;
        if (DwmSetWindowAttribute(Handle, 20, ref dark, sizeof(int)) < 0)
            DwmSetWindowAttribute(Handle, 19, ref dark, sizeof(int));
        int corners = 2;
        DwmSetWindowAttribute(Handle, 33, ref corners, sizeof(int));
        int w = Math.Min(width, (int)Math.Round(400 * scale)), h = (int)Math.Round(w * 0.4);
        player = new startupPlayer(Path.Combine(root, "startup"), w, h, light);
        player.draw(introOffset);
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        if (player != null) e.Graphics.DrawImageUnscaled(player.frame, area.Location);
    }

    private void layoutContent()
    {
        if (WindowState == FormWindowState.Minimized || !IsChild(Handle, content)) return;
        // 不激活、不改变层级，保持内嵌视图铺满客户区。
        SetWindowPos(content, IntPtr.Zero, 0, 0, ClientSize.Width, ClientSize.Height, 0x14);
    }

    protected override void OnResize(EventArgs e)
    {
        base.OnResize(e);
        if (content != IntPtr.Zero) layoutContent();
        else Invalidate();
    }

    protected override void OnMove(EventArgs e)
    {
        base.OnMove(e);
        // 内嵌视图相对于父窗口一直在 (0, 0)，通知 SDK 更新 WebView2 的屏幕位置。
        if (content != IntPtr.Zero && IsChild(Handle, content)) PostMessage(content, 3, IntPtr.Zero, IntPtr.Zero);
    }

    protected override void WndProc(ref Message message)
    {
        // WM_NCCALCSIZE：普通窗口的自绘标题栏从顶边开始，最大化时保留工作区补偿。
        if (message.Msg == 0x83 && message.WParam != IntPtr.Zero && !IsZoomed(message.HWnd))
        {
            int top = Marshal.ReadInt32(message.LParam, 4);
            base.WndProc(ref message);
            Marshal.WriteInt32(message.LParam, 4, top);
            message.Result = IntPtr.Zero;
            return;
        }
        // 用户取消时只隐藏，Bun 尚未初始化也能通过句柄识别取消并正常退出。
        if (message.Msg == 0x10 && !closing)
        {
            if (content == IntPtr.Zero) Hide();
            else if (IsChild(Handle, content)) PostMessage(content, 0x10, IntPtr.Zero, IntPtr.Zero);
            return;
        }
        if (message.Msg == 0x8001 && content == IntPtr.Zero)
        {
            // 只接受已经挂在本窗口下的子视图。页面就绪后立即停画，不等待末帧。
            if (message.WParam == IntPtr.Zero || !IsChild(Handle, message.WParam)) return;
            content = message.WParam;
            releasePlayer();
            layoutContent();
            PostMessage(content, 3, IntPtr.Zero, IntPtr.Zero);
            if (ActiveForm == this && WindowState != FormWindowState.Minimized) SetFocus(content);
            return;
        }
        if (message.Msg == 0x8002 && content == IntPtr.Zero)
        {
            closing = true;
            Close();
            return;
        }
        if (message.Msg == 0x8003 && content != IntPtr.Zero && !closing)
        {
            // 鼠标捕获属于窗口线程。释放 WebView2 的捕获，再由外框进入系统拖动循环。
            if (GetAsyncKeyState(SystemInformation.MouseButtonsSwapped ? 2 : 1) >= 0) return;
            bool resizeTop = message.WParam == new IntPtr(1);
            if (resizeTop && IsZoomed(Handle)) return;
            Point cursor = Cursor.Position;
            ReleaseCapture();
            // WM_NCLBUTTONDOWN，HTTOP 或 HTCAPTION，坐标为屏幕物理像素。
            SendMessage(Handle, 0xa1, new IntPtr(resizeTop ? 12 : 2), new IntPtr((cursor.Y << 16) | (cursor.X & 0xffff)));
            return;
        }
        base.WndProc(ref message);
        if (message.Msg == 0x24 && IsHandleCreated)
        {
            // WM_GETMINMAXINFO 的最大化位置相对所在显示器。客户区正好铺满工作区，边框放在外面。
            Screen screen = Screen.FromHandle(Handle);
            Rectangle work = screen.WorkingArea;
            int[] bounds = { 0, 0, work.Width, work.Height };
            if (AdjustWindowRectExForDpi(bounds, 0x00040000, false, 0, GetDpiForWindow(Handle)))
            {
                Marshal.WriteInt32(message.LParam, 8, bounds[2] - bounds[0]);
                Marshal.WriteInt32(message.LParam, 12, bounds[3] - bounds[1]);
                Marshal.WriteInt32(message.LParam, 16, work.Left - screen.Bounds.Left + bounds[0]);
                Marshal.WriteInt32(message.LParam, 20, work.Top - screen.Bounds.Top + bounds[1]);
            }
        }
        if (message.Msg == 0x84 && content == IntPtr.Zero && message.Result == new IntPtr(1)) message.Result = new IntPtr(2);
        if (message.Msg == 7 && content != IntPtr.Zero && IsChild(Handle, content)) SetFocus(content);
    }

    public void play(Process child)
    {
        using (var timer = new Timer { Interval = 16 })
        {
            // 由进程退出通知唤醒窗口线程，首页显示后不再轮询子进程。
            child.SynchronizingObject = this;
            child.Exited += onChildExited;
            child.EnableRaisingEvents = true;
            timer.Tick += delegate
            {
                long now = clock.ElapsedMilliseconds;
                // 超时只解除遮挡，已取消的窗口保留隐藏状态，直至子进程确认或退出。
                if (content == IntPtr.Zero && Visible && now > 65000)
                {
                    closing = true;
                    Close();
                    return;
                }
                if (content != IntPtr.Zero)
                {
                    timer.Stop();
                    return;
                }
                if (drawFailed || !Visible || WindowState == FormWindowState.Minimized) return;
                try
                {
                    player.draw(now + introOffset);
                    Invalidate(area);
                }
                catch (Exception error)
                {
                    Debug.WriteLine(error);
                    drawFailed = true;
                }
            };
            timer.Start();
            try { Application.Run(this); }
            finally
            {
                child.EnableRaisingEvents = false;
                child.Exited -= onChildExited;
                child.SynchronizingObject = null;
            }
        }
    }

    private void onChildExited(object sender, EventArgs args)
    {
        closing = true;
        Close();
    }

    private void releasePlayer()
    {
        if (player == null) return;
        player.Dispose();
        player = null;
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) releasePlayer();
        base.Dispose(disposing);
    }
}

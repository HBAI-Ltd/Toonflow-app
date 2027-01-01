using System;
using System.ComponentModel;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;

internal sealed class startupPlayer : IDisposable
{
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr LoadLibraryEx(string path, IntPtr file, uint flags);
    [DllImport("kernel32.dll", ExactSpelling = true, SetLastError = true)]
    private static extern IntPtr GetProcAddress(IntPtr module, string name);
    [DllImport("kernel32.dll")]
    private static extern bool FreeLibrary(IntPtr module);

    // 仅 Windows x64，C 的 bool 为单字节。所有入口只从指定 DLL 的句柄解析。
    private delegate int Init(uint threads);
    private delegate int Term();
    private delegate IntPtr NewAnimation();
    private delegate IntPtr GetPicture(IntPtr animation);
    private delegate int LoadData(IntPtr picture, byte[] data, uint size, string mime, IntPtr path, byte copy);
    private delegate int SetSize(IntPtr picture, float width, float height);
    private delegate int GetValue(IntPtr animation, out float value);
    private delegate IntPtr NewCanvas(int engine);
    private delegate int SetTarget(IntPtr canvas, IntPtr pixels, uint stride, uint width, uint height, int format);
    private delegate int Add(IntPtr canvas, IntPtr picture);
    private delegate int SetFrame(IntPtr animation, float index);
    private delegate int Draw(IntPtr canvas, byte clear);
    private delegate int Operation(IntPtr handle);

    private IntPtr library, animation, canvas;
    private GCHandle pixels;
    private Term terminate;
    private Operation deleteAnimation, destroyCanvas, update, sync;
    private SetFrame setFrame;
    private Draw drawCanvas;
    private const double frameDelay = 1000.0 / startupFrames.fps;
    private readonly double intro, introMs, loading, loopMs;
    public Bitmap frame { get; private set; }

    private T bind<T>(string name) where T : class
    {
        IntPtr address = GetProcAddress(library, name);
        if (address == IntPtr.Zero) throw new Win32Exception(Marshal.GetLastWin32Error(), name);
        return (T)(object)Marshal.GetDelegateForFunctionPointer(address, typeof(T));
    }

    private static void check(int status)
    {
        if (status != 0) throw new InvalidOperationException("启动动画播放失败：" + status);
    }

    public startupPlayer(string assetDir, int width, int height, bool light)
    {
        if (width < 1 || width > 4096 || height < 1 || height > 4096) throw new ArgumentException("启动画面尺寸无效");
        if (!Path.IsPathRooted(assetDir) || Path.GetPathRoot(assetDir).Length < 3) throw new ArgumentException("启动动画目录须为绝对路径");
        assetDir = Path.GetFullPath(assetDir);
        byte[] data = File.ReadAllBytes(Path.Combine(assetDir, "startup.json"));
        if (data.Length == 0) throw new InvalidDataException("启动动画文件为空");
        try
        {
            // LOAD_LIBRARY_SEARCH_SYSTEM32：本地 ThorVG 仅依赖系统 DLL。
            library = LoadLibraryEx(Path.Combine(assetDir, @"windowsX64\thorvg.dll"), IntPtr.Zero, 0x800);
            if (library == IntPtr.Zero) throw new Win32Exception(Marshal.GetLastWin32Error());
            Term end = bind<Term>("tvg_engine_term");
            deleteAnimation = bind<Operation>("tvg_animation_del");
            destroyCanvas = bind<Operation>("tvg_canvas_destroy");
            setFrame = bind<SetFrame>("tvg_animation_set_frame");
            update = bind<Operation>("tvg_canvas_update");
            drawCanvas = bind<Draw>("tvg_canvas_draw");
            sync = bind<Operation>("tvg_canvas_sync");
            check(bind<Init>("tvg_engine_init")(0));
            terminate = end;
            animation = bind<NewAnimation>("tvg_animation_new")();
            if (animation == IntPtr.Zero) throw new InvalidOperationException("无法创建启动动画");
            IntPtr picture = bind<GetPicture>("tvg_animation_get_picture")(animation);
            if (picture == IntPtr.Zero) throw new InvalidOperationException("无法取得启动动画图像");
            check(bind<LoadData>("tvg_picture_load_data")(picture, data, (uint)data.Length, "lot", IntPtr.Zero, 1));
            check(bind<SetSize>("tvg_picture_set_size")(picture, width, height));

            intro = light ? startupFrames.introLight : startupFrames.intro;
            double introFrames = light ? startupFrames.introLightDuration : startupFrames.introDuration;
            loading = light ? startupFrames.loadingLight : startupFrames.loading;
            double loopFrames = light ? startupFrames.loadingLightDuration : startupFrames.loadingDuration;
            introMs = introFrames * frameDelay;
            loopMs = loopFrames * frameDelay;
            float total, duration;
            check(bind<GetValue>("tvg_animation_get_total_frame")(animation, out total));
            check(bind<GetValue>("tvg_animation_get_duration")(animation, out duration));
            if (!(total >= intro + introFrames && total >= loading + loopFrames && total <= float.MaxValue && duration > 0 && duration <= float.MaxValue))
                throw new InvalidDataException("启动动画帧数或时长无效");

            // Bitmap 的步幅为字节，ThorVG 的步幅为像素。两者共用预乘 BGRA 缓冲区。
            pixels = GCHandle.Alloc(new byte[width * height * 4], GCHandleType.Pinned);
            IntPtr buffer = pixels.AddrOfPinnedObject();
            frame = new Bitmap(width, height, width * 4, PixelFormat.Format32bppPArgb, buffer);
            canvas = bind<NewCanvas>("tvg_swcanvas_create")(1);
            if (canvas == IntPtr.Zero) throw new InvalidOperationException("无法创建启动动画画布");
            check(bind<SetTarget>("tvg_swcanvas_set_target")(canvas, buffer, (uint)width, (uint)width, (uint)height, 1));
            check(bind<Add>("tvg_canvas_add")(canvas, picture));
        }
        catch
        {
            Dispose();
            throw;
        }
    }

    public void draw(double elapsedMs)
    {
        if (library == IntPtr.Zero) throw new ObjectDisposedException("startupPlayer");
        double index = elapsedMs < introMs ? intro + elapsedMs / frameDelay
            : loading + (elapsedMs - introMs) % loopMs / frameDelay;
        int status = setFrame(animation, (float)index);
        if (status != 2) check(status); // 同帧不更新。
        check(update(canvas));
        check(drawCanvas(canvas, 1));
        check(sync(canvas));
        GC.KeepAlive(this);
    }

    public void Dispose()
    {
        if (library == IntPtr.Zero) return;
        if (canvas != IntPtr.Zero) destroyCanvas(canvas);
        if (frame != null) frame.Dispose();
        if (pixels.IsAllocated) pixels.Free();
        if (animation != IntPtr.Zero) deleteAnimation(animation);
        if (terminate != null) terminate();
        FreeLibrary(library);
        library = IntPtr.Zero;
        GC.SuppressFinalize(this);
    }

    ~startupPlayer() { Dispose(); }
}

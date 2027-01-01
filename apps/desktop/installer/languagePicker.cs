using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows.Forms;

internal sealed partial class languageOption
{
    private int id;
    private string name, label, confirm, cancel;
    private bool rtl;

    [DllImport("user32.dll", EntryPoint = "SetProcessDPIAware")]
    private static extern bool setProcessDpiAware();

    [STAThread]
    private static int Main(string[] args)
    {
        int language;
        if (args.Length != 1 || !Int32.TryParse(args[0], out language)) return 1;
        int initial = Array.FindIndex(options, item => item.id == language);
        if (initial < 0) return 1;
        setProcessDpiAware();
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        using (var dialog = new Form())
        {
            dialog.SuspendLayout();
            dialog.Text = "Toonflow";
            dialog.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            dialog.Font = SystemFonts.MessageBoxFont;
            dialog.AutoScaleDimensions = new SizeF(96, 96);
            dialog.AutoScaleMode = AutoScaleMode.Dpi;
            dialog.ClientSize = new Size(360, 140);
            dialog.AutoSize = true;
            dialog.FormBorderStyle = FormBorderStyle.FixedDialog;
            dialog.StartPosition = FormStartPosition.CenterScreen;
            dialog.MinimizeBox = dialog.MaximizeBox = false;
            // 原生下拉框按系统字体确定高度，分行布局避免 DPI 缩放后标签遮住下拉框。
            var layout = new TableLayoutPanel {
                ColumnCount = 1, RowCount = 3, Dock = DockStyle.Top, AutoSize = true, Padding = new Padding(20, 18, 20, 16)
            };
            var prompt = new Label { AutoSize = true, Dock = DockStyle.Fill, Margin = new Padding(0, 0, 0, 8), TextAlign = ContentAlignment.MiddleLeft };
            var list = new ComboBox { Dock = DockStyle.Top, Margin = Padding.Empty, DropDownStyle = ComboBoxStyle.DropDownList, TabIndex = 0 };
            var accept = new Button { AutoSize = true, Width = 146, Height = 34, DialogResult = DialogResult.OK, TabIndex = 0 };
            var dismiss = new Button { AutoSize = true, Width = 146, Height = 34, DialogResult = DialogResult.Cancel, TabIndex = 1 };
            var actions = new FlowLayoutPanel {
                AutoSize = true, Dock = DockStyle.Fill, Margin = new Padding(0, 20, 0, 0),
                FlowDirection = FlowDirection.RightToLeft, WrapContents = false, TabIndex = 1
            };
            actions.Controls.AddRange(new Control[] { dismiss, accept });
            layout.Controls.Add(prompt, 0, 0);
            layout.Controls.Add(list, 0, 1);
            layout.Controls.Add(actions, 0, 2);
            dialog.Controls.Add(layout);
            dialog.AcceptButton = accept;
            dialog.CancelButton = dismiss;
            foreach (var item in options) list.Items.Add(item.name);
            list.SelectedIndexChanged += delegate {
                var selected = options[list.SelectedIndex];
                prompt.Text = list.AccessibleName = selected.label;
                accept.Text = selected.confirm;
                dismiss.Text = selected.cancel;
                prompt.RightToLeft = actions.RightToLeft = selected.rtl ? RightToLeft.Yes : RightToLeft.No;
            };
            list.SelectedIndex = initial;
            dialog.ResumeLayout();
            dialog.ActiveControl = list;
            // 0 表示主动取消，其余返回值由安装器按支持的 LANGID 列表校验。
            return dialog.ShowDialog() == DialogResult.OK ? options[list.SelectedIndex].id : 0;
        }
    }
}

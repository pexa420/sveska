// Sveska.exe: a WebView2 window around app/, plus the things a web page cannot do on its own:
// files in the Sveske folder, PDF pages in and out, and saving before the window closes.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.VisualBasic.FileIO;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Windows.Data.Pdf;
using Windows.Foundation;
using Windows.Storage;
using Windows.Storage.Streams;

static class Program
{
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);

    [STAThread]
    static void Main(string[] args)
    {
        string root = Path.GetFullPath(args.Length > 0
            ? args[0]
            : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments), "Sveske"));
        bool first;
        // Two windows over the same folder would overwrite each other's pages.
        using (new Mutex(true, @"Local\Sveska" + root.ToLowerInvariant().GetHashCode(), out first))
        {
            if (!first)
            {
                foreach (var p in Process.GetProcessesByName("Sveska"))
                    if (p.MainWindowHandle != IntPtr.Zero)
                    {
                        if (IsIconic(p.MainWindowHandle)) ShowWindow(p.MainWindowHandle, 9);
                        SetForegroundWindow(p.MainWindowHandle);
                    }
                return;
            }
            Application.EnableVisualStyles();
            Application.Run(new Window(root, args.Length > 0));
        }
    }
}

class Window : Form
{
    const string Origin = "https://sveska.example/";

    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr h, int attr, ref int value, int size);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool MoveFileEx(string from, string to, int flags);

    readonly string root, state;
    readonly WebView2 web = new WebView2 { Dock = DockStyle.Fill };
    readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
    PdfDocument pdf;
    string saveTo;
    FormWindowState before;
    bool done;
    TaskCompletionSource<bool> closing;

    public Window(string root, bool custom)
    {
        this.root = root;
        // A custom data folder keeps its own browser profile, so it never touches the everyday one.
        state = custom
            ? Path.Combine(root, ".stanje")
            : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Sveska");
        Directory.CreateDirectory(root);
        Directory.CreateDirectory(state);

        Text = "Sveska";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        MinimumSize = new System.Drawing.Size(900, 600);
        Size = new System.Drawing.Size(1280, 820);
        StartPosition = FormStartPosition.CenterScreen;
        WindowState = FormWindowState.Maximized;
        Controls.Add(web);

        string look = Path.Combine(state, "izgled.txt");
        if (File.Exists(look)) { string s = File.ReadAllText(look); Look(s[0] == '1', s.Substring(1)); }
        Load += (s, e) => Start();
    }

    async void Start()
    {
        try
        {
            // The app's own files change on update, so they must never come from a stale cache.
            var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(state, "WebView2"),
                new CoreWebView2EnvironmentOptions("--disable-http-cache"));
            await web.EnsureCoreWebView2Async(env);
        }
        catch (Exception x)
        {
            MessageBox.Show("Sveska ne može da se pokrene:\n" + x.Message, "Sveska");
            done = true;
            Close();
            return;
        }
        var core = web.CoreWebView2;
        var set = core.Settings;
        set.AreDefaultContextMenusEnabled = false;
        set.AreBrowserAcceleratorKeysEnabled = false;
        set.AreDevToolsEnabled = false;
        set.IsZoomControlEnabled = false;
        set.IsPinchZoomEnabled = false;
        set.IsStatusBarEnabled = false;
        set.IsSwipeNavigationEnabled = false;
        set.IsGeneralAutofillEnabled = false;
        core.SetVirtualHostNameToFolderMapping("sveska.example",
            Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "app"), CoreWebView2HostResourceAccessKind.DenyCors);
        core.SetVirtualHostNameToFolderMapping("podaci.example", root, CoreWebView2HostResourceAccessKind.Allow);
        core.NavigationStarting += (s, e) => e.Cancel = !e.Uri.StartsWith(Origin);
        core.NewWindowRequested += (s, e) => e.Handled = true;
        core.PermissionRequested += (s, e) => e.State = e.PermissionKind == CoreWebView2PermissionKind.ClipboardRead
            ? CoreWebView2PermissionState.Allow : CoreWebView2PermissionState.Deny;
        core.ProcessFailed += (s, e) =>
        {
            if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited) core.Reload();
        };
        core.WebMessageReceived += OnMessage;
        core.Navigate(Origin + "index.html");
        web.Focus();
    }

    async void OnMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (!e.Source.StartsWith(Origin)) return;
        var msg = json.Deserialize<Dictionary<string, object>>(e.WebMessageAsJson);
        var extra = e.AdditionalObjects;
        object result = null;
        string error = null;
        try { result = await Call((string)msg["m"], (ArrayList)msg["a"], extra); }
        catch (Exception x) { error = x.Message; }
        if (!IsDisposed) web.CoreWebView2.PostWebMessageAsJson(json.Serialize(new { id = msg["id"], r = result, e = error }));
    }

    async Task<object> Call(string method, ArrayList a, IReadOnlyList<object> extra)
    {
        switch (method)
        {
            case "list":
                return Directory.GetDirectories(root)
                    .Where(d => File.Exists(Path.Combine(d, "sveska.json")))
                    .Select(d => new { id = Path.GetFileName(d), meta = Read(Path.Combine(d, "sveska.json")) })
                    .ToArray();
            case "files":
                return Directory.Exists(At(a[0])) ? Directory.GetFiles(At(a[0])).Select(Path.GetFileName).ToArray() : new string[0];
            case "read":
                return File.Exists(At(a[0])) ? Read(At(a[0])) : null;
            case "write":
                Save(At(a[0]), Encoding.UTF8.GetBytes((string)a[1]));
                return null;
            case "writeB64":
                Save(At(a[0]), Convert.FromBase64String((string)a[1]));
                return null;
            case "copy":
                Directory.CreateDirectory(Path.GetDirectoryName(At(a[1])));
                File.Copy(At(a[0]), At(a[1]), true);
                return null;
            case "recycle":
                if (Directory.Exists(At(a[0])))
                    FileSystem.DeleteDirectory(At(a[0]), UIOption.OnlyErrorDialogs, RecycleOption.SendToRecycleBin);
                else if (File.Exists(At(a[0])))
                    FileSystem.DeleteFile(At(a[0]), UIOption.OnlyErrorDialogs, RecycleOption.SendToRecycleBin);
                return null;

            case "pdfOpen":
                var file = await Wait(StorageFile.GetFileFromPathAsync(((CoreWebView2File)extra[0]).Path));
                pdf = await Wait(PdfDocument.LoadFromFileAsync(file));
                return pdf.PageCount;
            case "pdfPage":
                return await PdfPageToImage(Convert.ToInt32(a[0]), Convert.ToUInt32(a[1]), (string)a[2]);
            case "pdfAsk":
                using (var dlg = new SaveFileDialog { FileName = (string)a[0], Filter = "PDF|*.pdf", DefaultExt = "pdf" })
                {
                    if (dlg.ShowDialog(this) != DialogResult.OK) return false;
                    saveTo = dlg.FileName;
                    return true;
                }
            case "pdfPrint":
                string res = await web.CoreWebView2.CallDevToolsProtocolMethodAsync("Page.printToPDF",
                    "{\"printBackground\":true,\"preferCSSPageSize\":true,\"marginTop\":0,\"marginBottom\":0,\"marginLeft\":0,\"marginRight\":0}");
                File.WriteAllBytes(saveTo, Convert.FromBase64String((string)json.Deserialize<Dictionary<string, object>>(res)["data"]));
                return null;
            case "showSaved":
                Process.Start("explorer.exe", "/select,\"" + saveTo + "\"");
                return null;

            case "look":
                Look((bool)a[0], (string)a[1]);
                File.WriteAllText(Path.Combine(state, "izgled.txt"), ((bool)a[0] ? "1" : "0") + (string)a[1]);
                return null;
            case "title":
                Text = (string)a[0];
                return null;
            case "fullscreen":
                Fullscreen();
                return null;
            case "close":
                closing.TrySetResult((bool)a[0]);
                return null;
        }
        throw new ArgumentException(method);
    }

    // Every path that comes from the page stays inside the Sveske folder.
    string At(object relative)
    {
        string p = Path.GetFullPath(Path.Combine(root, (string)relative));
        if (!p.StartsWith(root + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
            throw new UnauthorizedAccessException((string)relative);
        return p;
    }

    // OneDrive or antivirus may hold a file for a moment.
    static string Read(string path)
    {
        for (int tries = 0; ; tries++)
        {
            try
            {
                using (var f = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
                using (var r = new StreamReader(f, Encoding.UTF8))
                    return r.ReadToEnd();
            }
            catch (IOException)
            {
                if (tries == 20) throw;
                Thread.Sleep(50);
            }
        }
    }

    // Write aside, then swap in one step: a crash mid-write can never leave half a page.
    static void Save(string path, byte[] data)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path));
        string tmp = path + ".tmp";
        File.WriteAllBytes(tmp, data);
        for (int tries = 0; !MoveFileEx(tmp, path, 1 | 8); tries++)
        {
            if (tries == 20) throw new IOException(new System.ComponentModel.Win32Exception().Message);
            Thread.Sleep(50);
        }
    }

    async Task<object> PdfPageToImage(int index, uint width, string target)
    {
        using (var page = pdf.GetPage((uint)index))
        using (var stream = new InMemoryRandomAccessStream())
        {
            var render = new TaskCompletionSource<bool>();
            page.RenderToStreamAsync(stream, new PdfPageRenderOptions { DestinationWidth = width }).Completed =
                (op, status) => { if (status == AsyncStatus.Completed) render.SetResult(true); else render.SetException(op.ErrorCode); };
            await render.Task;
            var reader = new DataReader(stream.GetInputStreamAt(0));
            var bytes = new byte[await Wait(reader.LoadAsync((uint)stream.Size))];
            reader.ReadBytes(bytes);
            string ext = ".png";
            if (bytes.Length > 1200000) // scanned pages are huge as PNG
            {
                using (var small = new MemoryStream())
                using (var img = Image.FromStream(new MemoryStream(bytes)))
                using (var q = new EncoderParameters(1))
                {
                    q.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 88L);
                    img.Save(small, ImageCodecInfo.GetImageEncoders().First(c => c.MimeType == "image/jpeg"), q);
                    bytes = small.ToArray();
                }
                ext = ".jpg";
            }
            Save(At(target + ext), bytes);
            return new { w = page.Size.Width, h = page.Size.Height, ext = ext };
        }
    }

    // The stock WinRT awaiter needs the Windows SDK to compile; this does not.
    static Task<T> Wait<T>(IAsyncOperation<T> operation)
    {
        var t = new TaskCompletionSource<T>();
        operation.Completed = (op, status) =>
        {
            if (status == AsyncStatus.Completed) t.SetResult(op.GetResults());
            else t.SetException(op.ErrorCode ?? new OperationCanceledException());
        };
        return t.Task;
    }

    void Look(bool dark, string hex)
    {
        Color c = ColorTranslator.FromHtml(hex);
        BackColor = c;
        web.DefaultBackgroundColor = c;
        int on = dark ? 1 : 0, rgb = c.R | c.G << 8 | c.B << 16;
        DwmSetWindowAttribute(Handle, 20, ref on, 4);
        DwmSetWindowAttribute(Handle, 35, ref rgb, 4);
    }

    void Fullscreen()
    {
        bool enter = FormBorderStyle != FormBorderStyle.None;
        if (enter) before = WindowState;
        WindowState = FormWindowState.Normal;
        FormBorderStyle = enter ? FormBorderStyle.None : FormBorderStyle.Sizable;
        WindowState = enter ? FormWindowState.Maximized : before;
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        base.OnFormClosing(e);
        // Cancelling during shutdown would block Windows itself; autosave is at most half a second behind.
        if (done || web.CoreWebView2 == null || e.CloseReason == CloseReason.WindowsShutDown) return;
        e.Cancel = true;
        if (closing == null) SaveAndClose();
    }

    async void SaveAndClose()
    {
        closing = new TaskCompletionSource<bool>();
        web.CoreWebView2.PostWebMessageAsJson("{\"close\":true}");
        bool saved = await Task.WhenAny(closing.Task, Task.Delay(5000)) == closing.Task && closing.Task.Result;
        done = saved || MessageBox.Show(this, "Poslednje izmene nisu sačuvane. Zatvoriti ipak?", "Sveska",
            MessageBoxButtons.YesNo, MessageBoxIcon.Warning) == DialogResult.Yes;
        closing = null;
        if (done) Close();
    }
}

using System.Diagnostics;
using System.IO.Compression;
using System.Reflection;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Audiator;

internal static class Program
{
    [STAThread]
    static void Main()
    {
        ApplicationConfiguration.Initialize();
        var data = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Audiator");
        var runtime = Directory.CreateTempSubdirectory("Audiator-");
        using var server = new Process();
        using var window = new Form {
            Text = "Audiator", Width = 1240, Height = 800, MinimumSize = new Size(850, 520),
            StartPosition = FormStartPosition.CenterScreen
        };
        var view = new WebView2 { Dock = DockStyle.Fill };
        window.Controls.Add(view);
        bool started = false;
        window.Shown += async (_, _) => {
            try {
                Directory.CreateDirectory(data);
                await Task.Run(() => {
                    using var zip = Assembly.GetExecutingAssembly().GetManifestResourceStream("Audiator.Runtime")
                        ?? throw new InvalidDataException("Missing Audiator runtime");
                    ZipFile.ExtractToDirectory(zip, runtime.FullName);
                });
                if (window.IsDisposed) return;
                server.StartInfo = new ProcessStartInfo(Path.Combine(runtime.FullName, "node.exe"), "index.js") {
                    WorkingDirectory = runtime.FullName, UseShellExecute = false,
                    RedirectStandardOutput = true, CreateNoWindow = true
                };
                server.StartInfo.Environment["AUDIATOR_DESKTOP"] = "1";
                server.StartInfo.Environment["AUDIATOR_DATA_DIR"] = data;
                started = server.Start();
                var line = await server.StandardOutput.ReadLineAsync().WaitAsync(TimeSpan.FromSeconds(30));
                if (!Uri.TryCreate(line, UriKind.Absolute, out var url) || url.Scheme != "http" || url.Host != "127.0.0.1")
                    throw new InvalidOperationException("Audiator's local service could not start.");
                var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(data, "WebView2"));
                await view.EnsureCoreWebView2Async(env);
                view.CoreWebView2.Settings.AreHostObjectsAllowed = false;
                view.CoreWebView2.Settings.IsWebMessageEnabled = false;
                view.CoreWebView2.NewWindowRequested += (_, e) => {
                    e.Handled = true;
                    if (e.IsUserInitiated && Uri.TryCreate(e.Uri, UriKind.Absolute, out var search) &&
                        search.Scheme == "https" && search.Host == "www.google.com" && search.AbsolutePath == "/search")
                        Process.Start(new ProcessStartInfo(search.AbsoluteUri) { UseShellExecute = true });
                };
                view.CoreWebView2.NavigationStarting += (_, e) => {
                    if (!e.Uri.StartsWith(url.AbsoluteUri, StringComparison.Ordinal) &&
                        !e.Uri.StartsWith("blob:" + url.AbsoluteUri, StringComparison.Ordinal)) e.Cancel = true;
                };
                view.Source = url;
            } catch (Exception error) {
                MessageBox.Show(error.Message, "Audiator startup error");
                window.Close();
            }
        };
        try { Application.Run(window); }
        finally {
            if (started && !server.HasExited) {
                server.Kill(entireProcessTree: true);
                server.WaitForExit();
            }
            try { runtime.Delete(true); } catch (IOException) { }
        }
    }
}

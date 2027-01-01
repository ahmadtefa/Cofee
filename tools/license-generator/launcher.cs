// مولّد مفاتيح المطعم — المشغّل اللي بيتفتح بالدبل كليك.
//
// ليه exe مش bat؟ لأن الـbat بيتأثر بالترميز (BOM، CRLF، حروف عربي في أسطر cmd)
// وطلع عند العميل بأخطاء «'1' is not recognized». الملف ده مش بيتأثر بترميز ولا
// بمسافات في المسار، وبيفتح صفحة المولّد في المتصفح لوحده.
//
// اللي بيعمله: يشغّل node.exe اللي جانبه على cofee-license.mjs gui، يقرا سطر
// KAYAN-GUI-URL من مخرجاته، يفتح المتصفح على العنوان ده، ويفضل شغّال لحد ما
// المولّد يقفل. لو node مش موجود أو المولّد وقع، بيقول للمشغّل بالعربي بدل ما
// يقفل في هدوء.
using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Threading;
using System.Windows.Forms;

static class Launcher
{
    const string Title = "مولّد مفاتيح المطعم";

    static string LogPath
    {
        get { return Path.Combine(Path.GetTempPath(), "cofee-license-launcher.log"); }
    }

    /// في الاختبار الآلي مفيش حد يدوس «موافق»، فبنمنع أي رسالة وتفضل النتيجة في السجل.
    static bool Quiet
    {
        get { return Environment.GetEnvironmentVariable("COFEE_LAUNCHER_NO_UI") == "1"; }
    }

    static void Fail(string message)
    {
        Log("FAILED: " + message.Replace("\n", " | "));
        if (!Quiet) MessageBox.Show(message, Title, MessageBoxButtons.OK, MessageBoxIcon.Error);
    }

    static void Log(string line)
    {
        try { File.AppendAllText(LogPath, line + Environment.NewLine, new UTF8Encoding(false)); }
        catch { /* السجل للمساعدة بس، ومش بيمنع التشغيل */ }
    }

    [STAThread]
    static int Main(string[] args)
    {
        string baseDir = Path.GetDirectoryName(Application.ExecutablePath);
        try { if (File.Exists(LogPath)) File.Delete(LogPath); }
        catch { }
        Log("launcher start " + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"));
        Log("folder: " + baseDir);

        string node = Path.Combine(baseDir, "node.exe");
        string script = Path.Combine(baseDir, "cofee-license.mjs");
        string kayan = Path.Combine(baseDir, "kayan-license.mjs");

        if (!File.Exists(node))
        {
            Log("ERROR node.exe missing in " + baseDir);
            Fail("مش لاقي node.exe جانب المولّد.\n\nفك الضغط كله في مجلد واحد وخلي الـexe وnode.exe وملفات .mjs مع بعض، وبعدين افتح الـexe تاني.");
            return 2;
        }
        if (!File.Exists(script) || !File.Exists(kayan))
        {
            Log("ERROR generator scripts missing in " + baseDir);
            Fail("ملفات المولّد ناقصة (cofee-license.mjs / kayan-license.mjs).\n\nفك الضغط تاني في مجلد جديد، ومتشغّلش الـexe من جوه الـzip نفسه.");
            return 3;
        }

        var psi = new ProcessStartInfo(node, "\"" + script + "\" gui");
        psi.WorkingDirectory = baseDir;
        psi.UseShellExecute = false;
        psi.CreateNoWindow = true;
        psi.RedirectStandardOutput = true;
        psi.RedirectStandardError = true;
        psi.StandardOutputEncoding = Encoding.UTF8;
        psi.StandardErrorEncoding = Encoding.UTF8;

        var urlSeen = new ManualResetEvent(false);
        var stderr = new StringBuilder();
        string url = null;

        var p = new Process();
        p.StartInfo = psi;
        p.OutputDataReceived += delegate(object s, DataReceivedEventArgs e)
        {
            if (e.Data == null) return;
            Log("out: " + e.Data);
            const string marker = "KAYAN-GUI-URL=";
            int i = e.Data.IndexOf(marker, StringComparison.Ordinal);
            if (i >= 0 && url == null)
            {
                url = e.Data.Substring(i + marker.Length).Trim();
                try
                {
                    Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
                    Log("browser opened: " + url);
                }
                catch (Exception ex)
                {
                    // حتى لو المتصفح ما فتحش، العنوان في السجل والمشغّل يقدر يفتحه بنفسه
                    Log("browser open failed: " + ex.Message);
                }
                urlSeen.Set();
            }
        };
        p.ErrorDataReceived += delegate(object s, DataReceivedEventArgs e)
        {
            if (e.Data == null) return;
            Log("err: " + e.Data);
            stderr.AppendLine(e.Data);
        };

        try
        {
            p.Start();
        }
        catch (Exception ex)
        {
            Log("ERROR could not start node: " + ex.Message);
            Fail("مش قادر أشغّل المولّد:\n" + ex.Message);
            return 4;
        }
        p.BeginOutputReadLine();
        p.BeginErrorReadLine();

        if (!urlSeen.WaitOne(45000))
        {
            Log("ERROR no GUI url within 45s");
            string tail = stderr.ToString();
            if (tail.Length > 900) tail = tail.Substring(tail.Length - 900);
            Fail("المولّد ماشتغلش في ٤٥ ثانية.\n\nآخر اللي قاله:\n" + (tail.Length == 0 ? "(مفيش رسالة)" : tail) +
                "\n\nالسجل كامل في:\n" + LogPath);
            try { p.Kill(); } catch { }
            return 5;
        }

        p.WaitForExit();
        Log("node exited with " + p.ExitCode);
        return p.ExitCode;
    }
}

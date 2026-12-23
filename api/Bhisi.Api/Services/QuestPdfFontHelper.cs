using System;
using System.IO;
using QuestPDF.Drawing;
using QuestPDF.Fluent;
using QuestPDF.Infrastructure;

namespace Bhisi.Api.Services
{
    /// <summary>
    /// Thread-safe one-time QuestPDF Community License and Devanagari Marathi font initializer.
    /// Prefers bundled open-source Noto Sans Devanagari TTF (OFL), falling back cleanly to Mangal / Nirmala UI.
    /// </summary>
    public static class QuestPdfFontHelper
    {
        private static readonly object InitLock = new();
        private static bool _initialized;

        public static string DevanagariFontFamily { get; private set; } = "Mangal";
        public static string LatinFallbackFontFamily { get; private set; } = "Segoe UI";

        public static void EnsureInitialized()
        {
            if (_initialized) return;

            lock (InitLock)
            {
                if (_initialized) return;

                QuestPDF.Settings.License = LicenseType.Community;

                string[] searchDirs =
                {
                    Path.Combine(AppContext.BaseDirectory, "Fonts"),
                    Path.Combine(Directory.GetCurrentDirectory(), "Fonts")
                };

                bool registeredNoto = false;
                bool registeredMangal = false;

                foreach (var dir in searchDirs)
                {
                    if (!Directory.Exists(dir)) continue;

                    string notoVf = Path.Combine(dir, "NotoSansDevanagari-VF.ttf");
                    string notoReg = Path.Combine(dir, "NotoSansDevanagari-Regular.ttf");
                    string notoBold = Path.Combine(dir, "NotoSansDevanagari-Bold.ttf");
                    if (File.Exists(notoReg))
                    {
                        using (var fs = File.OpenRead(notoReg)) FontManager.RegisterFont(fs);
                        if (File.Exists(notoBold))
                        {
                            using var fsB = File.OpenRead(notoBold);
                            FontManager.RegisterFont(fsB);
                        }
                        registeredNoto = true;
                        break;
                    }
                    if (File.Exists(notoVf))
                    {
                        using (var fs = File.OpenRead(notoVf)) FontManager.RegisterFont(fs);
                        registeredNoto = true;
                        break;
                    }

                    string mangalReg = Path.Combine(dir, "mangal.ttf");
                    string mangalBold = Path.Combine(dir, "mangalb.ttf");
                    if (File.Exists(mangalReg))
                    {
                        using (var fs = File.OpenRead(mangalReg)) FontManager.RegisterFont(fs);
                        if (File.Exists(mangalBold))
                        {
                            using var fsB = File.OpenRead(mangalBold);
                            FontManager.RegisterFont(fsB);
                        }
                        registeredMangal = true;
                        break;
                    }
                }

                if (!registeredNoto && !registeredMangal)
                {
                    string winFonts = Path.Combine(
                        Environment.GetFolderPath(Environment.SpecialFolder.Windows), "Fonts");
                    string winMangal = Path.Combine(winFonts, "mangal.ttf");
                    string winMangalB = Path.Combine(winFonts, "mangalb.ttf");
                    if (File.Exists(winMangal))
                    {
                        using var fs = File.OpenRead(winMangal);
                        FontManager.RegisterFont(fs);
                        if (File.Exists(winMangalB))
                        {
                            using var fsB = File.OpenRead(winMangalB);
                            FontManager.RegisterFont(fsB);
                        }
                        registeredMangal = true;
                    }
                }

                // Register Segoe UI if present so ₹ (U+20B9) and Latin digits render sharply everywhere
                string sysFonts = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.Windows), "Fonts");
                string segoeReg = Path.Combine(sysFonts, "segoeui.ttf");
                string segoeBold = Path.Combine(sysFonts, "segoeuib.ttf");
                if (File.Exists(segoeReg))
                {
                    using var fs = File.OpenRead(segoeReg);
                    FontManager.RegisterFont(fs);
                    if (File.Exists(segoeBold))
                    {
                        using var fsB = File.OpenRead(segoeBold);
                        FontManager.RegisterFont(fsB);
                    }
                    LatinFallbackFontFamily = "Segoe UI";
                }
                else
                {
                    LatinFallbackFontFamily = "Arial";
                }

                DevanagariFontFamily = registeredNoto
                    ? "Noto Sans Devanagari"
                    : (registeredMangal ? "Mangal" : LatinFallbackFontFamily);

                _initialized = true;
            }
        }

        public static TextStyle DefaultStyle(float fontSize)
        {
            return TextStyle.Default
                .FontFamily(DevanagariFontFamily)
                .FontSize(fontSize)
                .FontColor("#000000")
                .Fallback(f => f.FontFamily(LatinFallbackFontFamily));
        }

        public static TextStyle NumericStyle(float fontSize)
        {
            return TextStyle.Default
                .FontFamily(LatinFallbackFontFamily)
                .FontSize(fontSize)
                .FontColor("#000000")
                .Fallback(f => f.FontFamily(DevanagariFontFamily));
        }
    }
}

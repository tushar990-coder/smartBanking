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
                // QuestPDF 2026.9.0+ throws on missing emoji/dingbat glyphs inside user narrations (e.g. ✍️, ✅, ⚠️).
                QuestPDF.Settings.ThrowOnMissingTextGlyphs = false;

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

        /// <summary>
        /// Strips unsupported emoji, dingbat, and variation-selector codepoints so PDFs never crash
        /// or show blank boxes, while strictly preserving Devanagari, ZWJ/ZWNJ, ₹, Latin, and digits.
        /// </summary>
        public static string SanitizePdfText(string? text)
        {
            if (string.IsNullOrEmpty(text)) return string.Empty;

            var sb = new System.Text.StringBuilder(text.Length);
            bool lastWasSpace = false;

            foreach (char c in text)
            {
                if (char.IsSurrogate(c) ||
                    (c >= '\u2300' && c <= '\u23FF') ||
                    (c >= '\u2600' && c <= '\u27BF') ||
                    (c >= '\u2B00' && c <= '\u2BFF') ||
                    (c >= '\uFE00' && c <= '\uFE0F'))
                {
                    continue;
                }

                if (c == ' ' || c == '\t')
                {
                    if (!lastWasSpace && sb.Length > 0)
                    {
                        sb.Append(' ');
                        lastWasSpace = true;
                    }
                    continue;
                }

                sb.Append(c);
                lastWasSpace = false;
            }

            return sb.ToString().Trim();
        }

        public static TextStyle DefaultStyle(float fontSize)
        {
            return TextStyle.Default
                .FontFamily(DevanagariFontFamily)
                .FontSize(fontSize)
                .LineHeight(1.12f)
                .FontColor("#000000")
                .Fallback(f => f.FontFamily(LatinFallbackFontFamily));
        }

        public static TextStyle NumericStyle(float fontSize)
        {
            return TextStyle.Default
                .FontFamily(LatinFallbackFontFamily)
                .FontSize(fontSize)
                .LineHeight(1.08f)
                .FontColor("#000000")
                .Fallback(f => f.FontFamily(DevanagariFontFamily));
        }
    }
}

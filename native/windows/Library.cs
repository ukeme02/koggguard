using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Windows.Media.Imaging;

namespace Koggguard
{
    internal sealed class Entry
    {
        internal const int MaxChars = 1000000;
        internal const int MaxPng = 6 * 1024 * 1024;
        internal static long Now { get { return DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(); } }
        internal string Title = "", Body = "";
        internal long Updated = Now;
        internal byte[] Png;
        public bool IsImage { get { return Png != null; } }
        public string Category { get { return IsImage ? "Screenshot" : "Draft"; } }
        public string Name
        {
            get
            {
                if (!String.IsNullOrWhiteSpace(Title)) return Title;
                if (IsImage) return "Untitled screenshot";
                var line = Snippet.Split('\n', '\r')[0];
                return line.Length > 0 ? line : "Untitled draft";
            }
        }
        public string Snippet { get { return Body.Substring(0, Math.Min(120, Body.Length)).Trim(); } }
        public string Detail
        {
            get
            {
                var local = DateTimeOffset.FromUnixTimeMilliseconds(Updated).LocalDateTime;
                return Category + "   ·   " + local.ToString(local.Date == DateTime.Today ? "HH:mm" : "d MMM yyyy");
            }
        }
        public bool Matches(string keyword)
        {
            return Title.IndexOf(keyword, StringComparison.OrdinalIgnoreCase) >= 0 ||
                   Body.IndexOf(keyword, StringComparison.OrdinalIgnoreCase) >= 0;
        }
    }

    internal static class Screenshots
    {
        internal static byte[] Encode(BitmapSource image)
        {
            if (image == null || (long)image.PixelWidth * image.PixelHeight > 24000000)
                throw new InvalidDataException("Choose a screenshot smaller than 24 megapixels.");
            var writer = new PngBitmapEncoder();
            writer.Frames.Add(BitmapFrame.Create(image));
            using (var stream = new MemoryStream())
            {
                writer.Save(stream);
                if (stream.Length > Entry.MaxPng) throw new InvalidDataException("Choose an image under 6 MiB as PNG.");
                return stream.ToArray();
            }
        }
        internal static BitmapSource Decode(byte[] data)
        {
            using (var stream = new MemoryStream(data))
            {
                var png = new PngBitmapDecoder(stream, BitmapCreateOptions.PreservePixelFormat, BitmapCacheOption.OnLoad);
                var image = png.Frames[0];
                image.Freeze();
                return image;
            }
        }
    }

    internal static class Files
    {
        // Never truncate a good library if a disk write or encryption fails.
        internal static void AtomicWrite(string path, byte[] data)
        {
            string scratch = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
            bool created = false;
            try
            {
                using (var output = new FileStream(scratch, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                {
                    created = true;
                    output.Write(data, 0, data.Length);
                    output.Flush(true);
                }
                if (File.Exists(path)) File.Replace(scratch, path, null);
                else File.Move(scratch, path);
                created = false;
            }
            finally
            {
                if (created) try { File.Delete(scratch); } catch (IOException) { }
            }
        }
    }

    // One local library, encrypted for the current Windows profile. Replacement
    // commits happen on the UI thread after validation, before changing the view.
    internal sealed class Library : IDisposable
    {
        const int MaxCount = 1000, MaxBytes = 32 * 1024 * 1024;
        const string Magic = "koggguard/windows/1";
        static readonly UTF8Encoding Strict = new UTF8Encoding(false, true);
        readonly string path;
        readonly FileStream lease;
        internal List<Entry> Items { get; private set; }

        internal Library(string root)
        {
            Directory.CreateDirectory(root);
            lease = new FileStream(Path.Combine(root, "library.lock"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
            path = Path.Combine(root, "library.dat");
            try { Items = File.Exists(path) ? Load() : new List<Entry>(); }
            catch { lease.Dispose(); throw; }
        }

        List<Entry> Load()
        {
            if (new FileInfo(path).Length > MaxBytes + 1024 * 1024) throw new InvalidDataException();
            var raw = ProtectedData.Unprotect(File.ReadAllBytes(path), null, DataProtectionScope.CurrentUser);
            try
            {
                using (var input = new BinaryReader(new MemoryStream(raw), Strict))
                {
                    if (input.ReadString() != Magic) throw new InvalidDataException();
                    int n = input.ReadInt32();
                    if (n < 0 || n > MaxCount) throw new InvalidDataException();
                    var list = new List<Entry>();
                    for (int i = 0; i < n; i++)
                    {
                        var item = new Entry { Updated = input.ReadInt64(), Title = input.ReadString(), Body = input.ReadString() };
                        int len = input.ReadInt32();
                        if (len < 0 || len > Entry.MaxPng) throw new InvalidDataException();
                        if (len > 0)
                        {
                            item.Png = input.ReadBytes(len);
                            if (item.Png.Length != len) throw new EndOfStreamException();
                        }
                        list.Add(item);
                    }
                    if (input.BaseStream.Position != raw.Length) throw new InvalidDataException();
                    return list;
                }
            }
            finally { Array.Clear(raw, 0, raw.Length); }
        }

        internal void Commit(IEnumerable<Entry> entries)
        {
            var list = entries.OrderByDescending(e => e.Updated).ToList();
            if (list.Count > MaxCount) throw new InvalidDataException("The library holds up to 1,000 items. Remove items and try again.");
            using (var stream = new MemoryStream())
            using (var output = new BinaryWriter(stream, Strict))
            {
                try
                {
                    output.Write(Magic);
                    output.Write(list.Count);
                    foreach (var e in list)
                    {
                        if (e.Title.Length > 140 || e.Body.Length > Entry.MaxChars || e.Body.Contains('\0') ||
                            (e.IsImage && e.Png.Length > Entry.MaxPng) || (!e.IsImage && String.IsNullOrWhiteSpace(e.Body)))
                            throw new InvalidDataException("Use a title of up to 140 characters and a draft of up to one million characters.");
                        output.Write(e.Updated);
                        output.Write(e.Title);
                        output.Write(e.Body);
                        output.Write(e.IsImage ? e.Png.Length : 0);
                        if (e.IsImage) output.Write(e.Png);
                        if (stream.Length > MaxBytes) throw new InvalidDataException("The library has a 32 MiB limit. Remove items and try again.");
                    }
                    output.Flush();
                    var raw = stream.ToArray();
                    try { Files.AtomicWrite(path, ProtectedData.Protect(raw, null, DataProtectionScope.CurrentUser)); }
                    finally { Array.Clear(raw, 0, raw.Length); }
                }
                finally { Array.Clear(stream.GetBuffer(), 0, (int)stream.Length); }
            }
            Items = list;
        }

        public void Dispose() { lease.Dispose(); }
    }
}

using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;

namespace Koggguard
{
    internal static class Tests
    {
        const string Password = "sample-interop-2026";
        const string Example = "Windows test\r\nRésumé · 你好 · 🐦";
        static readonly string Out = Path.GetDirectoryName(AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\'));
        static void Assert(bool pass, string detail)
        {
            if (!pass) throw new Exception("Failed " + detail);
            Console.WriteLine("  Pass   " + detail);
        }
        static void Reject(Action act, string detail)
        {
            try { act(); } catch (InvalidDataException) { Assert(true, detail); return; }
            throw new Exception("Unexpected acceptance of " + detail);
        }
        [STAThread]
        public static int Main()
        {
            try
            {
                var entries = new List<Entry> {
                    new Entry { Body=Example, Title="Private title", Updated=1711111111400 },
                    new Entry { Body="A new paragraph", Updated=1711111111500 }
                };
                var png = Screenshots.Encode(BitmapSource.Create(1, 1, 96, 96, PixelFormats.Bgra32, null, new byte[]{0, 100, 0, 255}, 4));
                entries.Add(new Entry { Png=png, Title="Screenshot", Body="Private caption", Updated=1711111111300 });
                var file = Path.Combine(Out, "windows-test.koggguard");
                var exported = Transfer.Export(entries, Password);
                Files.AtomicWrite(file, exported);
                var decoded = Transfer.Read(file, Password);
                Assert(decoded.Incoming.Count == 2 && decoded.Incoming[0].Body == Example, "text round trip including Unicode and CRLF, screenshot excluded");
                Assert(decoded.SelectNew(entries).Count == 0 && decoded.Duplicates == 2, "duplicate texts skipped");
                Assert(decoded.SelectNew(new [] {new Entry {Body=Example.Replace("\r\n","\n")}}).Count == 1, "LF and CRLF match");
                Reject(delegate { Transfer.Read(file, "wrong passphrase"); }, "incorrect passphrase");
                Reject(delegate { Transfer.Export(entries, "short"); }, "short export passphrase");
                var work = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "isolated-" + Guid.NewGuid().ToString("N"));
                Directory.CreateDirectory(work);
                try
                {
                    var badPath = Path.Combine(work, "wrong-tag.koggguard");
                    var json = new JavaScriptSerializer();
                    var box = (Dictionary<string, object>)json.DeserializeObject(Encoding.UTF8.GetString(exported));
                    var cipher = Convert.FromBase64String((string)box["ciphertext"]);
                    cipher[cipher.Length-1] ^= 1;
                    box["ciphertext"] = Convert.ToBase64String(cipher);
                    File.WriteAllText(badPath, json.Serialize(box));
                    Reject(delegate { Transfer.Read(badPath, Password); }, "damaged auth tag");
                    var fresh = Transfer.Export(entries, Password);
                    Assert(!fresh.SequenceEqual(exported), "fresh random salt and IV");
                    string shared = Path.Combine(Out, "interop.koggguard");
                    if (File.Exists(shared))
                    {
                        var other = Transfer.Read(shared, Password);
                        Assert(other.Incoming.Count == 3 && other.Incoming[2].Body == "Offline clip: café 🌍\nSecond line.", "browser captures and text clip imported");
                        var combined = entries.Concat(other.SelectNew(entries)).ToList();
                        Files.AtomicWrite(badPath, Transfer.Export(combined, Password));
                        Assert(Transfer.Read(badPath, Password).SelectNew(combined).Count == 0, "merged text file imports without repeated entries");
                    }
                    string android = Path.Combine(Out, "android-test.koggguard");
                    if (File.Exists(android))
                    {
                        var other = Transfer.Read(android, Password);
                        Assert(other.Incoming.Count == 2 && other.Incoming[0].Body == "Android test • Lagos 🌍\nSecond line" &&
                            other.Incoming[1].Body == "  More from Android\n", "Android text preserves Unicode and whitespace");
                    }
                    var libraryPath = Path.Combine(work, "library.dat");
                    using (var db = new Library(work))
                    {
                        db.Commit(entries);
                        Assert(db.Items[0].Body == "A new paragraph" && db.Items[1].Matches("rÉsumÉ"), "newest first and Unicode search");
                        bool refused = false;
                        try { using (var duplicate = new Library(work)) { } } catch (IOException) { refused = true; }
                        Assert(refused, "exclusive library lease");
                        Reject(delegate { db.Commit(new [] { new Entry {Body=new String('x',1000001)} }); }, "oversized draft");
                        Reject(delegate { db.Commit(Enumerable.Repeat(entries[0],1001)); }, "oversized library");
                        var local = File.ReadAllBytes(libraryPath);
                        Assert(!Encoding.UTF8.GetString(local).Contains(Example), "protected file excludes visible test text");
                    }
                    using (var db = new Library(work))
                    {
                        Assert(db.Items.Count == 3 && db.Items[1].Body == Example && Screenshots.Decode(db.Items[2].Png).PixelWidth == 1, "profile-encrypted library survives reload and failed writes");
                        db.Commit(db.Items.Where(e => !e.IsImage));
                    }
                    using (var db = new Library(work))
                    {
                        Assert(db.Items.Count == 2, "delete persists through restart");
#if UI
                        UiChecks.Run(db, Out);
#endif
                    }
                }
                finally
                {
                    // Only the ephemeral test fixture we created above.
                    foreach (var name in new [] {"wrong-tag.koggguard","library.lock","library.dat"})
                        File.Delete(Path.Combine(work, name));
                    Directory.Delete(work);
                }
                return 0;
            }
            catch (Exception ex) { Console.Error.WriteLine(ex); return 1; }
        }
    }
}

using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;

namespace Koggguard
{
    // Same encrypted envelope as the browser's Library. Transfers contain text
    // only, no titles, image data, paths, editor IDs or browsing metadata.
    internal static class Transfer
    {
        const int FileLimit = 12 * 1024 * 1024;
        const string Envelope = "typoguard-backup-v1";
        const string Format = "typoguard-v1";
        static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);

        static JavaScriptSerializer Json()
        {
            return new JavaScriptSerializer { MaxJsonLength = FileLimit, RecursionLimit = 16 };
        }

        internal static byte[] Export(IEnumerable<Entry> source, string passphrase)
        {
            if (passphrase.Trim().Length < 12) throw new InvalidDataException("Use a passphrase of at least 12 characters.");
            var clips = source.Where(e => !e.IsImage && !String.IsNullOrWhiteSpace(e.Body))
                .Select(e => new { kind = "text", value = e.Body, timestamp = e.Updated }).ToArray();
            if (clips.Length == 0) throw new InvalidDataException("Choose at least one text draft.");
            var payload = new { format = Format, created = Entry.Now, captures = new Dictionary<string, object>(), clips };
            var salt = new byte[16];
            var iv = new byte[12];
            using (var rng = RandomNumberGenerator.Create()) { rng.GetBytes(salt); rng.GetBytes(iv); }
            var json = Json();
            byte[] message = Utf8.GetBytes(json.Serialize(payload));
            try
            {
                var sealedText = Cng.Gcm(true, message, passphrase, salt, iv);
                var encoded = Utf8.GetBytes(json.Serialize(new {
                    format = Envelope, salt = Convert.ToBase64String(salt),
                    iv = Convert.ToBase64String(iv), ciphertext = Convert.ToBase64String(sealedText)
                }));
                if (encoded.Length > FileLimit) throw new InvalidDataException("The file exceeds 12 MiB. Choose fewer drafts.");
                return encoded;
            }
            finally { Array.Clear(message, 0, message.Length); }
        }

        internal static ImportPlan Read(string path, string passphrase)
        {
            byte[] file;
            using (var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read))
            using (var reader = new BinaryReader(stream))
            {
                if (stream.Length == 0 || stream.Length > FileLimit)
                    throw new InvalidDataException("Choose an encrypted file up to 12 MiB.");
                file = reader.ReadBytes((int)stream.Length);
            }
            byte[] plain = null;
            try
            {
                var json = Json();
                var box = (Dictionary<string, object>)json.DeserializeObject(Utf8.GetString(file));
                if ((string)box["format"] != Envelope) throw new FormatException();
                var salt = Convert.FromBase64String((string)box["salt"]);
                var iv = Convert.FromBase64String((string)box["iv"]);
                var cipher = Convert.FromBase64String((string)box["ciphertext"]);
                if (salt.Length != 16 || iv.Length != 12 || cipher.Length <= 16) throw new FormatException();
                plain = Cng.Gcm(false, cipher, passphrase, salt, iv);
                var data = (Dictionary<string, object>)json.DeserializeObject(Utf8.GetString(plain));
                if ((string)data["format"] != Format) throw new FormatException();
                var plan = new ImportPlan();
                foreach (var history in ((Dictionary<string, object>)data["captures"]).Values)
                    foreach (var item in (object[])history)
                        plan.Add((Dictionary<string,object>)item, "text");
                foreach (var item in (object[])data["clips"])
                {
                    var clip = (Dictionary<string,object>)item;
                    if ((string)clip["kind"] == "text") plan.Add(clip, "value");
                    else plan.NonText++;
                }
                return plan;
            }
            catch (Exception)
            {
                throw new InvalidDataException("Check the passphrase and choose an intact encrypted koggguard file.");
            }
            finally { if (plain != null) Array.Clear(plain, 0, plain.Length); }
        }
    }

    internal sealed class ImportPlan
    {
        internal readonly List<Entry> Incoming = new List<Entry>();
        internal int NonText, Skipped, Duplicates;

        internal void Add(Dictionary<string, object> clip, string key)
        {
            string text = clip[key] as string;
            if (String.IsNullOrWhiteSpace(text) || text.Length > Entry.MaxChars || text.Contains('\0'))
            {
                Skipped++;
                return;
            }
            var t = clip["timestamp"];
            if (!(t is int || t is long)) throw new FormatException();
            long stamp = Convert.ToInt64(t);
            if (stamp < 0 || stamp > 253402300799999L) throw new FormatException();
            Incoming.Add(new Entry { Body = text, Updated = stamp });
        }

        // Comparison only. Preserve the exact incoming characters in the editor.
        static string Canonical(string s) { return s.Replace("\r\n", "\n"); }
        internal List<Entry> SelectNew(IEnumerable<Entry> existing)
        {
            var seen = new HashSet<string>(existing.Where(e => !e.IsImage).Select(e => Canonical(e.Body)), StringComparer.Ordinal);
            var items = Incoming.OrderByDescending(e => e.Updated).Where(e => seen.Add(Canonical(e.Body))).ToList();
            Duplicates = Incoming.Count - items.Count;
            return items;
        }
    }

    // .NET Framework lacks AesGcm. Use the system CNG provider for both
    // PBKDF2-HMAC-SHA256 and authenticated AES-256-GCM, in one-shot mode.
    internal static class Cng
    {
        const int Hmac = 0x00000008;
        [StructLayout(LayoutKind.Sequential)]
        struct AuthInfo
        {
            internal int Size, Version;
            internal IntPtr Nonce;
            internal int NonceSize;
            internal IntPtr Aad;
            internal int AadSize;
            internal IntPtr Tag;
            internal int TagSize;
            internal IntPtr MacContext;
            internal int MacSize, AadProcessed;
            internal long DataProcessed;
            internal int Flags;
        }
        [DllImport("bcrypt.dll", CharSet=CharSet.Unicode)]
        static extern int BCryptOpenAlgorithmProvider(out IntPtr h, string alg, string provider, int flags);
        [DllImport("bcrypt.dll", CharSet=CharSet.Unicode)]
        static extern int BCryptSetProperty(IntPtr h, string property, byte[] value, int size, int flags);
        [DllImport("bcrypt.dll")]
        static extern int BCryptDeriveKeyPBKDF2(IntPtr h, byte[] pwd, int np, byte[] salt, int ns, ulong count, [Out] byte[] key, int nk, int flags);
        [DllImport("bcrypt.dll")]
        static extern int BCryptGenerateSymmetricKey(IntPtr h, out IntPtr key, IntPtr buffer, int nb, byte[] data, int nd, int flags);
        [DllImport("bcrypt.dll")]
        static extern int BCryptEncrypt(IntPtr k, byte[] data, int len, ref AuthInfo info, IntPtr iv, int niv, [Out] byte[] output, int capacity, out int written, int flags);
        [DllImport("bcrypt.dll")]
        static extern int BCryptDecrypt(IntPtr k, byte[] data, int len, ref AuthInfo info, IntPtr iv, int niv, [Out] byte[] output, int capacity, out int written, int flags);
        [DllImport("bcrypt.dll")]
        static extern int BCryptDestroyKey(IntPtr k);
        [DllImport("bcrypt.dll")]
        static extern int BCryptCloseAlgorithmProvider(IntPtr h, int flags);

        static void Check(int status) { if (status != 0) throw new CryptographicException(); }

        internal static byte[] Gcm(bool encrypt, byte[] data, string passphrase, byte[] salt, byte[] iv)
        {
            IntPtr hash = IntPtr.Zero, aes = IntPtr.Zero, key = IntPtr.Zero;
            byte[] password = new UTF8Encoding(false, true).GetBytes(passphrase);
            var secret = new byte[32];
            int size = encrypt ? data.Length : data.Length - 16;
            var output = new byte[encrypt ? size + 16 : size];
            GCHandle nonce = new GCHandle(), tag = new GCHandle();
            try
            {
                Check(BCryptOpenAlgorithmProvider(out hash, "SHA256", null, Hmac));
                Check(BCryptDeriveKeyPBKDF2(hash, password, password.Length, salt, salt.Length, 600000UL, secret, secret.Length, 0));
                Check(BCryptOpenAlgorithmProvider(out aes, "AES", null, 0));
                var mode = Encoding.Unicode.GetBytes("ChainingModeGCM\0");
                Check(BCryptSetProperty(aes, "ChainingMode", mode, mode.Length, 0));
                Check(BCryptGenerateSymmetricKey(aes, out key, IntPtr.Zero, 0, secret, secret.Length, 0));
                nonce = GCHandle.Alloc(iv, GCHandleType.Pinned);
                tag = GCHandle.Alloc(encrypt ? output : data, GCHandleType.Pinned);
                var info = new AuthInfo {
                    Size = Marshal.SizeOf(typeof(AuthInfo)), Version = 1,
                    Nonce = nonce.AddrOfPinnedObject(), NonceSize = iv.Length,
                    Tag = IntPtr.Add(tag.AddrOfPinnedObject(), size), TagSize = 16
                };
                int written;
                if (encrypt) Check(BCryptEncrypt(key, data, size, ref info, IntPtr.Zero, 0, output, size, out written, 0));
                else Check(BCryptDecrypt(key, data, size, ref info, IntPtr.Zero, 0, output, size, out written, 0));
                if (written != size) throw new CryptographicException();
                return output;
            }
            catch
            {
                Array.Clear(output, 0, output.Length);
                throw;
            }
            finally
            {
                if (nonce.IsAllocated) nonce.Free();
                if (tag.IsAllocated) tag.Free();
                if (key != IntPtr.Zero) BCryptDestroyKey(key);
                if (aes != IntPtr.Zero) BCryptCloseAlgorithmProvider(aes, 0);
                if (hash != IntPtr.Zero) BCryptCloseAlgorithmProvider(hash, 0);
                Array.Clear(password, 0, password.Length);
                Array.Clear(secret, 0, secret.Length);
            }
        }
    }
}

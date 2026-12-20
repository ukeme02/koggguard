package com.koggguard.android;

import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import javax.crypto.Cipher;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.PBEKeySpec;
import javax.crypto.spec.SecretKeySpec;

/** Interoperable with the browser extension's vault.js and library.js backups. */
final class Transfer {
    static final int MAX_FILE = 12 * 1024 * 1024;
    static final int MAX_CHARS = 128 * 1024;
    static final int MAX_ITEMS = 2000;
    static final int MAX_TOTAL = 3 * 1024 * 1024; // UTF-16 code units in the local library
    private static final String OUTER = "typoguard-backup-v1", INNER = "typoguard-v1";

    static final class Draft {
        final String text;
        final long time;
        final long id;

        Draft(long id, String text, long time) {
            this.id = id;
            this.text = text;
            this.time = time;
        }

        boolean matches(String query) {
            return text.toLowerCase(Locale.ROOT).contains(query.trim().toLowerCase(Locale.ROOT));
        }
    }

    static int size(List<Draft> drafts) {
        int total = 0;
        for (Draft d : drafts) total += d.text.length();
        return total;
    }

    static boolean valid(String value) {
        return value != null && value.length() <= MAX_CHARS && !value.trim().isEmpty();
    }

    /** Preview only. The caller must obtain confirmation before inserting additions. */
    static final class Plan {
        final List<Draft> additions = new ArrayList<>();
        int duplicates, nonText, invalid, overLimit;
        private final HashSet<String> known = new HashSet<>();
        private int used;

        Plan(List<Draft> existing) {
            used = size(existing);
            for (Draft d : existing) known.add(d.text);
        }

        private void accept(JSONObject item, boolean clip, int existingCount) {
            if (item == null) { invalid++; return; }
            if (clip && !"text".equals(item.opt("kind"))) { nonText++; return; }
            Object value = item.opt(clip ? "value" : "text");
            Object timestamp = item.opt("timestamp");
            if (!(value instanceof String) || !valid((String)value) || !(timestamp instanceof Number)) {
                invalid++;
                return;
            }
            long time = ((Number) timestamp).longValue();
            if (time < 0 || time > 253402300799999L) { invalid++; return; }
            String text = (String)value;
            if (known.contains(text)) { duplicates++; return; }
            if (existingCount + additions.size() >= MAX_ITEMS || used + text.length() > MAX_TOTAL) {
                overLimit++;
                return;
            }
            used += text.length();
            known.add(text);
            additions.add(new Draft(0, text, time));
        }
    }

    static Plan preview(JSONObject payload, List<Draft> existing) throws Exception {
        if (!INNER.equals(payload.opt("format"))) throw new IOException("Unknown backup version");
        Plan plan = new Plan(existing);
        JSONObject captures = payload.getJSONObject("captures");
        Iterator<String> names = captures.keys();
        while (names.hasNext()) {
            JSONArray versions = captures.getJSONArray(names.next());
            for (int i = 0; i < versions.length(); i++) {
                plan.accept(versions.optJSONObject(i), false, existing.size());
            }
        }
        JSONArray clips = payload.getJSONArray("clips");
        for (int i = 0; i < clips.length(); i++) {
            plan.accept(clips.optJSONObject(i), true, existing.size());
        }
        return plan;
    }

    static byte[] readBounded(InputStream in) throws IOException {
        ByteArrayOutputStream result = new ByteArrayOutputStream();
        byte[] block = new byte[8192];
        for (int n; (n = in.read(block)) != -1;) {
            if (result.size() + n > MAX_FILE) throw new IOException("File exceeds 12 MiB");
            result.write(block, 0, n);
        }
        return result.toByteArray();
    }

    private static byte[] crypt(int mode, char[] password, byte[] salt, byte[] iv, byte[] data)
            throws GeneralSecurityException {
        if (password.length == 0 || salt.length != 16 || iv.length != 12) {
            throw new GeneralSecurityException("Invalid backup settings");
        }
        PBEKeySpec spec = new PBEKeySpec(password, salt, 600000, 256);
        byte[] raw = null;
        try {
            raw = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).getEncoded();
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(mode, new SecretKeySpec(raw, "AES"), new GCMParameterSpec(128, iv));
            return cipher.doFinal(data);
        } finally {
            spec.clearPassword();
            if (raw != null) Arrays.fill(raw, (byte)0);
        }
    }

    static byte[] seal(List<Draft> selected, char[] password) throws Exception {
        if (new String(password).trim().length() < 12) throw new IOException("Use 12 characters");
        if (selected.isEmpty() || selected.size() > MAX_ITEMS || size(selected) > MAX_TOTAL) {
            throw new IOException("Invalid selection");
        }
        JSONArray clips = new JSONArray();
        for (Draft d : selected) {
            if (!valid(d.text)) throw new IOException("Invalid draft");
            clips.put(new JSONObject().put("kind", "text").put("value", d.text).put("timestamp", d.time));
        }
        JSONObject payload = new JSONObject().put("format", INNER)
                .put("created", System.currentTimeMillis()).put("captures", new JSONObject())
                .put("clips", clips);
        byte[] salt = new byte[16], iv = new byte[12];
        SecureRandom random = new SecureRandom();
        random.nextBytes(salt);
        random.nextBytes(iv);
        byte[] raw = payload.toString().getBytes(StandardCharsets.UTF_8);
        if (raw.length > MAX_FILE * 3 / 4) throw new IOException("Export too large");
        byte[] ciphertext = crypt(Cipher.ENCRYPT_MODE, password, salt, iv, raw);
        Base64.Encoder b64 = Base64.getEncoder();
        byte[] output = new JSONObject().put("format", OUTER)
                .put("salt", b64.encodeToString(salt)).put("iv", b64.encodeToString(iv))
                .put("ciphertext", b64.encodeToString(ciphertext)).toString().getBytes(StandardCharsets.UTF_8);
        if (output.length > MAX_FILE) throw new IOException("Export too large");
        return output;
    }

    static Plan open(byte[] file, char[] password, List<Draft> existing) throws Exception {
        if (file.length == 0 || file.length > MAX_FILE) throw new IOException("Invalid file size");
        JSONObject envelope = new JSONObject(new String(file, StandardCharsets.UTF_8));
        if (!OUTER.equals(envelope.opt("format"))) throw new IOException("Unknown backup version");
        Base64.Decoder b64 = Base64.getDecoder();
        byte[] raw = crypt(Cipher.DECRYPT_MODE, password, b64.decode(envelope.getString("salt")),
                b64.decode(envelope.getString("iv")), b64.decode(envelope.getString("ciphertext")));
        return preview(new JSONObject(new String(raw, StandardCharsets.UTF_8)), existing);
    }
}

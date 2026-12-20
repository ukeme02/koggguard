package com.koggguard.android;

import com.koggguard.android.Transfer.Draft;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.List;

/** Runs on a JDK with org.json as the test-only stand-in for Android's JSON API. */
public final class TransferTest {
    interface Check { void run() throws Exception; }
    static void reject(Check action) throws Exception {
        try { action.run(); }
        catch (Exception expected) { return; }
        throw new AssertionError("Expected rejection");
    }
    static void require(boolean ok) {
        if (!ok) throw new AssertionError();
    }
    public static void main(String[] args) throws Exception {
        char[] pass = "sample-interop-2026".toCharArray();
        Draft a = new Draft(7, "Android test • Lagos 🌍\nSecond line", 1750000000123L);
        Draft b = new Draft(9, "  More from Android\n", 1750000000456L);
        require(a.matches(" LaGOs ") && !b.matches("lagos"));
        List<Draft> selected = List.of(a, b);
        byte[] file = Transfer.seal(selected, pass);
        Files.write(Path.of(args[0]), file);
        require(!new String(file, StandardCharsets.UTF_8).contains("Lagos"));
        Transfer.Plan first = Transfer.open(file, pass, List.of());
        require(first.additions.size() == 2 && first.additions.get(1).text.equals(b.text));
        require(first.additions.get(0).time == a.time && first.additions.get(0).text.equals(a.text));
        Transfer.Plan again = Transfer.open(file, pass, List.of(b));
        require(again.additions.size() == 1 && again.duplicates == 1);
        reject(() -> Transfer.open(file, "wrong passphrase".toCharArray(), List.of()));
        reject(() -> Transfer.seal(selected, "too short".toCharArray()));
        reject(() -> Transfer.seal(List.of(), pass));
        reject(() -> Transfer.open(new byte[Transfer.MAX_FILE + 1], pass, List.of()));
        reject(() -> Transfer.readBounded(new ByteArrayInputStream(new byte[Transfer.MAX_FILE + 1])));
        JSONObject damaged = new JSONObject(new String(file, StandardCharsets.UTF_8));
        String encrypted = damaged.getString("ciphertext");
        damaged.put("ciphertext", (encrypted.startsWith("A") ? "B" : "A") + encrypted.substring(1));
        reject(() -> Transfer.open(damaged.toString().getBytes(StandardCharsets.UTF_8), pass, List.of()));
        char[] unicode = "  rəcover 🎉 你好   ".toCharArray();
        byte[] international = Transfer.seal(selected, unicode);
        require(Transfer.open(international, unicode, List.of()).additions.size() == 2);
        reject(() -> Transfer.open(international, new String(unicode).trim().toCharArray(), List.of()));
        JSONArray clips = new JSONArray().put(new JSONObject().put("kind","image"))
                .put(new JSONObject().put("kind","text").put("value","  ").put("timestamp",7))
                .put(new JSONObject().put("kind","text").put("value",b.text).put("timestamp",7))
                .put(new JSONObject().put("kind","text").put("value","a".repeat(Transfer.MAX_CHARS+1)).put("timestamp",8));
        JSONObject payload = new JSONObject().put("format","typoguard-v1").put("clips",clips)
                .put("captures",new JSONObject().put("site",new JSONArray()
                        .put(new JSONObject().put("text", b.text).put("timestamp",4))
                        .put(new JSONObject().put("text", b.text+"changed").put("timestamp",5))));
        Transfer.Plan merged = Transfer.preview(payload, List.of(a));
        require(merged.additions.size()==2 && merged.nonText==1 && merged.duplicates==1 && merged.invalid==2);
        Draft[] full = new Draft[Transfer.MAX_ITEMS];
        Arrays.fill(full, a);
        require(Transfer.preview(payload, Arrays.asList(full)).overLimit==3);
        System.out.println("PASS Android transfer, Unicode, authentication, exact dedup, limits, skip reporting and search");
        if (args.length > 1) {
            Transfer.Plan external = Transfer.open(Files.readAllBytes(Path.of(args[1])), pass, List.of());
            require(!external.additions.isEmpty());
            System.out.println("PASS interoperable input: " + external.additions.size() + " unique text · "
                    + external.nonText + " non-text · " + external.duplicates + " duplicate");
        }
    }
}

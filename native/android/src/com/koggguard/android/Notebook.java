package com.koggguard.android;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import com.koggguard.android.Transfer.Draft;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.List;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Accessed from the activity's single worker, including schema setup and key operations. */
final class Notebook extends SQLiteOpenHelper {
    private static final String ALIAS = "koggguard.drafts.v1";
    private final SecureRandom random = new SecureRandom();
    private SecretKey key;

    Notebook(Context context) { super(context, "drafts.db", null, 1); }

    @Override public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE drafts (id INTEGER PRIMARY KEY, modified INTEGER NOT NULL, " +
                "nonce BLOB NOT NULL, body BLOB NOT NULL)");
    }

    @Override public void onUpgrade(SQLiteDatabase db, int from, int to) {
        throw new IllegalStateException("Unsupported database version");
    }

    private static SecretKey deviceKey(boolean allowCreate) throws Exception {
        KeyStore keys = KeyStore.getInstance("AndroidKeyStore");
        keys.load(null);
        SecretKey existing = (SecretKey) keys.getKey(ALIAS, null);
        if (existing != null) return existing;
        if (!allowCreate) throw new IllegalStateException("The device key is unavailable");
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256).build());
        return generator.generateKey();
    }

    private static byte[] metadata(long id, long modified) {
        return ByteBuffer.allocate(16).putLong(id).putLong(modified).array();
    }

    List<Draft> read() throws Exception {
        ArrayList<Draft> drafts = new ArrayList<>();
        try (Cursor c = getReadableDatabase().rawQuery(
                "SELECT id,modified,nonce,body FROM drafts ORDER BY modified DESC", null)) {
            key = deviceKey(c.getCount() == 0);
            while (c.moveToNext()) {
                long id = c.getLong(0), modified = c.getLong(1);
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, c.getBlob(2)));
                cipher.updateAAD(metadata(id, modified));
                String text = new String(cipher.doFinal(c.getBlob(3)), StandardCharsets.UTF_8);
                drafts.add(new Draft(id, text, modified));
            }
        }
        return drafts;
    }

    Draft save(Draft draft) throws Exception {
        long id = draft.id;
        while (id == 0) id = random.nextLong();
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key);
        cipher.updateAAD(metadata(id, draft.time));
        ContentValues values = new ContentValues();
        values.put("id", id);
        values.put("modified", draft.time);
        values.put("nonce", cipher.getIV());
        values.put("body", cipher.doFinal(draft.text.getBytes(StandardCharsets.UTF_8)));
        if (draft.id == 0) getWritableDatabase().insertOrThrow("drafts", null, values);
        else if (getWritableDatabase().update("drafts", values, "id=?", new String[]{Long.toString(id)}) != 1)
            throw new IllegalStateException("Unknown draft");
        return new Draft(id, draft.text, draft.time);
    }

    List<Draft> addAll(List<Draft> drafts) throws Exception {
        List<Draft> inserted = new ArrayList<>();
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            for (Draft d : drafts) inserted.add(save(d));
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
        return inserted;
    }

    void delete(long id) {
        if (getWritableDatabase().delete("drafts", "id=?", new String[]{Long.toString(id)}) != 1)
            throw new IllegalStateException("Unknown draft");
    }
}

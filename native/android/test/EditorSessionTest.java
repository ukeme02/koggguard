package com.koggguard.android;

import com.koggguard.android.Transfer.Draft;
import java.io.IOException;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

/** Host regressions for the editor's ordered write queue and memory-only activity handoff. */
public final class EditorSessionTest {
    private static void check(boolean ok, String message) {
        if (!ok) throw new AssertionError(message);
    }

    private static final class Store implements EditorSession.Store {
        Draft row;
        int inserts, updates;

        public Draft save(Draft draft) {
            if (draft.id == 0) {
                check(row == null, "duplicate first insert");
                inserts++;
                row = new Draft(74, draft.text, draft.time);
            } else {
                check(row != null && draft.id == row.id, "wrong update target");
                updates++;
                row = draft;
            }
            return row;
        }
    }

    private static void pauseDuringInsert() throws Exception {
        EditorSession s = new EditorSession(new Draft(0, "", 0), false);
        Store db = new Store();
        ExecutorService worker = Executors.newSingleThreadExecutor();
        CountDownLatch started = new CountDownLatch(1), allow = new CountDownLatch(1);
        try {
            EditorSession.Write first = s.request("one", false);
            Future<Draft> insert = worker.submit(() -> s.persist(first, next -> {
                started.countDown();
                if (!allow.await(5, TimeUnit.SECONDS)) throw new AssertionError("release timed out");
                return db.save(next);
            }));
            check(started.await(5, TimeUnit.SECONDS), "insert did not start");
            String latest = "one\nmore 🇳🇬";
            EditorSession.Write pause = s.request(latest, false);
            check(pause != null, "pause dropped a pending change");
            Future<Draft> update = worker.submit(() -> s.persist(pause, db));
            EditorSession.Resume next = new EditorSession.Resume(s,latest,2,4);
            Future<Draft> reload = worker.submit(() -> db.row);
            allow.countDown();

            // Activity replacement may happen before the original UI receives either callback.
            Draft loaded = reload.get(5, TimeUnit.SECONDS);
            check(loaded.text.equals(latest) && loaded.id == next.id(), "stale reload");
            check(insert.get().id == update.get().id, "new row per save");
            check(next.start == 2 && next.end == 4 && next.text.equals(latest), "lost selection");
            check(db.inserts == 1 && db.updates == 1, "wrong write count");
            check(!s.complete(first) && s.writing(), "early callback cleared the queue");
            check(s.complete(pause) && !s.writing(), "last callback must release the queue");
        } finally {
            allow.countDown();
            worker.shutdown();
        }
    }

    private static void undoAndSave() throws Exception {
        Store db = new Store();
        db.row = new Draft(36,"original",7);
        EditorSession s = new EditorSession(db.row,false);
        EditorSession.Write change = s.request("edited",false);
        EditorSession.Write undo = s.request("original",false);
        check(undo != null, "undo dropped while write pending");
        check(s.request("original",true) == null && undo.leave, "Save ignored during autosave");
        s.persist(change,db);
        s.persist(undo,db);
        check(!s.complete(change) && s.complete(undo), "callback ordering");
        check(db.row.text.equals("original") && db.updates == 2, "undo did not persist");
        check(s.request("original",false) == null, "unchanged text should not write");
        check(s.request("  ",false) == null, "empty text replaced a saved draft");
        check(s.request("x".repeat(Transfer.MAX_CHARS + 1),true) == null, "oversized save");
    }

    private static void saveAfterFailure() throws Exception {
        EditorSession s = new EditorSession(new Draft(0,"",0),false);
        Store db = new Store();
        EditorSession.Write first = s.request("first",false);
        EditorSession.Write retry = s.request("new text",true);
        try {
            s.persist(first, ignored -> { throw new IOException("synthetic failed write"); });
            throw new AssertionError("expected failure");
        } catch (IOException expected) { /* A later request can still insert. */ }
        check(!s.complete(first) && s.stored().id == 0, "failure consumed a row ID");
        s.persist(retry,db);
        check(s.complete(retry) && db.row.text.equals("new text") && db.inserts == 1, "retry failed");
    }

    private static void shareReview() throws Exception {
        EditorSession.Resume loading = new EditorSession.Resume(0);
        check(loading.offerShare("first"), "first share rejected");
        check(!loading.offerShare("second"), "second share replaced first");
        check(loading.takeShare().equals("first") && loading.takeShare() == null, "share replay");
        check(!new EditorSession.Resume(83).offerShare("other"), "restored draft lost to share");
        EditorSession s = new EditorSession(new Draft(0,"shared",0),true);
        EditorSession.Resume restoring = new EditorSession.Resume(s,"edited share",1,3);
        check(!restoring.offerShare("other"), "unapproved text replaced");
        check(s.request(restoring.text,false) == null && s.needsReview(), "share autosaved on pause");
        EditorSession.Write save = s.request(restoring.text,true);
        check(save != null && s.needsReview(), "share marked saved before confirmation");
        Store db = new Store();
        s.persist(save,db);
        check(!s.needsReview() && restoring.id() == db.row.id, "share missing after manual save");
    }

    public static void main(String[] args) throws Exception {
        pauseDuringInsert();
        undoAndSave();
        saveAfterFailure();
        shareReview();
        System.out.println("PASS editor pause, recreation, overlapping Save, undo, retry and share review");
    }
}

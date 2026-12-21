package com.koggguard.android;

import com.koggguard.android.Transfer.Draft;

/** One open editor. The UI owns requests. Only the serial database worker changes stored. */
final class EditorSession {
    interface Store { Draft save(Draft next) throws Exception; }

    static final class Write {
        final String text;
        final long timestamp;
        boolean leave;

        private Write(String text, boolean leave) {
            this.text = text;
            this.leave = leave;
            this.timestamp = System.currentTimeMillis();
        }
    }

    private volatile Draft stored;
    private final boolean shared;
    private Write latest;

    EditorSession(Draft initial, boolean shared) {
        stored = initial;
        this.shared = shared;
    }

    Draft stored() { return stored; }
    boolean needsReview() { return shared && stored.id == 0; }
    boolean writing() { return latest != null; }

    /** An explicit Save may join an autosave for the same text, or enqueue newer text. */
    Write request(String text, boolean leave) {
        if (!Transfer.valid(text) || (needsReview() && !leave)) return null;
        if (latest != null && latest.text.equals(text)) {
            latest.leave |= leave;
            return null;
        }
        // Reverting to the last stored text is still a write when an older edit is in flight.
        if (latest == null && stored.id != 0 && stored.text.equals(text)) return null;
        return latest = new Write(text, leave);
    }

    /** Read the previous result at execution time, including the ID assigned on first insert. */
    Draft persist(Write request, Store store) throws Exception {
        Draft previous = stored;
        if (previous.id == 0 || !previous.text.equals(request.text)) {
            stored = store.save(new Draft(previous.id, request.text, request.timestamp));
        }
        return stored;
    }

    boolean complete(Write request) {
        if (latest != request) return false;
        latest = null;
        return true;
    }

    /** Memory-only bridge across activity recreation. No text goes into the Android state bundle. */
    static final class Resume {
        private final long editing;
        final EditorSession session;
        final String text;
        final int start, end;
        private String pending;

        Resume(long editing) {
            this.editing = editing;
            session = null;
            text = null;
            start = end = 0;
        }

        Resume(EditorSession session, String text, int start, int end) {
            editing = 0;
            this.session = session;
            this.text = text;
            this.start = start;
            this.end = end;
        }

        long id() { return session == null ? editing : session.stored().id; }

        boolean offerShare(String value) {
            if (session != null || editing != 0 || pending != null || !Transfer.valid(value)) return false;
            pending = value;
            return true;
        }

        String takeShare() {
            String result = pending;
            pending = null;
            return result;
        }
    }
}

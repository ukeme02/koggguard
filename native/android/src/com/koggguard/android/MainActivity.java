package com.koggguard.android;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.PersistableBundle;
import android.text.Editable;
import android.text.InputType;
import android.text.TextUtils;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.widget.BaseAdapter;
import android.widget.Button;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;
import com.koggguard.android.Transfer.Draft;
import java.io.InputStream;
import java.io.OutputStream;
import java.text.DateFormat;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Date;
import java.util.HashSet;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;

/** A single-task editor. Only explicit user actions can copy, import or export text. */
public final class MainActivity extends Activity {
    private static final int INK = 0xff142f29, PINE = 0xff12604d, BODY = 0xff445b54;
    private static final int PAPER = 0xfffbf9f2, LINE = 0xffd7dfd7, WHITE = 0xffffffff, MINT = 0xffe2efe8;
    private static final int WRAP = -2, FILL = -1, IMPORT = 300, MERGE = 301, EXPORT = 302;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final List<Draft> library = new ArrayList<>();
    private final HashSet<Long> selection = new HashSet<>();
    private Notebook db;
    private LinearLayout root, screen;
    private ProgressBar progress;
    private boolean loaded, busy, choosing;
    private AlertDialog modal;
    private Draft current;
    private TextView editorState;
    private EditText editor;
    private boolean received, saveFailed;
    private byte[] pendingFile;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        root = column();
        root.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        if (Build.VERSION.SDK_INT >= 35) {
            root.setOnApplyWindowInsetsListener((view, insets) -> {
                android.graphics.Insets area = insets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(area.left, area.top, area.right, area.bottom);
                return insets;
            });
        }
        if (Build.VERSION.SDK_INT >= 33)
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(0, this::onBackPressed);
        setContentView(root);
        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setIndeterminate(true);
        root.addView(progress, FILL, dp(4));
        screen = column();
        screen.setPadding(dp(18), dp(6), dp(18), dp(10));
        screen.setFocusableInTouchMode(true);
        root.addView(screen, FILL, FILL);
        screen.addView(label("Opening your drafts…", 19, PINE));
        db = new Notebook(getApplicationContext());
        load(state == null ? 0 : state.getLong("editing"));
    }

    private void load(long editing) {
        run(db::read, result -> {
            loaded = true;
            library.addAll(result);
            showLibrary(false);
            if (Intent.ACTION_SEND.equals(getIntent().getAction())) acceptShare(getIntent());
            else for (Draft draft : library) if (editing == draft.id) { edit(draft, false); break; }
        }, () -> {
            screen.removeAllViews();
            screen.addView(title("Library unavailable"));
            screen.addView(label("Unlock the device and try again. Existing drafts have not been replaced.", 16, BODY));
            screen.addView(button("Try again", true, () -> load(editing)));
        });
    }

    @Override protected void onSaveInstanceState(Bundle out) {
        if (current != null) out.putLong("editing", current.id);
        super.onSaveInstanceState(out);
    }

    @Override protected void onNewIntent(Intent incoming) {
        super.onNewIntent(incoming);
        if (!Intent.ACTION_SEND.equals(incoming.getAction())) return;
        if (!loaded && busy) { setIntent(incoming); return; }
        if (!loaded || busy || editor != null || choosing || (modal != null && modal.isShowing())) {
            notice("Finish the current task, then share the text again.");
            return;
        }
        acceptShare(incoming);
    }

    private void acceptShare(Intent intent) {
        setIntent(new Intent(Intent.ACTION_MAIN));
        String value;
        try {
            CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
            value = text != null && "text/plain".equals(intent.getType()) ? text.toString() : null;
        } catch (RuntimeException e) { value = null; }
        if (!Transfer.valid(value)) { notice("Share plain text up to 131,072 characters."); return; }
        edit(new Draft(0, value, 0), true);
    }

    @Override public void onBackPressed() {
        if (busy) { notice("Please wait for this operation to finish."); return; }
        if (!loaded) { finish(); return; }
        if (editor != null) {
            if (received || !editor.getText().toString().equals(current.text)) {
                if (!received && !saveFailed && Transfer.valid(editor.getText().toString())) { save(true); return; }
                confirm("Discard changes?", current.id == 0 ? "This text hasn’t been saved." : "The last saved version will stay in the library.",
                        "Discard", () -> showLibrary(false));
            } else showLibrary(false);
        } else if (choosing) showLibrary(false);
        else finish();
    }

    @Override protected void onPause() {
        if (editor != null && !received && !busy && !saveFailed && Transfer.valid(editor.getText().toString())) save(false);
        super.onPause();
    }

    @Override protected void onDestroy() {
        if (editor != null) editor.removeCallbacks(autosave);
        if (modal != null) modal.dismiss();
        worker.execute(db::close);
        worker.shutdown();
        super.onDestroy();
    }

    private <T> void run(Callable<T> work, Consumer<T> success, Runnable failed) {
        if (busy) return;
        busy = true;
        progress.setVisibility(View.VISIBLE);
        worker.execute(() -> {
            T value = null;
            try { value = work.call(); }
            catch (Exception | StackOverflowError e) { /* Never log draft text or file provider errors. */ }
            T result = value;
            runOnUiThread(() -> {
                if (isDestroyed() || isFinishing()) return;
                busy = false;
                progress.setVisibility(View.INVISIBLE);
                if (result == null) failed.run();
                else success.accept(result);
            });
        });
    }

    private void notice(String message) { Toast.makeText(this, message, Toast.LENGTH_LONG).show(); }

    private void show(AlertDialog.Builder builder) {
        modal = builder.create();
        if (modal.getWindow() != null) modal.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        modal.show();
    }

    private void confirm(String title, String body, String action, Runnable ok) {
        show(new AlertDialog.Builder(this).setTitle(title).setMessage(body)
                .setNegativeButton("Cancel", null).setPositiveButton(action, (d,w) -> ok.run()));
    }

    private int dp(int n) { return Math.round(getResources().getDisplayMetrics().density * n); }
    private LinearLayout column() {
        LinearLayout view = new LinearLayout(this);
        view.setOrientation(LinearLayout.VERTICAL);
        return view;
    }

    private LinearLayout row() {
        LinearLayout view = new LinearLayout(this);
        view.setGravity(Gravity.CENTER_VERTICAL);
        return view;
    }

    private LinearLayout.LayoutParams wide() { return new LinearLayout.LayoutParams(0, WRAP, 1); }
    private LinearLayout.LayoutParams tall() { return new LinearLayout.LayoutParams(FILL, 0, 1); }

    private GradientDrawable panel(int color, int edge) {
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(14));
        bg.setColor(color);
        bg.setStroke(dp(1), edge);
        return bg;
    }

    private TextView label(String value, int size, int color) {
        TextView text = new TextView(this);
        text.setText(value);
        text.setTextColor(color);
        text.setTextSize(size);
        text.setPadding(0, dp(4), 0, dp(4));
        return text;
    }

    private TextView title(String value) {
        TextView text = label(value, 30, INK);
        text.setTypeface(Typeface.SERIF);
        text.setLetterSpacing(-.035f);
        return text;
    }

    private Button button(String value, boolean strong, Runnable click) {
        Button b = new Button(this);
        b.setText(value);
        b.setAllCaps(false);
        b.setTextSize(15);
        b.setMinWidth(0);
        b.setMinimumWidth(0);
        b.setMinHeight(dp(48));
        b.setPadding(dp(12), dp(8), dp(12), dp(8));
        b.setBackground(new android.graphics.drawable.RippleDrawable(
                android.content.res.ColorStateList.valueOf(0x26274840),
                panel(strong ? PINE : PAPER, strong ? PINE : PAPER), null));
        b.setTextColor(strong ? WHITE : PINE);
        b.setOnClickListener(v -> { if (!busy) click.run(); });
        return b;
    }

    private EditText field(String hint, boolean multiple) {
        EditText input = new EditText(this);
        input.setSaveEnabled(false);
        input.setHint(hint);
        input.setTextSize(multiple ? 18 : 16);
        input.setTextColor(INK);
        input.setHintTextColor(BODY);
        input.setSingleLine(!multiple);
        input.setImeOptions(EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING);
        input.setMinHeight(dp(50));
        input.setPadding(dp(14), dp(11), dp(14), dp(11));
        input.setBackground(panel(WHITE, LINE));
        return input;
    }

    private void watch(EditText input, Runnable changed) {
        input.addTextChangedListener(new TextWatcher() {
            public void beforeTextChanged(CharSequence s, int start, int length, int after) {}
            public void onTextChanged(CharSequence s, int start, int before, int count) {}
            public void afterTextChanged(Editable s) { changed.run(); }
        });
    }

    private void showLibrary(boolean selecting) {
        if (editor != null) editor.removeCallbacks(autosave);
        current = null;
        editor = null;
        received = false;
        choosing = selecting;
        selection.clear();
        screen.removeAllViews();
        screen.requestFocus();

        LinearLayout heading = row();
        ImageView mark = new ImageView(this);
        mark.setImageResource(R.drawable.mark);
        heading.addView(mark, dp(27), dp(30));
        TextView name = label(" koggguard", 21, INK);
        name.setTypeface(Typeface.DEFAULT_BOLD);
        name.setLetterSpacing(-.03f);
        heading.addView(name, wide());
        heading.addView(selecting ? button("Cancel", false, () -> showLibrary(false))
                : button("Transfer", false, this::transferMenu));
        screen.addView(heading);

        LinearLayout actions = row();
        actions.addView(title(selecting ? "Select drafts" : "My drafts"), wide());
        Button pickAll = button("Select all", false, () -> {
            boolean clear = !cards.matches.isEmpty();
            for (Draft d : cards.matches) if (!selection.contains(d.id)) clear = false;
            for (Draft d : cards.matches) {
                if (clear) selection.remove(d.id);
                else selection.add(d.id);
            }
            refresh();
        });
        actions.addView(selecting ? pickAll : button("+ New draft", true, () -> edit(new Draft(0, "", 0), false)));
        actions.setPadding(0, dp(6), 0, dp(12));
        screen.addView(actions);

        EditText search = field("Search your drafts", false);
        screen.addView(search);
        TextView empty = label("", 17, BODY);
        empty.setGravity(Gravity.CENTER);
        empty.setLineSpacing(dp(4), 1);
        ListView rows = new ListView(this);
        rows.setDivider(null);
        rows.setDividerHeight(dp(10));
        rows.setPadding(0, dp(14), 0, dp(8));
        rows.setEmptyView(empty);
        screen.addView(rows, tall());
        screen.addView(empty, tall());
        TextView footer = selecting ? button("Export selected", true, this::exportSelected)
                : label("", 13, BODY);
        footer.setGravity(Gravity.CENTER);
        screen.addView(footer);
        cards = new Cards();
        rows.setAdapter(cards);
        rows.setOnItemClickListener((parent, view, pos, id) -> {
            if (busy) return;
            Draft draft = cards.getItem(pos);
            if (selecting) {
                if (!selection.add(draft.id)) selection.remove(draft.id);
                refresh();
            } else edit(draft, false);
        });
        update = () -> {
            cards.filter(search.getText().toString());
            empty.setText(library.isEmpty() ? "Your first draft starts here.\n\nTap + New draft or share text to\nkoggguard from another app."
                    : "No matching drafts.\nTry another word.");
            if (selecting) {
                boolean clear = !cards.matches.isEmpty();
                for (Draft d : cards.matches) if (!selection.contains(d.id)) clear = false;
                pickAll.setText(clear ? "Deselect" : search.length() == 0 ? "Select all" : "Select results");
                footer.setText("Export selected  ·  " + selection.size());
            }
            else footer.setText(library.size() + (library.size() == 1 ? " draft" : " drafts") + "  ·  Stored on this device");
        };
        watch(search, this::refresh);
        refresh();
    }

    private Cards cards;
    private Runnable update;
    private void refresh() { update.run(); }

    private final class Cards extends BaseAdapter {
        final List<Draft> matches = new ArrayList<>();
        final DateFormat date = DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT);
        void filter(String query) {
            matches.clear();
            for (Draft draft : library) if (query.isEmpty() || draft.matches(query)) matches.add(draft);
            notifyDataSetChanged();
        }
        public int getCount() { return matches.size(); }
        public Draft getItem(int i) { return matches.get(i); }
        public long getItemId(int i) { return getItem(i).id; }
        public View getView(int i, View recycled, ViewGroup parent) {
            LinearLayout card = (LinearLayout)recycled;
            if (card == null) {
                card = column();
                card.setPadding(dp(16), dp(9), dp(16), dp(9));
                TextView excerpt = label("", 17, INK);
                excerpt.setMaxLines(3);
                excerpt.setEllipsize(TextUtils.TruncateAt.END);
                card.addView(excerpt);
                card.addView(label("", 13, BODY));
            }
            Draft draft = getItem(i);
            boolean picked = selection.contains(draft.id);
            ((TextView)card.getChildAt(0)).setText(draft.text.substring(0, Math.min(300, draft.text.length())).trim());
            ((TextView)card.getChildAt(1)).setText((picked ? "Selected   ·   " : "") + date.format(new Date(draft.time)));
            card.setBackground(panel(picked ? MINT : WHITE, picked ? PINE : LINE));
            return card;
        }
    }

    private final Runnable autosave = () -> save(false);

    private void edit(Draft draft, boolean share) {
        screen.removeAllViews();
        current = draft;
        received = share;
        saveFailed = false;
        LinearLayout bar = row();
        bar.addView(button("‹ Library", false, this::onBackPressed), wide());
        bar.addView(button("Copy", false, this::copy));
        bar.addView(button("Save", true, () -> save(true)));
        screen.addView(bar);
        editor = field("Start writing…", true);
        editor.setGravity(Gravity.TOP | Gravity.START);
        editor.setLineSpacing(dp(4), 1);
        editor.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE
                | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        editor.setText(draft.text);
        editor.setSelection(draft.text.length());
        screen.addView(editor, tall());
        LinearLayout footer = row();
        editorState = label(share ? "Review shared text, then tap Save." :
                draft.id == 0 ? "Autosaves on this device" : "Saved on this device", 14, BODY);
        footer.addView(editorState, wide());
        footer.addView(button("Delete", false, this::delete));
        screen.addView(footer);
        watch(editor, () -> {
            editor.removeCallbacks(autosave);
            if (editor.length() > Transfer.MAX_CHARS) editorState.setText("Too long to save");
            else if (received) editorState.setText("Tap Save to keep this text.");
            else {
                editorState.setText("Unsaved edits");
                editor.postDelayed(autosave, 750);
            }
        });
        if (!share) editor.requestFocus();
    }

    private void copy() {
        String text = editor.getText().toString();
        if (!Transfer.valid(text)) { notice("Choose a nonempty draft up to 131,072 characters."); return; }
        ClipData clip = ClipData.newPlainText("koggguard", text);
        PersistableBundle extras = new PersistableBundle();
        extras.putBoolean("android.content.extra.IS_SENSITIVE", true);
        clip.getDescription().setExtras(extras);
        try {
            getSystemService(ClipboardManager.class).setPrimaryClip(clip);
            if (Build.VERSION.SDK_INT < 33) notice("Copied to clipboard.");
        } catch (RuntimeException error) { notice("Clipboard unavailable."); }
    }

    private void save(boolean leave) {
        if (editor == null || busy || (received && !leave)) return;
        editor.removeCallbacks(autosave);
        String text = editor.getText().toString();
        if (!Transfer.valid(text)) {
            editorState.setText("Enter 1 to 131,072 characters.");
            return;
        }
        if (current.id != 0 && current.text.equals(text)) {
            if (leave) showLibrary(false);
            else editorState.setText("Saved on this device");
            return;
        }
        int used = Transfer.size(library) - (current.id == 0 ? 0 : current.text.length());
        if (used + text.length() > Transfer.MAX_TOTAL ||
                (current.id == 0 && library.size() >= Transfer.MAX_ITEMS)) {
            saveFailed = true;
            editorState.setText("Library full. Copy your edits before leaving.");
            return;
        }
        editorState.setText("Saving…");
        Draft next = new Draft(current.id, text, System.currentTimeMillis());
        run(() -> db.save(next), saved -> {
            library.remove(current);
            library.add(0, saved);
            current = saved;
            saveFailed = false;
            received = false;
            if (!editor.getText().toString().equals(text)) {
                editorState.setText("Unsaved edits");
                editor.postDelayed(autosave, 500);
            } else if (leave) showLibrary(false);
            else editorState.setText("Saved on this device");
        }, () -> {
            saveFailed = true;
            editorState.setText("Save failed. Copy your edits or retry.");
        });
    }

    private void delete() {
        editor.removeCallbacks(autosave);
        confirm("Delete this draft?", "This removes it from this device, including the latest edits.",
                "Delete", () -> {
            if (current.id == 0) { showLibrary(false); return; }
            run(() -> { db.delete(current.id); return true; }, ok -> {
                library.remove(current);
                showLibrary(false);
            }, () -> notice("Could not delete this draft."));
        });
        modal.setOnDismissListener(dialog -> {
            if (editor != null && !received && !busy) editor.postDelayed(autosave, 750);
        });
    }

    private void transferMenu() {
        show(new AlertDialog.Builder(this).setTitle("Encrypted transfer")
                .setItems(new String[]{"Import a backup", "Export selected drafts", "Merge and export", "How transfers work"},
                (d, which) -> {
                    if (which == 0) pick(IMPORT);
                    else if (which == 1) {
                        if (library.isEmpty()) notice("Save a draft first.");
                        else showLibrary(true);
                    } else if (which == 2) pick(MERGE);
                    else show(new AlertDialog.Builder(this).setTitle("Move text between devices")
                            .setMessage("Export creates an encrypted .koggguard file. Open it on the other device using the same passphrase.\n\nMerge and export adds unique text from a backup to this phone, then offers to export the combined library. Changed versions stay separate. Deletions stay local.\n\nBackups can be up to 12 MiB. Images are skipped. File transfers run only when you start them.")
                            .setPositiveButton("Got it", null));
                }).setNegativeButton("Cancel", null));
    }

    private void pick(int action) {
        Intent picker = new Intent(action == EXPORT ? Intent.ACTION_CREATE_DOCUMENT : Intent.ACTION_OPEN_DOCUMENT);
        picker.addCategory(Intent.CATEGORY_OPENABLE);
        picker.setType(action == EXPORT ? "application/octet-stream" : "*/*");
        if (action == EXPORT)
            picker.putExtra(Intent.EXTRA_TITLE, "koggguard-" + System.currentTimeMillis() + ".koggguard");
        try { startActivityForResult(picker, action); }
        catch (RuntimeException error) {
            pendingFile = null;
            notice("No document picker available.");
        }
    }

    @Override protected void onActivityResult(int action, int result, Intent data) {
        super.onActivityResult(action, result, data);
        if (result != RESULT_OK || data == null || data.getData() == null) {
            pendingFile = null;
            return;
        }
        Uri uri = data.getData();
        if (!loaded || busy || !"content".equals(uri.getScheme())) {
            pendingFile = null;
            notice("Please start the transfer again.");
            return;
        }
        if (action == EXPORT) {
            byte[] file = pendingFile;
            pendingFile = null;
            if (file == null) { notice("Please export again."); return; }
            run(() -> {
                try (OutputStream output = getContentResolver().openOutputStream(uri, "wt")) {
                    output.write(file);
                }
                return true;
            }, ok -> {
                showLibrary(false);
                notice("Encrypted file saved.");
            }, () -> notice("Could not write the file. Choose another location."));
        } else if (action == IMPORT || action == MERGE) {
            password(0, key -> run(() -> {
                try (InputStream input = getContentResolver().openInputStream(uri)) {
                    return Transfer.open(Transfer.readBounded(input), key, library);
                } finally { Arrays.fill(key, '\0'); }
            }, plan -> preview(plan, action == MERGE),
                    () -> notice("Could not open backup. Check the passphrase and the 12 MiB file limit.")));
        }
    }

    private void preview(Transfer.Plan plan, boolean merge) {
        String details = "Add " + plan.additions.size() + " new text drafts.\n"
                + plan.duplicates + " duplicates skipped\n" + plan.nonText + " images or other non-text items skipped\n"
                + plan.invalid + " invalid or oversized items skipped\n" + plan.overLimit + " beyond library limits\n\n"
                + (merge ? "Keep all local drafts, then export the combined text library to a new file. "
                        + "Canceling export keeps imported drafts on this device."
                        : "Existing drafts will stay on this device.");
        if (plan.additions.isEmpty() && (!merge || library.isEmpty())) {
            show(new AlertDialog.Builder(this).setTitle("No new drafts").setMessage(details).setPositiveButton("Close", null));
            return;
        }
        confirm(merge ? "Merge and export?" : "Import drafts?", details, merge ? "Merge" : "Import",
                () -> run(() -> db.addAll(plan.additions), saved -> {
                    library.addAll(saved);
                    Collections.sort(library, (a,b) -> Long.compare(b.time, a.time));
                    showLibrary(false);
                    notice(saved.size() + " drafts added.");
                    if (merge) exportFile(new ArrayList<>(library));
                }, () -> notice("Import could not finish. Try again.")));
    }

    private void exportSelected() {
        List<Draft> selected = new ArrayList<>();
        for (Draft draft : library) if (selection.contains(draft.id)) selected.add(draft);
        if (selected.isEmpty()) { notice("Select one or more drafts."); return; }
        exportFile(selected);
    }

    private void exportFile(List<Draft> selected) {
        password(selected.size(), key -> run(() -> {
            try { return Transfer.seal(selected, key); }
            finally { Arrays.fill(key, '\0'); }
        }, file -> {
            pendingFile = file;
            pick(EXPORT);
        }, () -> notice("Could not create backup. Try fewer drafts.")));
    }

    private void password(int selected, Consumer<char[]> submit) {
        boolean creating = selected > 0;
        LinearLayout box = column();
        box.setPadding(dp(20), dp(12), dp(20), dp(4));
        box.addView(label(creating ? "Use at least 12 characters. Lost passphrases cannot be recovered."
                : "Enter the passphrase used to export this file.", 15, BODY));
        EditText key = field("Passphrase", false), repeat = field("Repeat passphrase", false);
        for (EditText input : new EditText[]{key, repeat}) {
            input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
            input.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        }
        box.addView(key);
        if (creating) box.addView(repeat);
        show(new AlertDialog.Builder(this).setTitle(creating ? "Encrypt " + selected + (selected == 1 ? " draft" : " drafts") : "Open backup").setView(box)
                .setNegativeButton("Cancel", null).setPositiveButton(creating ? "Encrypt" : "Preview", null));
        AlertDialog dialog = modal;
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            if (key.length() == 0 || (creating && key.getText().toString().trim().length() < 12)) {
                key.setError(creating ? "Use at least 12 characters" : "Enter your passphrase");
                return;
            }
            if (creating && !TextUtils.equals(key.getText(), repeat.getText())) {
                repeat.setError("Passphrases must match");
                return;
            }
            char[] password = new char[key.length()];
            key.getText().getChars(0, key.length(), password, 0);
            key.setText("");
            repeat.setText("");
            dialog.dismiss();
            submit.accept(password);
        });
    }
}

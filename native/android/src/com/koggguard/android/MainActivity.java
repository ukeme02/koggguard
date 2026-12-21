package com.koggguard.android;

import android.app.Activity;
import android.app.Dialog;
import android.graphics.drawable.Drawable;
import android.view.Window;
import android.view.inputmethod.InputMethodManager;
import android.widget.FrameLayout;
import android.widget.ScrollView;
import static com.koggguard.android.Glass.*;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.graphics.Typeface;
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
    private static final int WRAP = -2, FILL = -1, IMPORT = 300, MERGE = 301, EXPORT = 302;
    // The replacement activity must read only after the preceding saves and connection close.
    private static final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final List<Draft> library = new ArrayList<>();
    private final HashSet<Long> selection = new HashSet<>();
    private Notebook db;
    private LinearLayout root;
    private ResponsiveColumn screen;
    private View brand, heading, lower, intro;
    private Button transferAction, newAction;
    private boolean iconsVisible;
    private ProgressBar progress;
    private boolean loaded, busy, choosing, picking;
    private Dialog modal;
    private Draft current;
    private EditorSession session;
    private EditorSession.Resume resume;
    private TextView editorState;
    private EditText editor;
    private boolean received, saveFailed;
    private byte[] pendingFile;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        root = column();
        root.setBackground(new Glass.Backdrop());
        root.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            getWindow().setStatusBarColor(0);
            getWindow().setNavigationBarColor(0);
            root.setOnApplyWindowInsetsListener((view, insets) -> {
                android.graphics.Insets area = insets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(area.left, area.top, area.right, area.bottom);
                return insets;
            });
        }
        if (Build.VERSION.SDK_INT >= 33)
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(0, this::onBackPressed);
        root.addOnLayoutChangeListener((view,l,t,r,b,oldL,oldT,oldR,oldB) -> {
            if (r-l != oldR-oldL && modal != null && modal.isShowing()) sizeSheet(modal);
        });
        setContentView(root);
        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setIndeterminate(true);
        root.addView(progress, FILL, dp(4));
        screen = new ResponsiveColumn();
        screen.setOrientation(LinearLayout.VERTICAL);
        screen.setClipToPadding(false);
        screen.setFocusableInTouchMode(true);
        root.addView(screen, FILL, FILL);
        screen.addView(label("Opening your drafts…", 19, TEAL));
        db = new Notebook(getApplicationContext());
        picking = state != null && state.getBoolean("picking");
        resume = (EditorSession.Resume)getLastNonConfigurationInstance();
        if (resume == null) resume = new EditorSession.Resume(state == null ? 0 : state.getLong("editing"));
        Intent launch = getIntent();
        if (Intent.ACTION_SEND.equals(launch.getAction())) {
            setIntent(new Intent(Intent.ACTION_MAIN));
            // Android may deliver the original launch intent again on task restoration.
            if (state == null && (launch.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) == 0)
                acceptShare(launch);
        }
        load();
    }

    private void load() {
        run(db::read, result -> {
            loaded = true;
            library.addAll(result);
            showLibrary(false);
            EditorSession.Resume pending = resume;
            resume = null;
            restore(pending);
        }, () -> {
            reset();
            screen.addView(title("Library unavailable"));
            screen.addView(label("Unlock the device and try again. Existing drafts have not been replaced.", 16, MUTED));
            screen.addView(button("Try again", true, this::load));
        });
    }

    private void restore(EditorSession.Resume pending) {
        String shared = pending.takeShare();
        if (shared != null) {
            edit(new Draft(0, shared, 0), true);
            return;
        }
        long id = pending.id();
        Draft draft = null;
        if (id == 0 && pending.session != null) draft = pending.session.stored();
        else for (Draft saved : library) if (saved.id == id) { draft = saved; break; }
        if (draft == null) return; // A confirmed deletion may have finished during recreation.
        edit(draft, pending.session != null && pending.session.needsReview());
        if (pending.text == null) return;
        if (!pending.text.equals(draft.text)) editor.setText(pending.text);
        int length = editor.length();
        editor.setSelection(Math.max(0, Math.min(length, pending.start)),
                Math.max(0, Math.min(length, pending.end)));
    }

    @Override public Object onRetainNonConfigurationInstance() {
        if (editor == null) return resume;
        return new EditorSession.Resume(session, editor.getText().toString(),
                editor.getSelectionStart(), editor.getSelectionEnd());
    }

    @Override protected void onSaveInstanceState(Bundle out) {
        if (session != null) out.putLong("editing", session.stored().id);
        else if (resume != null) out.putLong("editing", resume.id());
        out.putBoolean("picking", picking);
        super.onSaveInstanceState(out);
    }

    @Override protected void onNewIntent(Intent incoming) {
        super.onNewIntent(incoming);
        if (!Intent.ACTION_SEND.equals(incoming.getAction())) return;
        if ((loaded && busy) || picking || editor != null || choosing || (modal != null && modal.isShowing())) {
            notice("Finish the current task, then share the text again.");
            return;
        }
        acceptShare(incoming);
    }

    private void acceptShare(Intent intent) {
        String value;
        try {
            CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
            value = text != null && "text/plain".equals(intent.getType()) ? text.toString() : null;
        } catch (RuntimeException e) { value = null; }
        if (!Transfer.valid(value)) { notice("Share plain text up to 131,072 characters."); return; }
        if (!loaded) {
            if (!resume.offerShare(value)) notice("Finish the current draft, then share this text again.");
            return;
        }
        edit(new Draft(0, value, 0), true);
    }

    @Override public void onBackPressed() {
        if (editor != null && session.writing() && Transfer.valid(editor.getText().toString())) {
            save(true);
            return;
        }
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
        if (editor != null && !received && !saveFailed && Transfer.valid(editor.getText().toString())) save(false);
        super.onPause();
    }

    @Override protected void onDestroy() {
        if (editor != null) editor.removeCallbacks(autosave);
        if (modal != null) modal.dismiss();
        worker.execute(db::close);
        super.onDestroy();
    }

    private <T> void run(Callable<T> work, Consumer<T> success, Runnable failed) {
        if (busy) return;
        setBusy(true);
        submit(work, result -> {
            setBusy(false);
            if (result == null) failed.run();
            else success.accept(result);
        });
    }

    private void setBusy(boolean value) {
        busy = value;
        progress.setVisibility(value ? View.VISIBLE : View.INVISIBLE);
    }

    private <T> void submit(Callable<T> work, Consumer<T> finished) {
        worker.execute(() -> {
            T value = null;
            try { value = work.call(); }
            catch (Exception | StackOverflowError e) { /* Never log draft text or file provider errors. */ }
            T result = value;
            runOnUiThread(() -> {
                if (isDestroyed() || isFinishing()) return;
                finished.accept(result);
            });
        });
    }

    private void notice(String message) { Toast.makeText(this, message, Toast.LENGTH_LONG).show(); }


    private void reset() {
        hideKeyboard();
        if (editor != null) editor.removeCallbacks(autosave);
        brand = heading = lower = intro = null;
        transferAction = newAction = null;
        cards = null;
        update = null;
        screen.removeAllViews();
        screen.requestFocus();
    }

    private int dp(int n) { return Math.round(getResources().getDisplayMetrics().density * n); }

    /** Collapse decoration ahead of interactive controls when the keyboard reduces the viewport. */
    private final class ResponsiveColumn extends LinearLayout {
        ResponsiveColumn() { super(MainActivity.this); }
        void visible(View v, boolean show) {
            if (v != null) v.setVisibility(show ? View.VISIBLE : View.GONE);
        }
        @Override protected void onMeasure(int ws, int hs) {
            float density = getResources().getDisplayMetrics().density;
            float scale = getResources().getConfiguration().fontScale;
            float h = MeasureSpec.getSize(hs) / density;
            int width = (int)(MeasureSpec.getSize(ws) / density);
            int gutter = dp(LayoutPolicy.gutter(width));
            boolean icons = LayoutPolicy.roomForIcon(width, scale);
            if (transferAction != null && icons != iconsVisible) {
                iconsVisible = icons;
                if (icons) {
                    symbol(transferAction, R.drawable.ic_swap,20);
                    symbol(newAction, R.drawable.ic_write,20);
                } else {
                    transferAction.setCompoundDrawablesRelative(null,null,null,null);
                    newAction.setCompoundDrawablesRelative(null,null,null,null);
                }
            }
            boolean full = LayoutPolicy.full(h,scale), roomy = LayoutPolicy.hasSpace(h,scale);
            visible(brand, full);
            visible(heading, roomy);
            visible(intro, roomy);
            visible(lower, roomy || (editor == null && (choosing || library.isEmpty())));
            setPadding(gutter, dp(full ? 10 : 2), gutter, dp(full ? 14 : 2));
            super.onMeasure(ws, hs);
        }
    }

    private LinearLayout column() {
        LinearLayout view = new LinearLayout(this);
        view.setOrientation(LinearLayout.VERTICAL);
        view.setClipToPadding(false);
        return view;
    }

    private LinearLayout row() {
        LinearLayout view = new LinearLayout(this);
        view.setGravity(Gravity.CENTER_VERTICAL);
        view.setClipToPadding(false);
        return view;
    }

    private LinearLayout.LayoutParams wide() { return new LinearLayout.LayoutParams(0, WRAP, 1); }
    private LinearLayout.LayoutParams tall() { return new LinearLayout.LayoutParams(FILL, 0, 1); }
    private LinearLayout.LayoutParams spaced(int before) {
        LinearLayout.LayoutParams size = new LinearLayout.LayoutParams(FILL, WRAP);
        size.topMargin = dp(before);
        return size;
    }

    private TextView label(String value, int size, int color) {
        TextView text = new TextView(this);
        text.setText(value);
        text.setTextColor(color);
        text.setTextSize(size);
        text.setIncludeFontPadding(false);
        text.setPadding(0, dp(4), 0, dp(4));
        return text;
    }

    private TextView title(String value) {
        TextView text = label(value, 34, INK);
        text.setTypeface(Typeface.DEFAULT_BOLD);
        text.setLetterSpacing(-.042f);
        if (Build.VERSION.SDK_INT >= 28) text.setAccessibilityHeading(true);
        return text;
    }

    private Drawable glyph(int icon, int size, int tint) {
        Drawable d = getDrawable(icon).mutate();
        d.setTint(tint);
        d.setBounds(0, 0, dp(size), dp(size));
        return d;
    }

    private void symbol(TextView v, int icon, int size) {
        v.setCompoundDrawablesRelative(glyph(icon, size, v.getCurrentTextColor()),null,null,null);
        v.setCompoundDrawablePadding(dp(7));
    }

    private Button button(String value, boolean strong, Runnable click) {
        Button b = new Button(this);
        b.setText(value);
        b.setAllCaps(false);
        b.setTextSize(16);
        b.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        b.setLetterSpacing(-.015f);
        b.setMinWidth(0);
        b.setMinimumWidth(dp(48));
        b.setMinHeight(dp(50));
        b.setPadding(dp(13), dp(9), dp(13), dp(9));
        Glass.interactive(b, strong ? ACTION : BUTTON, 26);
        b.setTextColor(strong ? WHITE : TEAL);
        b.setOnClickListener(v -> { if (!busy) click.run(); });
        return b;
    }

    private Button iconButton(int icon, String description, int color, Runnable task) {
        Button b = button("", false, task);
        b.setContentDescription(description);
        b.setTooltipText(description);
        b.setPadding(dp(13),0,dp(13),0);
        b.setCompoundDrawablesRelative(glyph(icon,22,color),null,null,null);
        return b;
    }

    private Button action(String value, int icon, boolean strong, Runnable click) {
        Button b = button(value,strong,click);
        b.setPadding(dp(14),dp(11),dp(14),dp(11));
        symbol(b,icon,20);
        return b;
    }

    private EditText field(String hint, boolean multiple) {
        EditText input = new EditText(this);
        input.setSaveEnabled(false);
        input.setHint(hint);
        input.setTextSize(multiple ? 18 : 16);
        input.setTextColor(INK);
        input.setHintTextColor(MUTED);
        input.setSingleLine(!multiple);
        input.setImeOptions(EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING);
        input.setMinHeight(dp(52));
        input.setPadding(dp(17), dp(14), dp(17), dp(14));
        apply(input, multiple ? PAPER : CARD, multiple ? 25 : 26, 3);
        return input;
    }

    private void watch(EditText input, Runnable changed) {
        input.addTextChangedListener(new TextWatcher() {
            public void beforeTextChanged(CharSequence s, int start, int length, int after) {}
            public void onTextChanged(CharSequence s, int start, int before, int count) {}
            public void afterTextChanged(Editable s) { changed.run(); }
        });
    }

    private void hideKeyboard() {
        getSystemService(InputMethodManager.class).hideSoftInputFromWindow(root.getWindowToken(),0);
    }

    private void showKeyboard(EditText input) {
        input.requestFocus();
        input.post(() -> {
            if (input.hasFocus() && input.isAttachedToWindow())
                getSystemService(InputMethodManager.class).showSoftInput(input,InputMethodManager.SHOW_IMPLICIT);
        });
    }

    private LinearLayout sheetBody(String title) {
        LinearLayout box = column();
        box.setPadding(dp(20), dp(18), dp(20), dp(20));
        TextView headline = title(title);
        headline.setTextSize(25);
        box.addView(headline);
        return box;
    }

    private void showSheet(LinearLayout box) {
        hideKeyboard();
        Dialog dialog = new Dialog(this, R.style.Sheet);
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
        ScrollView scroll = new ScrollView(this);
        scroll.addView(box, FILL, WRAP);
        scroll.setVerticalScrollBarEnabled(false);
        dialog.setContentView(scroll);
        dialog.setCanceledOnTouchOutside(true);
        Glass.sheet(dialog);
        modal = dialog;
        dialog.show();
        sizeSheet(dialog);
        arrive(box,0);
    }

    private void sizeSheet(Dialog dialog) {
        Window window = dialog.getWindow();
        if (window == null) return;
        int inner = root.getWidth() - root.getPaddingLeft() - root.getPaddingRight();
        window.setLayout(inner <= dp(40) ? WRAP : Math.min(dp(460), inner - dp(30)), WRAP);
        window.setGravity(Gravity.CENTER);
    }

    private void dismiss() { if (modal != null) modal.dismiss(); }

    private void confirm(String title, String body, String action, Runnable ok) {
        LinearLayout box = sheetBody(title);
        TextView message = label(body, 16, MUTED);
        message.setLineSpacing(dp(3),1);
        box.addView(message,spaced(6));
        Button yes = button(action,true, () -> { dismiss(); ok.run(); });
        box.addView(yes,spaced(18));
        box.addView(button("Cancel",false,this::dismiss),spaced(10));
        showSheet(box);
    }

    private void information(String title, String details) {
        LinearLayout box = sheetBody(title);
        TextView message = label(details,16,MUTED);
        message.setLineSpacing(dp(4),1);
        box.addView(message,spaced(6));
        box.addView(button("Got it", true, this::dismiss),spaced(16));
        showSheet(box);
    }

    private void showLibrary(boolean selecting) {
        reset();
        current = null;
        session = null;
        editor = null;
        received = false;
        choosing = selecting;
        selection.clear();

        LinearLayout brandRow = row();
        ImageView mark = new ImageView(this);
        mark.setImageResource(R.drawable.mark);
        mark.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        brandRow.addView(mark,dp(27),dp(30));
        TextView name = label(" koggguard",21,INK);
        name.setTypeface(Typeface.DEFAULT_BOLD);
        name.setLetterSpacing(-.04f);
        brandRow.addView(name,wide());
        TextView local = label("On device",13,TEAL);
        local.setPadding(dp(12),dp(8),dp(12),dp(8));
        symbol(local,R.drawable.ic_lock,15);
        apply(local,CARD,20,1);
        brandRow.addView(local);
        brand = brandRow;
        screen.addView(brandRow);

        LinearLayout line = row();
        TextView pageName = title(selecting ? "Select drafts" : "Drafts");
        if (selecting) pageName.setTextSize(27);
        line.addView(pageName,wide());
        TextView count = label("",15,MUTED);
        line.addView(count);
        heading = line;
        screen.addView(line,spaced(10));

        EditText search = field("Search drafts",false);
        search.setImeOptions(EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING | EditorInfo.IME_ACTION_SEARCH);
        search.setOnEditorActionListener((v,id,event) -> {
            if (id != EditorInfo.IME_ACTION_SEARCH) return false;
            hideKeyboard();
            return true;
        });
        search.setPaddingRelative(dp(16),dp(10),dp(50),dp(10));
        symbol(search,R.drawable.ic_search,20);
        FrameLayout find = new FrameLayout(this);
        find.setClipChildren(false);
        find.addView(search,FILL,WRAP);
        Button clear = iconButton(R.drawable.ic_close,"Clear search",TEAL, () -> search.setText(""));
        clear.setElevation(dp(4));
        FrameLayout.LayoutParams anchor = new FrameLayout.LayoutParams(dp(48),dp(48),Gravity.END|Gravity.CENTER_VERTICAL);
        anchor.setMarginEnd(dp(3));
        find.addView(clear,anchor);
        if (!library.isEmpty()) screen.addView(find,spaced(8));

        ListView rows = new ListView(this);
        rows.setDivider(null);
        rows.setDividerHeight(dp(11));
        rows.setPadding(0,dp(12),0,dp(15));
        rows.setClipToPadding(false);
        rows.setVerticalScrollBarEnabled(false);
        rows.setSelector(android.R.color.transparent);
        rows.setOnScrollListener(new android.widget.AbsListView.OnScrollListener() {
            public void onScrollStateChanged(android.widget.AbsListView v, int state) {
                if (state == SCROLL_STATE_TOUCH_SCROLL) hideKeyboard();
            }
            public void onScroll(android.widget.AbsListView v, int first, int shown, int total) {}
        });
        ScrollView empty = new ScrollView(this);
        empty.setFillViewport(true);
        LinearLayout landscape = column();
        landscape.setGravity(Gravity.CENTER);
        landscape.setPadding(dp(4),dp(12),dp(4),dp(18));
        LinearLayout invitation = column();
        invitation.setGravity(Gravity.CENTER);
        invitation.setPadding(dp(20),dp(21),dp(20),dp(24));
        apply(invitation,CARD,32,7);
        boolean first = library.isEmpty();
        ImageView pages = new ImageView(this);
        pages.setImageResource(first ? R.drawable.pages : R.drawable.ic_search);
        pages.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        intro = pages;
        invitation.addView(pages,dp(first ? 165 : 36),dp(first ? 119 : 36));
        TextView hint = title(first ? "Your first draft" : "No matches");
        hint.setGravity(Gravity.CENTER);
        hint.setTextSize(24);
        invitation.addView(hint,spaced(6));
        TextView desc = label(first ? "Write here or share text from another app. Your drafts stay on this device."
                : "Try another word or clear the search.",16,MUTED);
        desc.setGravity(Gravity.CENTER);
        desc.setLineSpacing(dp(3),1);
        invitation.addView(desc);
        landscape.addView(invitation,FILL,WRAP);
        empty.addView(landscape,FILL,WRAP);
        rows.setEmptyView(empty);
        screen.addView(rows,tall());
        screen.addView(empty,tall());

        LinearLayout dock = row();
        dock.setPadding(dp(7),dp(7),dp(7),dp(7));
        apply(dock,CARD,34,8);
        lower = dock;
        Button pickAll = button("Select all",false, () -> {
            boolean clearItems = allVisibleSelected();
            for (Draft d : cards.matches) {
                if (clearItems) selection.remove(d.id);
                else selection.add(d.id);
            }
            refresh();
        });
        Button export = button("Export",true,this::exportSelected);
        if (selecting) {
            dock.addView(iconButton(R.drawable.ic_close,"Cancel selection",TEAL,() -> showLibrary(false)),dp(48),dp(48));
            LinearLayout.LayoutParams middle = wide();
            middle.setMargins(dp(6),0,dp(6),0);
            dock.addView(pickAll,middle);
            dock.addView(export,wide());
        } else {
            LinearLayout.LayoutParams left = wide();
            left.setMarginEnd(dp(8));
            transferAction = action("Transfer",R.drawable.ic_swap,false,this::transferMenu);
            newAction = action("New draft",R.drawable.ic_write,true, () -> edit(new Draft(0,"",0),false));
            iconsVisible = true;
            dock.addView(transferAction,left);
            dock.addView(newAction,wide());
        }
        screen.addView(dock,spaced(6));
        cards = new Cards();
        rows.setAdapter(cards);
        rows.setOnItemClickListener((parent, view, pos, id) -> {
            if (busy || cards == null || pos >= cards.getCount()) return;
            Draft draft = cards.getItem(pos);
            if (selecting) {
                if (!selection.add(draft.id)) selection.remove(draft.id);
                refresh();
            } else edit(draft,false);
        });
        update = () -> {
            cards.filter(search.getText().toString());
            clear.setVisibility(search.length()==0 ? View.GONE : View.VISIBLE);
            if (selecting) {
                pickAll.setText(allVisibleSelected() ? "Deselect" : search.length()==0 ? "Select all" : "All shown");
                export.setText("Export ("+selection.size()+")");
                count.setText(selection.size() + " selected");
            } else {
                int n = cards.matches.size();
                count.setText(first ? "" : n + (n==1 ? " draft" : " drafts"));
            }
        };
        watch(search,this::refresh);
        refresh();
        arrive(heading,0);
        arrive(first ? empty : rows,40);
        arrive(dock,75);
    }

    private Cards cards;
    private Runnable update;
    private void refresh() { if (update != null) update.run(); }
    private boolean allVisibleSelected() {
        if (cards == null || cards.matches.isEmpty()) return false;
        for (Draft d : cards.matches) if (!selection.contains(d.id)) return false;
        return true;
    }

    private final class Cards extends BaseAdapter {
        final List<Draft> matches = new ArrayList<>();
        final DateFormat date = DateFormat.getDateTimeInstance(DateFormat.MEDIUM,DateFormat.SHORT);
        String term = "";
        void filter(String query) {
            term = query.trim();
            matches.clear();
            for (Draft draft : library) if (term.isEmpty() || draft.matches(term)) matches.add(draft);
            notifyDataSetChanged();
        }
        public int getCount() { return matches.size(); }
        public Draft getItem(int i) { return matches.get(i); }
        public long getItemId(int i) { return getItem(i).id; }
        public View getView(int i, View recycled, ViewGroup parent) {
            LinearLayout card = (LinearLayout)recycled;
            if (card == null) {
                card = column();
                card.setPadding(dp(17),dp(11),dp(17),dp(13));
                TextView excerpt = label("",17,INK);
                excerpt.setLineSpacing(dp(3),1);
                excerpt.setMaxLines(3);
                excerpt.setEllipsize(TextUtils.TruncateAt.END);
                card.addView(excerpt);
                TextView details = label("",13,MUTED);
                card.addView(details,spaced(5));
            }
            Draft draft = getItem(i);
            boolean picked = selection.contains(draft.id);
            TextView excerpt = (TextView)card.getChildAt(0), details = (TextView)card.getChildAt(1);
            excerpt.setText(LayoutPolicy.preview(draft.text,term));
            details.setText((picked ? "Selected   ·   " : "") + date.format(new Date(draft.time)));
            details.setCompoundDrawablePadding(dp(6));
            int end = choosing ? picked ? R.drawable.ic_check : R.drawable.ic_circle : R.drawable.ic_open;
            details.setCompoundDrawablesRelative(glyph(R.drawable.ic_clock,15,MUTED),null,glyph(end,19,TEAL),null);
            card.setSelected(picked);
            apply(card,picked ? CHOSEN : CARD,23,3);
            return card;
        }
    }

    private final Runnable autosave = () -> save(false);

    private void edit(Draft draft, boolean share) {
        reset();
        current = draft;
        session = new EditorSession(draft, share);
        received = share;
        saveFailed = false;
        LinearLayout bar = row();
        bar.addView(iconButton(R.drawable.ic_back,"Return to library",TEAL,this::onBackPressed),dp(48),dp(48));
        TextView name = title(share ? "Shared text" : draft.id == 0 ? "New draft" : "Edit draft");
        name.setTextSize(21);
        name.setGravity(Gravity.CENTER);
        name.setMaxLines(2);
        name.setEllipsize(TextUtils.TruncateAt.END);
        bar.addView(name,wide());
        Button done = button("Save",true,() -> save(true));
        // A tap during a background write must queue the current text, not be ignored.
        done.setOnClickListener(v -> save(true));
        bar.addView(done);
        screen.addView(bar);
        editor = field("Start writing…",true);
        editor.setGravity(Gravity.TOP | Gravity.START);
        editor.setLineSpacing(dp(5),1);
        editor.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE
                | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        editor.setText(draft.text);
        editor.setSelection(draft.text.length());
        LinearLayout.LayoutParams pad = tall();
        pad.setMargins(0, dp(10),0,dp(10));
        screen.addView(editor,pad);
        LinearLayout footer = row();
        lower = footer;
        editorState = label(share ? "Review, then save." :
                draft.id == 0 ? "Autosaves on device" : "Saved on device",14,TEAL);
        editorState.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        editorState.setPaddingRelative(dp(2),0,dp(8),0);
        footer.addView(editorState,wide());
        footer.addView(iconButton(R.drawable.ic_copy,"Copy draft",TEAL,this::copy),dp(48),dp(48));
        LinearLayout.LayoutParams last = new LinearLayout.LayoutParams(dp(48),dp(48));
        last.setMarginStart(dp(9));
        footer.addView(iconButton(R.drawable.ic_delete,"Delete draft",WARNING,this::delete),last);
        screen.addView(footer);
        EditText source = editor;
        watch(source, () -> {
            if (editor != source) return;
            editor.removeCallbacks(autosave);
            saveFailed = false;
            if (editor.length() > Transfer.MAX_CHARS) editorState.setText("Too long to save");
            else if (received) editorState.setText("Tap Save to keep this text.");
            else {
                editorState.setText("Unsaved edits");
                editor.postDelayed(autosave,750);
            }
        });
        arrive(bar,0);
        arrive(editor,30);
        arrive(footer,65);
        if (!share && draft.id == 0) showKeyboard(editor);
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
        if (editor == null || (busy && !session.writing()) || (received && !leave)) return;
        editor.removeCallbacks(autosave);
        String text = editor.getText().toString();
        if (!Transfer.valid(text)) {
            editorState.setText("Enter 1 to 131,072 characters.");
            if (leave) notice("Enter 1 to 131,072 characters.");
            return;
        }
        if (!session.writing() && current.id != 0 && current.text.equals(text)) {
            if (leave) showLibrary(false);
            else editorState.setText("Saved on device");
            return;
        }
        int used = Transfer.size(library) - (current.id == 0 ? 0 : current.text.length());
        if (used + text.length() > Transfer.MAX_TOTAL ||
                (current.id == 0 && library.size() >= Transfer.MAX_ITEMS)) {
            saveFailed = true;
            notice("Library full. Copy your edits before leaving.");
            editorState.setText("Library full");
            return;
        }
        EditorSession target = session;
        EditorSession.Write request = target.request(text, leave);
        if (leave) editor.setEnabled(false);
        if (request == null) return; // The same revision is already queued.
        editorState.setText("Saving…");
        setBusy(true);
        submit(() -> target.persist(request, db::save), saved -> {
            if (target != session) return;
            if (saved != null) {
                library.remove(current);
                library.add(0, saved);
                current = saved;
            }
            if (!target.complete(request)) return;
            setBusy(false);
            editor.setEnabled(true);
            if (saved == null) {
                saveFailed = true;
                notice("Save failed. Copy your edits or retry.");
                editorState.setText("Save failed");
                return;
            }
            saveFailed = false;
            received = false;
            if (!editor.getText().toString().equals(text)) {
                editorState.setText("Unsaved edits");
                editor.removeCallbacks(autosave);
                editor.postDelayed(autosave, 500);
            } else if (request.leave) showLibrary(false);
            else editorState.setText("Saved on device");
        });
    }

    private void delete() {
        editor.removeCallbacks(autosave);
        confirm("Delete this draft?", "This removes it from this device, including the latest edits.",
                "Delete", () -> {
            if (current.id == 0) { showLibrary(false); return; }
            editor.setEnabled(false);
            run(() -> { db.delete(current.id); return true; }, ok -> {
                library.remove(current);
                showLibrary(false);
            }, () -> {
                editor.setEnabled(true);
                if (!received) editor.postDelayed(autosave, 750);
                notice("Could not delete this draft.");
            });
        });
        modal.setOnDismissListener(dialog -> {
            if (!isDestroyed() && editor != null && !received && !busy) editor.postDelayed(autosave, 750);
        });
    }


    private void transferMenu() {
        LinearLayout box = sheetBody("Encrypted transfer");
        box.addView(label("Use a passphrase to move text between devices.",15,MUTED));
        box.addView(action("Import a backup",R.drawable.ic_incoming,false, () -> {
            dismiss();
            pick(IMPORT);
        }),spaced(15));
        box.addView(action("Export selected drafts",R.drawable.ic_outgoing,false, () -> {
            dismiss();
            if (library.isEmpty()) notice("Save a draft first.");
            else showLibrary(true);
        }),spaced(10));
        box.addView(action("Merge and export",R.drawable.ic_swap,false, () -> {
            dismiss();
            pick(MERGE);
        }),spaced(10));
        box.addView(action("How transfers work",R.drawable.ic_info,false, () -> {
            dismiss();
            information("Move text between devices",
                "Export creates an encrypted .koggguard file. Open it on the other device using the same passphrase.\n\n"
                + "Merge and export adds unique text from a backup to this phone, then offers to export the combined library. Changed versions stay separate. Deletions stay local.\n\n"
                + "Backups can be up to 12 MiB. Images are skipped. File transfers run only when you start them.");
        }),spaced(10));
        box.addView(button("Close",true,this::dismiss),spaced(18));
        showSheet(box);
    }
    private void pick(int action) {
        Intent picker = new Intent(action == EXPORT ? Intent.ACTION_CREATE_DOCUMENT : Intent.ACTION_OPEN_DOCUMENT);
        picker.addCategory(Intent.CATEGORY_OPENABLE);
        picker.setType(action == EXPORT ? "application/octet-stream" : "*/*");
        if (action == EXPORT)
            picker.putExtra(Intent.EXTRA_TITLE, "koggguard-" + System.currentTimeMillis() + ".koggguard");
        picking = true;
        try { startActivityForResult(picker, action); }
        catch (RuntimeException error) {
            picking = false;
            pendingFile = null;
            notice("No document picker available.");
        }
    }

    @Override protected void onActivityResult(int action, int result, Intent data) {
        super.onActivityResult(action, result, data);
        picking = false;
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
            information("No new drafts", details);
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
        LinearLayout box = sheetBody(creating ? "Encrypt " + selected + (selected == 1 ? " draft" : " drafts") : "Open backup");
        box.addView(label(creating ? "Use at least 12 characters. Lost passphrases cannot be recovered."
                : "Enter the passphrase used to export this file.",15,MUTED));
        EditText key = field("Passphrase",false), repeat = field("Repeat passphrase",false);
        for (EditText input : new EditText[]{key,repeat}) {
            input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
            input.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        }
        box.addView(key,spaced(12));
        if (creating) box.addView(repeat,spaced(10));
        Button confirm = button(creating ? "Encrypt" : "Preview",true, () -> {
            if (key.length() == 0 || (creating && key.getText().toString().trim().length() < 12)) {
                key.setError(creating ? "Use at least 12 characters" : "Enter your passphrase");
                key.requestFocus();
                return;
            }
            if (creating && !TextUtils.equals(key.getText(),repeat.getText())) {
                repeat.setError("Passphrases must match");
                repeat.requestFocus();
                return;
            }
            char[] password = new char[key.length()];
            key.getText().getChars(0,key.length(),password,0);
            dismiss();
            submit.accept(password);
        });
        box.addView(confirm,spaced(18));
        box.addView(button("Cancel",false,this::dismiss),spaced(10));
        showSheet(box);
        modal.setOnDismissListener(d -> { key.setText(""); repeat.setText(""); });
    }
}

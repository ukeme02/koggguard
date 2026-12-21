using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Imaging;
#if UI
// Exercise the real command handlers without opening dialogs or touching the system clipboard.
using Clipboard = Koggguard.UiChecks.TestClipboard;
using MessageBox = Koggguard.UiChecks.TestPrompts;
#endif

[assembly: AssemblyProduct("koggguard")]
[assembly: AssemblyTitle("koggguard for Windows")]
[assembly: AssemblyVersion("0.2.1.0")]
[assembly: AssemblyFileVersion("0.2.1.0")]

namespace Koggguard
{
    internal static class Program
    {
        [STAThread]
        public static int Main()
        {
            try
            {
                var app = Views.Start();
                var root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "koggguard");
                using (var library = new Library(root))
                {
                    var editor = new Editor(library, true);
                    return app.Run(editor.Window);
                }
            }
            catch (Exception)
            {
                MessageBox.Show("Could not open koggguard. Close any other copy and check the library in your Windows profile. Your existing library will not be reset.",
                                "koggguard", MessageBoxButton.OK, MessageBoxImage.Error);
                return 1;
            }
        }
    }

    internal static class Views
    {
        static object Load(string name)
        {
            using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(name + ".xaml"))
                return XamlReader.Load(stream);
        }

        internal static Application Start()
        {
            var app = new Application();
            app.Resources = (ResourceDictionary)Load("Theme");
            Glass.EnableButtons();
            return app;
        }

        internal static Window Open(string name)
        {
            var window = (Window)Load(name);
            using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("mark.png"))
            {
                var bitmap = BitmapFrame.Create(stream, BitmapCreateOptions.PreservePixelFormat, BitmapCacheOption.OnLoad);
                bitmap.Freeze();
                window.Icon = bitmap;
            }
            window.Width = Math.Min(window.Width, SystemParameters.WorkArea.Width);
            window.Height = Math.Min(window.Height, SystemParameters.WorkArea.Height);
            Glass.Attach(window, name == "Sync");
            return window;
        }

        internal static void Activate(Button button, bool active)
        {
            if (active)
            {
                button.SetResourceReference(Control.BackgroundProperty, "Pressed");
                button.SetResourceReference(Control.BorderBrushProperty, "Rim");
                button.SetResourceReference(Control.ForegroundProperty, "OnPressed");
            }
            else
            {
                button.Background = button.BorderBrush = Brushes.Transparent;
                button.SetResourceReference(Control.ForegroundProperty, "Ink");
            }
            System.Windows.Automation.AutomationProperties.SetItemStatus(button, active ? "Selected" : "");
        }

        internal static void Failure(Window owner, Exception error, string fallback)
        {
            MessageBox.Show(owner, error is InvalidDataException ? error.Message : fallback, "koggguard",
                            MessageBoxButton.OK, MessageBoxImage.Warning);
        }
    }

    internal sealed class Editor
    {
        readonly Library library;
        readonly ListBox list;
        readonly TextBox title, body, search;
        Entry active;
        byte[] png;
        string initialTitle, initialBody;
        bool adjusting, previewing;
        int filter;
        internal readonly Window Window;

        T Get<T>(string name) { return (T)Window.FindName(name); }
        Button Button(string name) { return Get<Button>(name); }
        TextBlock Label(string name) { return Get<TextBlock>(name); }
        void Status(string text) { Label("Status").Text = text; }
        const string Local = "Saved items stay on this PC under your Windows account.";

        internal Editor(Library db, bool enableShortcut)
        {
            library = db;
            Window = Views.Open("Main");
            Get<Image>("Mark").Source = Window.Icon;
            title = Get<TextBox>("Title");
            body = Get<TextBox>("Body");
            search = Get<TextBox>("Search");
            list = Get<ListBox>("List");
            Button("New").Click += delegate { NewDraft(); };
            Button("Save").Click += delegate { Save(); };
            Button("Copy").Click += delegate { Copy(body.Text, png); };
            Button("Delete").Click += delegate { Delete(); };
            Button("Paste").Click += delegate { PreviewClipboard(); };
            Button("Files").Click += delegate { Files(); };
            Button("All").Click += delegate { Filter(0); };
            Button("Drafts").Click += delegate { Filter(1); };
            Button("Images").Click += delegate { Filter(2); };
            title.TextChanged += delegate { if (!adjusting) Update(); };
            body.TextChanged += delegate { if (!adjusting) Update(); };
            search.TextChanged += delegate { if (!adjusting) Refresh(); };
            search.PreviewKeyDown += PickerKeys;
            list.SelectionChanged += delegate {
                var next = list.SelectedItem as Entry;
                if (adjusting || next == null || next == active) return;
                if (Leave()) Open(next, false);
                else Refresh();
            };
            list.PreviewKeyDown += delegate(object s, KeyEventArgs e) {
                if (e.Key == Key.Enter && list.SelectedItem is Entry)
                {
                    e.Handled = true;
                    Copy(body.Text, png);
                }
            };
            Window.PreviewKeyDown += Shortcuts;
            Window.Closing += delegate(object s, System.ComponentModel.CancelEventArgs e) { e.Cancel = !Leave(); };
            Label("Shortcut").Text = "Ctrl + Alt + K    ·    Quick picker";
            if (enableShortcut) Window.SourceInitialized += delegate { Register(); };
            Open(db.Items.FirstOrDefault(), false);
            Filter(0);
            if (db.Items.Count == 0) Window.Loaded += delegate { body.Focus(); };
        }

        bool Dirty
        {
            get { return previewing || title.Text != initialTitle || body.Text != initialBody; }
        }

        void Update()
        {
            bool image = png != null;
            Label("TitleHint").Text = image ? "Untitled screenshot" : "Untitled draft";
            Label("TitleHint").Visibility = title.Text.Length == 0 ? Visibility.Visible : Visibility.Hidden;
            Label("BodyHint").Text = image ? "Add an optional note…" : "Start writing here, or preview text or a screenshot from your clipboard.";
            Label("BodyHint").Visibility = body.Text.Length == 0 ? Visibility.Visible : Visibility.Hidden;
            Label("Category").Text = previewing ? "Clipboard preview" : image ? "Screenshot" : "Draft";
            Label("State").Text = Dirty ? "Unsaved" : active == null ? "New" :
                "Saved " + DateTimeOffset.FromUnixTimeMilliseconds(active.Updated).LocalDateTime.ToString("d MMM yyyy · HH:mm");
            Button("Save").Content = image ? "Save image" : "Save draft";
            Button("Copy").Content = image ? "Copy image" : "Copy text";
            Button("Copy").IsEnabled = image || body.Text.Length > 0;
            Button("Save").IsEnabled = Dirty && (image || !String.IsNullOrWhiteSpace(body.Text));
            Button("Delete").Content = active == null ? "Discard" : "Delete";
            Button("Delete").Visibility = active != null || Dirty ? Visibility.Visible : Visibility.Hidden;
            Status(previewing ? "Preview only. Choose Save to add this item to your library." :
                   Dirty ? "Ctrl + S saves these changes to this PC." : Local);
        }

        internal void Open(Entry item, bool preview)
        {
            var data = item == null ? null : item.Png;
            BitmapSource bitmap;
            try { bitmap = data == null ? null : Screenshots.Decode(data); }
            catch
            {
                MessageBox.Show(Window, "This screenshot could not be previewed. The saved item is unchanged.", "koggguard");
                Refresh();
                return;
            }
            adjusting = true;
            active = preview ? null : item;
            previewing = preview;
            png = data;
            Get<Image>("Preview").Source = bitmap;
            Get<RowDefinition>("ImageHeight").Height = data == null ? new GridLength(0) : new GridLength(3,GridUnitType.Star);
            // Prevent Undo reaching across items, including a discarded preview.
            title.IsUndoEnabled = body.IsUndoEnabled = false;
            title.Text = item == null ? "" : item.Title;
            body.Text = item == null ? "" : item.Body;
            title.IsUndoEnabled = body.IsUndoEnabled = true;
            initialTitle = title.Text;
            initialBody = body.Text;
            title.CaretIndex = body.CaretIndex = 0;
            body.ScrollToHome();
            list.SelectedItem = active;
            adjusting = false;
            Update();
            Glass.Reveal(Get<Grid>("Document"), 5);
        }

        void Refresh()
        {
            adjusting = true;
            var q = search.Text.Trim();
            var found = library.Items.Where(e => (filter == 0 || (filter == 2) == e.IsImage) && e.Matches(q)).ToList();
            list.ItemsSource = found;
            // WPF ignores a SelectedItem outside ItemsSource, leaving the
            // cancelled destination highlighted if the draft is filtered out.
            list.SelectedItem = found.Contains(active) ? active : null;
            Get<StackPanel>("EmptyPane").Visibility = found.Count > 0 ? Visibility.Collapsed : Visibility.Visible;
            Label("Empty").Text = found.Count > 0 ? "" : library.Items.Count == 0 ?
                "Saved drafts and screenshots will appear here." : "No matches. Try a different search or filter.";
            Label("SearchHint").Visibility = search.Text.Length == 0 ? Visibility.Visible : Visibility.Hidden;
            Label("Count").Text = found.Count + (found.Count == 1 ? " item" : " items");
            adjusting = false;
        }

        void Filter(int index)
        {
            if (filter != index) Glass.Reveal(list, 4);
            filter = index;
            Views.Activate(Button("All"), index == 0);
            Views.Activate(Button("Drafts"), index == 1);
            Views.Activate(Button("Images"), index == 2);
            Refresh();
        }

        void Reveal(Entry item)
        {
            search.Clear();
            Filter(0);
            Open(item, false);
            if (item != null) list.ScrollIntoView(item);
        }

        void NewDraft()
        {
            if (!Leave()) return;
            Reveal(null);
            body.Focus();
        }

        bool Save()
        {
            if (!Dirty) return true;
            if (png == null && String.IsNullOrWhiteSpace(body.Text))
            {
                Status("Add some text before saving.");
                body.Focus();
                return false;
            }
            var item = new Entry { Title = title.Text.Trim(), Png = png, Body = body.Text };
            // A title-only change should preserve the line endings of imported text.
            if (active != null && body.Text == initialBody) item.Body = active.Body;
            try { library.Commit(new [] {item}.Concat(library.Items.Where(x => x != active))); }
            catch (Exception e)
            {
                Views.Failure(Window, e, "Could not save this item. Check local disk space and try again.");
                return false;
            }
            // Keep editing in place. Reopening would reset undo, caret,
            // selection and the current search.
            active = item;
            previewing = false;
            if (title.Text != item.Title) title.Text = item.Title;
            initialTitle = title.Text;
            initialBody = body.Text;
            Refresh();
            if (list.SelectedItem != null) list.ScrollIntoView(item);
            Update();
            Status("Saved to your local library.");
            return true;
        }

        bool Leave()
        {
            if (!Dirty) return true;
            var choice = MessageBox.Show(Window, "Save your changes before continuing? Choose No to discard this edit.",
                "koggguard", MessageBoxButton.YesNoCancel, MessageBoxImage.Question, MessageBoxResult.Cancel);
            return choice == MessageBoxResult.No || (choice == MessageBoxResult.Yes && Save());
        }

        internal void Remove(Entry item)
        {
            if (item != null) library.Commit(library.Items.Where(e => e != item));
            Reveal(library.Items.FirstOrDefault());
        }

        void Delete()
        {
            bool existing = active != null;
            if (MessageBox.Show(Window, existing ? "Delete this item and any unsaved edits from this PC? This cannot be undone." :
                "Discard this unsaved item?", "koggguard", MessageBoxButton.YesNo, MessageBoxImage.Warning, MessageBoxResult.No) != MessageBoxResult.Yes) return;
            try { Remove(active); Status(existing ? "Deleted from this PC." : "Unsaved item discarded."); }
            catch (Exception e) { Views.Failure(Window, e, "Could not remove this item. Try again."); }
        }

        void PreviewClipboard()
        {
            Entry item;
            try
            {
                if (Clipboard.ContainsImage()) item = new Entry { Png = Screenshots.Encode(Clipboard.GetImage()) };
                else if (Clipboard.ContainsText())
                {
                    string text = Clipboard.GetText();
                    if (text.Length > Entry.MaxChars || String.IsNullOrWhiteSpace(text))
                        throw new InvalidDataException("Choose nonempty text up to one million characters.");
                    item = new Entry { Body = text };
                }
                else { Status("Copy text or a screenshot first, then preview it here."); return; }
            }
            catch (Exception e)
            {
                Views.Failure(Window, e, "Could not read the clipboard. Copy the item again and retry.");
                return;
            }
            if (!Leave()) return;
            Open(item, true);
            title.Focus();
        }

        void Copy(string text, byte[] image)
        {
            // Enter in the picker can run even when Copy text is disabled.
            if (image == null && String.IsNullOrEmpty(text))
            {
                Status("No text to copy. The clipboard is unchanged.");
                return;
            }
            try
            {
                if (image != null) Clipboard.SetImage(Screenshots.Decode(image));
                else Clipboard.SetText(text);
                Status(image == null ? "Text copied. Paste it into your app." : "Image copied. Paste it into your app.");
            }
            catch { Status("Could not copy. Wait a moment and try again."); }
        }

        void Files()
        {
            if (!Leave()) return;
            if (Dirty) Reveal(active);
            var sync = new SyncDialog(library, active);
            sync.Window.Owner = Window;
            if (sync.Window.ShowDialog() == true)
            {
                if (sync.First != null) Reveal(sync.First);
                Status(sync.Result);
            }
        }

        void Shortcuts(object sender, KeyEventArgs e)
        {
            if (Keyboard.Modifiers != ModifierKeys.Control) return;
            if (e.Key == Key.S) Save();
            else if (e.Key == Key.N) NewDraft();
            else if (e.Key == Key.F) FocusSearch();
            else return;
            e.Handled = true;
        }

        void FocusSearch()
        {
            search.Focus();
            search.SelectAll();
            Status("Type to filter. Use ↑ or ↓ to choose an item, then Enter to copy.");
        }

        void PickerKeys(object sender, KeyEventArgs e)
        {
            if (e.Key == Key.Escape) { search.Clear(); e.Handled = true; return; }
            if (list.Items.Count == 0 || (e.Key != Key.Down && e.Key != Key.Up && e.Key != Key.Enter)) return;
            e.Handled = true;
            int index = list.SelectedIndex;
            if (e.Key == Key.Enter)
            {
                var chosen = (Entry)list.Items[Math.Max(index, 0)];
                if (chosen == active) Copy(body.Text, png);
                else Copy(chosen.Body, chosen.Png);
                return;
            }
            list.SelectedIndex = index < 0 ? 0 : Math.Min(list.Items.Count - 1, Math.Max(0, index + (e.Key == Key.Down ? 1 : -1)));
            if (list.SelectedItem != null) list.ScrollIntoView(list.SelectedItem);
        }

        [DllImport("user32.dll")] static extern bool RegisterHotKey(IntPtr hwnd, int id, uint modifiers, uint key);
        [DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr hwnd, int id);
        const int PickerId = 0x4B47;
        void Register()
        {
            var handle = new WindowInteropHelper(Window).Handle;
            // MOD_CONTROL | MOD_ALT | MOD_NOREPEAT. No keyboard or clipboard hook.
            if (!RegisterHotKey(handle, PickerId, 0x4003, 0x4B))
            {
                Label("Shortcut").Text = "Shortcut busy    ·    Ctrl + F here";
                return;
            }
            HwndSource.FromHwnd(handle).AddHook(OnMessage);
            Window.Closed += delegate { UnregisterHotKey(handle, PickerId); };
        }
        IntPtr OnMessage(IntPtr hwnd, int message, IntPtr id, IntPtr key, ref bool handled)
        {
            if (message == 0x0312 && id.ToInt32() == PickerId)
            {
                handled = true;
                if (Window.WindowState == WindowState.Minimized) Window.WindowState = WindowState.Normal;
                Window.Activate();
                Filter(0);
                FocusSearch();
            }
            return IntPtr.Zero;
        }
    }
}

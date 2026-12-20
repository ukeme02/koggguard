using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using Microsoft.Win32;

namespace Koggguard
{
    internal sealed class SyncDialog
    {
        readonly Library db;
        readonly PasswordBox password, confirm;
        readonly CheckBox selectAll;
        readonly ListBox options;
        internal readonly Window Window;
        internal Entry First;
        internal string Result;
        const int Import = 0, Export = 1, Merge = 2;
        int mode;
        bool busy;
        T Get<T>(string name) { return (T)Window.FindName(name); }
        Button Button(string name) { return Get<Button>(name); }

        internal SyncDialog(Library library, Entry current)
        {
            db = library;
            Window = Views.Open("Sync");
            password = Get<PasswordBox>("Password");
            confirm = Get<PasswordBox>("Confirm");
            options = Get<ListBox>("Options");
            selectAll = Get<CheckBox>("All");
            foreach (var entry in db.Items.Where(e => !e.IsImage))
            {
                options.Items.Add(new CheckBox {
                    Tag = entry, ToolTip = entry.Snippet, Content = new TextBlock {
                        Text = entry.Name, TextTrimming = TextTrimming.CharacterEllipsis, MaxHeight = 21
                    },
                    IsChecked = entry == current, VerticalContentAlignment = VerticalAlignment.Center,
                    Margin = new Thickness(1,2,1,2)
                });
            }
            selectAll.Click += delegate {
                foreach (CheckBox box in options.Items) box.IsChecked = selectAll.IsChecked;
            };
            foreach (CheckBox box in options.Items)
                box.Click += delegate { selectAll.IsChecked = options.Items.Cast<CheckBox>().All(c => c.IsChecked == true); };
            Button("Export").IsEnabled = options.Items.Count > 0;
            Button("Import").Click += delegate { SetMode(Import); };
            Button("Export").Click += delegate { SetMode(Export); };
            Button("Merge").Click += delegate { SetMode(Merge); };
            Button("Continue").Click += async delegate { await Run(); };
            Window.Closing += delegate(object s, System.ComponentModel.CancelEventArgs e) { e.Cancel = busy; };
            Window.Closed += delegate { password.Clear(); confirm.Clear(); };
            SetMode(Import);
        }

        void SetMode(int newMode)
        {
            mode = newMode;
            Glass.Reveal(Get<StackPanel>("Pane"), 5);
            Views.Activate(Button("Import"), mode == Import);
            Views.Activate(Button("Export"), mode == Export);
            Views.Activate(Button("Merge"), mode == Merge);
            password.Clear();
            confirm.Clear();
            Get<StackPanel>("Selection").Visibility = Get<StackPanel>("ConfirmRow").Visibility =
                mode == Export ? Visibility.Visible : Visibility.Collapsed;
            Get<TextBlock>("Explain").Text = mode == Import ?
                "Open a file to review the import count. New text is added to your library. Existing items stay intact." :
                mode == Export ? "Choose the drafts to send. Use a new passphrase of at least 12 characters." :
                "Open an encrypted file to combine its text with all your local drafts. Save the result as a new file and open it on the other device. The file uses the same passphrase.";
            Get<TextBlock>("Limits").Text = mode == Export ?
                "Files are limited to 12 MiB. Keep your passphrase safe. It cannot be recovered." :
                "Up to 12 MiB. Duplicate text is skipped, different versions are kept and deletions never transfer.";
            Button("Continue").Content = mode == Export ? "Save new file…" : "Choose file…";
        }

        void Working(bool value)
        {
            busy = value;
            Window.IsEnabled = !value;
            Mouse.OverrideCursor = value ? Cursors.Wait : null;
        }

        string Destination()
        {
            var picker = new SaveFileDialog {
                Title = "Create a new encrypted file", DefaultExt = ".koggguard",
                Filter = "koggguard encrypted file|*.koggguard", AddExtension = true,
                FileName = "koggguard-" + DateTime.Now.ToString("yyyyMMdd-HHmmss") + ".koggguard",
                OverwritePrompt = false
            };
            if (picker.ShowDialog(Window) != true) return null;
            if (File.Exists(picker.FileName) || !picker.FileName.EndsWith(".koggguard", StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException("Choose a new filename ending in .koggguard. Existing files are left intact.");
            return picker.FileName;
        }

        async Task Write(List<Entry> texts, string phrase, string file)
        {
            Working(true);
            try
            {
                await Task.Run(delegate {
                    var bytes = Transfer.Export(texts, phrase);
                    // CreateNew fails closed even if a file appeared while encrypting.
                    using (var output = new FileStream(file, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                    {
                        output.Write(bytes, 0, bytes.Length);
                        output.Flush(true);
                    }
                });
            }
            finally { Working(false); }
        }

        async Task Run()
        {
            if (busy) return;
            bool written = false;
            try
            {
                var phrase = password.Password;
                if (phrase.Length == 0) throw new InvalidDataException("Enter the file passphrase.");
                if (mode != Import && phrase.Trim().Length < 12)
                    throw new InvalidDataException("Use at least 12 characters. To read an older short passphrase choose Import.");
                if (mode == Export)
                {
                    if (phrase != confirm.Password) throw new InvalidDataException("The passphrases do not match.");
                    var selected = options.Items.Cast<CheckBox>().Where(c => c.IsChecked == true).Select(c => (Entry)c.Tag).ToList();
                    if (selected.Count == 0) throw new InvalidDataException("Select at least one draft.");
                    var target = Destination();
                    if (target == null) return;
                    await Write(selected, phrase, target);
                    Result = selected.Count + " text items exported. Keep the file and passphrase safe.";
                }
                else
                {
                    var source = new OpenFileDialog { Title = "Read encrypted text",
                        Filter = "Encrypted koggguard files|*.koggguard;*.typoguard", CheckFileExists = true };
                    if (source.ShowDialog(Window) != true) return;
                    ImportPlan plan;
                    Working(true);
                    try { plan = await Task.Run(() => Transfer.Read(source.FileName, phrase)); }
                    finally { Working(false); }
                    var incoming = plan.SelectNew(db.Items);
                    var combined = db.Items.Concat(incoming).ToList();
                    int allText = combined.Count(e => !e.IsImage);
                    string summary = incoming.Count + " new text items to add on this PC\n" +
                        plan.Duplicates + " duplicates skipped\n" + plan.NonText + " non-text items skipped\n" +
                        plan.Skipped + " empty, oversized or unsupported items skipped";
                    if ((mode == Import && incoming.Count == 0) || allText == 0)
                    {
                        MessageBox.Show(Window, summary + "\n\nNo items changed.", "koggguard");
                        return;
                    }
                    if (mode == Merge) summary += "\n\nThe new file will contain " + allText +
                        " text items, including all saved local drafts. The source file stays intact.";
                    if (MessageBox.Show(Window, summary + "\n\nContinue?", "koggguard", MessageBoxButton.YesNo,
                        MessageBoxImage.Question, MessageBoxResult.No) != MessageBoxResult.Yes) return;
                    if (mode == Merge)
                    {
                        string target = Destination();
                        if (target == null) return;
                        await Write(combined, phrase, target);
                        written = true;
                    }
                    if (incoming.Count != 0)
                    {
                        db.Commit(combined);
                        First = incoming[0];
                    }
                    Result = incoming.Count + " new text items imported." + (written ? " Open the merged file on the other device." : "");
                }
                Window.DialogResult = true;
            }
            catch (Exception ex)
            {
                if (written) MessageBox.Show(Window, "The merged file was saved, but local changes could not be saved. Check free space and library limits before importing again.", "koggguard");
                else Views.Failure(Window, ex, "Could not complete the transfer. Check the file size, location and free space.");
            }
        }
    }
}

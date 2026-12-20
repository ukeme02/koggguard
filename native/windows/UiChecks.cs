using System;
using System.IO;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;

namespace Koggguard
{
    // Exercise the actual embedded views without registering a hotkey, showing
    // windows on the user's desktop or reading any real clipboard/history data.
    internal static class UiChecks
    {
        static void Check(bool success, string note)
        {
            if (!success) throw new Exception("Failed " + note);
            Console.WriteLine("  Pass   " + note);
        }
        static void Click(Window window, string name)
        {
            var button = (Button)window.FindName(name);
            if (!button.IsEnabled) throw new Exception("Disabled button " + name);
            button.RaiseEvent(new RoutedEventArgs(Button.ClickEvent, button));
        }

        static void Render(Window window, string path, int w, int h)
        {
            var content = (FrameworkElement)window.Content;
            var size = new Size(w, h);
            content.Measure(size);
            content.Arrange(new Rect(size));
            content.UpdateLayout();
            var bitmap = new RenderTargetBitmap(w, h, 96, 96, PixelFormats.Pbgra32);
            var background = new DrawingVisual();
            using (var canvas = background.RenderOpen())
                canvas.DrawRectangle(window.Background, null, new Rect(size));
            bitmap.Render(background);
            bitmap.Render(content);
            var output = new PngBitmapEncoder();
            output.Frames.Add(BitmapFrame.Create(bitmap));
            using (var file = File.Create(path)) output.Save(file);
        }

        internal static void Run(Library db, string destination)
        {
            var app = Views.Start();
            db.Commit(new Entry[0]);
            var editor = new Editor(db, false);
            var win = editor.Window;
            Check(!Glass.AllowMotion(false,true,false) && !Glass.AllowMotion(true,true,true) &&
                  !Glass.AllowMotion(false,false,true) && Glass.AllowMotion(false,true,true),
                  "Windows animation and contrast preferences suppress motion");
            Glass.Palette(win, false, false);
            Check(((LinearGradientBrush)win.FindResource("Rail")).GradientStops.All(s => s.Color.A == 255), "opaque panes when Windows transparency is off");
            Render(win, Path.Combine(destination, "windows-empty.png"), 808, 485);
            var title = (TextBox)win.FindName("Title");
            var body = (TextBox)win.FindName("Body");
            var search = (TextBox)win.FindName("Search");
            var list = (ListBox)win.FindName("List");
            title.Text = "Travel ideas";
            body.Text = "Take the morning train and meet up at the park.";
            Click(win, "Save");
            Check(db.Items.Count == 1 && list.Items.Count == 1, "UI save");
            Click(win, "New");
            Check(!body.CanUndo && body.Text.Length == 0, "new draft cannot undo into another item");
            editor.Open(new Entry { Body = "Keep a copy of the agenda before leaving.", Title="Project notes" }, true);
            Check(db.Items.Count == 1, "clipboard preview does not save");
            Click(win, "Save");
            Check(db.Items.Count == 2, "explicit preview save");
            Click(win, "New");
            title.Text = "A letter from the coast";
            body.Text = "Hello Maya,\r\n\r\nThe lighthouse is just a short walk from the station. We got there in time to see the fishing boats come in.\r\n\r\nI’ve tucked a little map into your book so you can take the same path on Sunday.";
            Click(win, "Save");
            body.AppendText("\r\n\r\nLove,\r\nAda");
            Click(win, "Save");
            Check(db.Items.Count == 3 && db.Items.Any(e => e.Body.EndsWith("Ada")), "edit replaces only selected record");
            search.Text = "agenda";
            Check(list.Items.Count == 1 && ((Entry)list.Items[0]).Title == "Project notes", "search draft body");
            search.Clear();
            Click(win, "Images");
            Check(list.Items.Count == 0, "screenshot filter excludes text");
            Click(win, "All");
            Render(win, Path.Combine(destination, "windows-opaque.png"), 1094, 696);
            Glass.Palette(win, true, false);
            Check(((Control)win.FindName("Light")).Visibility == Visibility.Collapsed &&
                win.FindResource("Ink") == SystemColors.WindowTextBrush, "high contrast uses Windows text and hides decorative light");
            Render(win, Path.Combine(destination, "windows-contrast.png"), 808, 485);
            Glass.Palette(win, false, true);
            Check(((LinearGradientBrush)win.FindResource("Rail")).GradientStops.All(s => s.Color.A < 255), "glass panes on transparent material");
            Render(win, Path.Combine(destination, "windows.png"), 1094, 696);
            var dialog = new SyncDialog(db, (Entry)list.SelectedItem);
            Glass.Palette(dialog.Window, false, true);
            Click(dialog.Window, "Export");
            Render(dialog.Window, Path.Combine(destination, "windows-sync.png"), 572, 682);
            Check(((ListBox)dialog.Window.FindName("Options")).Items.Count == 3, "export selection contains saved text");
            Click(dialog.Window, "Merge");
            Check(((StackPanel)dialog.Window.FindName("Selection")).Visibility == Visibility.Collapsed, "merge selection indicates all text");
            editor.Remove(db.Items[1]);
            Check(db.Items.Count == 2 && list.Items.Count == 2, "remove refreshes picker");
            var screenshot = new Entry { Png = Screenshots.Encode((BitmapSource)win.Icon), Title = "Brand mark" };
            editor.Open(screenshot, true);
            Check(db.Items.Count == 2 && ((Image)win.FindName("Preview")).Source != null, "image preview remains temporary");
            Click(win, "Save");
            Click(win, "Images");
            Check(db.Items.Count == 3 && list.Items.Count == 1, "image explicitly saved and filtered");
            var syncScreens = new SyncDialog(db, null);
            Click(syncScreens.Window, "Export");
            Check(((ListBox)syncScreens.Window.FindName("Options")).Items.Count == 2, "screenshots excluded from text transfer");
            // Exercise the native backdrop setup on a hidden handle, leaving the
            // user's transparency settings unchanged and the hotkey disabled.
            var handle = new System.Windows.Interop.WindowInteropHelper(win).EnsureHandle();
            Check(handle != IntPtr.Zero && win.Background != null, "native backdrop initialization or opaque fallback");
            if (!SystemParameters.HighContrast)
            {
                string oldMode = (string)((Button)win.FindName("Appearance")).Content;
                Click(win, "Appearance");
                Check((string)((Button)win.FindName("Appearance")).Content != oldMode,
                      "session-only material switch updates the live native window");
                Click(win, "Appearance");
            }
            win.Close();
            app.Shutdown();
        }
    }
}

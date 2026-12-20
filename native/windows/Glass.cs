using Microsoft.Win32;
using System;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Animation;

namespace Koggguard
{
    // Windows 11 can supply Mica for the editor and background Acrylic for
    // the transient file sheet. The WPF layers also work on an opaque base.
    internal static class Glass
    {
        static bool? panelOverride;
        const int SystemBackdrop = 38, None = 1, MainWindow = 2, TransientWindow = 3;
        [StructLayout(LayoutKind.Sequential)]
        struct Margins { public int Left, Right, Top, Bottom; }

        [DllImport("dwmapi.dll")]
        static extern int DwmSetWindowAttribute(IntPtr window, int attribute, ref int value, int size);
        [DllImport("dwmapi.dll")]
        static extern int DwmExtendFrameIntoClientArea(IntPtr window, ref Margins margins);

        internal static bool AllowMotion(bool highContrast, bool transitions, bool animations)
        {
            return !highContrast && transitions && animations;
        }
        static bool Motion
        {
            get { return AllowMotion(SystemParameters.HighContrast, SystemParameters.UIEffects, SystemParameters.ClientAreaAnimation); }
        }
        static bool Transparency()
        {
            if (SystemParameters.HighContrast) return false;
            try
            {
                return Convert.ToInt32(Registry.GetValue(
                    @"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
                    "EnableTransparency", 1)) == 1;
            }
            catch { return false; }
        }

        static void Backdrop(Window window, HwndSource source, bool sheet)
        {
            if (source == null || source.IsDisposed || source.CompositionTarget == null) return;
            bool high = SystemParameters.HighContrast;
            bool clear = Transparency() && panelOverride != false;
            bool glass = false;
            var preferred = clear ? (sheet ? TransientWindow : MainWindow) : None;
            try
            {
                // A failed attribute request is normal on earlier Windows builds.
                if (DwmSetWindowAttribute(source.Handle, SystemBackdrop, ref preferred, sizeof(int)) == 0)
                {
                    var inset = new Margins { Left = clear ? -1 : 0 };
                    glass = DwmExtendFrameIntoClientArea(source.Handle, ref inset) == 0 && clear;
                }
            }
            catch (DllNotFoundException) { }
            catch (EntryPointNotFoundException) { }
            source.CompositionTarget.BackgroundColor = glass ? Colors.Transparent :
                high ? SystemColors.WindowColor : Color.FromRgb(242,247,244);
            window.Background = glass ? Brushes.Transparent : high ? SystemColors.WindowBrush : Brushes.White;
            Palette(window, high, panelOverride ?? clear);
        }

        internal static void Palette(Window window, bool high, bool transparent)
        {
            // Local resource overrides track changes while the app is open.
            var r = window.Resources;
            foreach (var key in new [] { "Ink", "Pine", "Muted", "Danger", "Line", "Rim", "Rail", "Panel",
                "Writing", "Pill", "Focus", "Action", "OnAction", "Pressed", "OnPressed", "Badge", "Inset",
                "Wash", "Hover", "Shade", "Symbol", "Disabled", "DisabledInk" }) r.Remove(key);
            if (high)
            {
                foreach (var key in new [] { "Ink","Pine","Muted","Danger","Line","Rim","Symbol","DisabledInk" })
                    r[key] = SystemColors.WindowTextBrush;
                foreach (var key in new [] { "Rail","Panel","Writing","Pill","Badge","Inset","Wash","Hover","Disabled" })
                    r[key] = SystemColors.WindowBrush;
                r["Focus"] = r["Action"] = r["Pressed"] = SystemColors.HighlightBrush;
                r["OnAction"] = r["OnPressed"] = SystemColors.HighlightTextBrush;
                r["Shade"] = Brushes.Transparent;
            }
            else if (!transparent)
            {
                // A solid, two-tone version of the layout on an opaque window.
                r["Rail"] = new LinearGradientBrush(Color.FromRgb(249,251,246), Color.FromRgb(212,242,232), 78);
                r["Panel"] = r["Pill"] = Brushes.White;
                r["Writing"] = new LinearGradientBrush(Colors.White, Color.FromRgb(250,250,244), 67);
                r["Wash"] = new LinearGradientBrush(Color.FromRgb(250,248,238), Color.FromRgb(224,239,240), 30);
                r["Inset"] = new SolidColorBrush(Color.FromRgb(221,236,231));
                r["Rim"] = Brushes.White;
            }
            var toggle = window.FindName("Appearance") as Button;
            if (toggle != null)
            {
                toggle.Visibility = high ? Visibility.Collapsed : Visibility.Visible;
                toggle.Content = transparent ? "Use solid" : "Use glass";
            }
            var light = window.FindName("Light") as FrameworkElement;
            if (light != null) light.Visibility = high ? Visibility.Collapsed : Visibility.Visible;
        }

        internal static void Attach(Window window, bool sheet)
        {
            Palette(window, SystemParameters.HighContrast, panelOverride ?? Transparency());
            var appearance = window.FindName("Appearance") as Button;
            if (appearance != null) appearance.Click += delegate {
                // This choice lasts for the process only. No system preference
                // is changed and an opaque desktop never becomes visible behind us.
                panelOverride = !(panelOverride ?? Transparency());
                var hwnd = new WindowInteropHelper(window).Handle;
                if (hwnd != IntPtr.Zero) Backdrop(window, HwndSource.FromHwnd(hwnd), sheet);
                else Palette(window, SystemParameters.HighContrast, panelOverride.Value);
                Reveal((FrameworkElement)window.Content, 1);
            };
            window.SourceInitialized += delegate {
                var source = HwndSource.FromHwnd(new WindowInteropHelper(window).Handle);
                Backdrop(window, source, sheet);
                source.AddHook(delegate(IntPtr handle, int msg, IntPtr wp, IntPtr lp, ref bool handled) {
                    // WM_SETTINGCHANGE, WM_THEMECHANGED and WM_DWMCOMPOSITIONCHANGED
                    if (msg == 0x1A || msg == 0x031A || msg == 0x031E)
                        window.Dispatcher.BeginInvoke(new Action(delegate { Backdrop(window, source, sheet); }));
                    return IntPtr.Zero;
                });
            };
            window.Loaded += delegate { Reveal((FrameworkElement)window.Content, 6); };
        }

        static DoubleAnimation Ease(double from, double to, int ms)
        {
            return new DoubleAnimation(from, to, TimeSpan.FromMilliseconds(ms)) {
                EasingFunction = new CubicEase { EasingMode = EasingMode.EaseOut }, FillBehavior = FillBehavior.Stop
            };
        }

        internal static void Reveal(FrameworkElement element, double distance)
        {
            if (!element.IsLoaded || !Motion) return;
            var move = new TranslateTransform();
            element.RenderTransform = move;
            move.BeginAnimation(TranslateTransform.YProperty, Ease(distance, 0, 240));
            element.BeginAnimation(UIElement.OpacityProperty, Ease(.68, 1, 170));
        }

        internal static void EnableButtons()
        {
            EventManager.RegisterClassHandler(typeof(Button), Mouse.MouseEnterEvent, new MouseEventHandler(ButtonMotion));
            EventManager.RegisterClassHandler(typeof(Button), Mouse.MouseLeaveEvent, new MouseEventHandler(ButtonMotion));
            EventManager.RegisterClassHandler(typeof(Button), UIElement.PreviewMouseLeftButtonDownEvent, new MouseButtonEventHandler(ButtonMotion));
            EventManager.RegisterClassHandler(typeof(Button), UIElement.PreviewMouseLeftButtonUpEvent, new MouseButtonEventHandler(ButtonMotion));
        }

        static void ButtonMotion(object sender, MouseEventArgs args)
        {
            var button = (Button)sender;
            if (!Motion || !button.IsEnabled) { button.ClearValue(UIElement.RenderTransformProperty); return; }
            var scale = button.RenderTransform as ScaleTransform;
            if (scale == null || scale.IsFrozen)
            {
                scale = new ScaleTransform();
                button.RenderTransformOrigin = new Point(.5, .5);
                button.RenderTransform = scale;
            }
            bool pressed = args.RoutedEvent == UIElement.PreviewMouseLeftButtonDownEvent;
            double to = pressed ? .968 : button.IsMouseOver ? 1.015 : 1;
            var animation = Ease(scale.ScaleX, to, pressed ? 85 : 175);
            scale.ScaleX = scale.ScaleY = to;
            scale.BeginAnimation(ScaleTransform.ScaleXProperty, animation);
            scale.BeginAnimation(ScaleTransform.ScaleYProperty, animation);
        }
    }
}

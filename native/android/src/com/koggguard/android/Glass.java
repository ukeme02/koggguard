package com.koggguard.android;

import android.animation.ObjectAnimator;
import android.animation.PropertyValuesHolder;
import android.animation.StateListAnimator;
import android.animation.ValueAnimator;
import android.app.Dialog;
import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Canvas;
import android.graphics.ColorFilter;
import android.graphics.LinearGradient;
import android.graphics.Outline;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.graphics.RadialGradient;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.RippleDrawable;
import android.os.Build;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityManager;
import android.view.animation.PathInterpolator;

/** Small native layers. Surface shaders are cached until bounds or focus change. */
final class Glass {
    static final int INK = 0xff112f2c, TEAL = 0xff075c52, MUTED = 0xff405f5e, WHITE = 0xffffffff;
    static final int WARNING = 0xff973e31;
    static final int CARD = 0, BUTTON = 1, ACTION = 2, CHOSEN = 3, PAPER = 4, SHEET = 5, FROST = 6;
    private static final int[][] FILLS = {
        {0xebffffff, 0x99ffffff, 0xafe8f7f5},
        {0xcfffffff, 0x83ffffff, 0xb8edfbfb},
        {0xff158577, 0xff086458, 0xff034b46},
        {0xf3edfff7, 0xb49aead4, 0xcec3efe6},
        {0xfaffffff, 0xd9ffffff, 0xccfcfffc},
        {0xfdfbfefc, 0xf3f4fcfa, 0xf7eaf6f7},
        {0xedffffff, 0xd7f5fbfb, 0xe5e3f4f3}
    };
    private static final int[] RIM = {WHITE, 0x77ffffff, 0x16417c72, 0xb5ffffff, 0x38559182};
    private static final float[] STOPS = {0, .32f, .58f, .85f, 1};
    private static final PathInterpolator EASE = new PathInterpolator(.2f,.86f,.2f,1);

    private abstract static class Layer extends Drawable {
        final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.DITHER_FLAG);
        int ink = 255;
        @Override public int getOpacity() { return PixelFormat.TRANSLUCENT; }
        @Override public void setAlpha(int alpha) { ink = alpha; invalidateSelf(); }
        @Override public void setColorFilter(ColorFilter filter) { paint.setColorFilter(filter); invalidateSelf(); }
    }

    static final class Backdrop extends Layer {
        private final Shader[] colors = new Shader[6];
        private final Path tide = new Path();
        private Shader curve;

        private Shader glow(float x, float y, float r, int color) {
            return new RadialGradient(x, y, r, color, color & 0x00ffffff, Shader.TileMode.CLAMP);
        }

        @Override protected void onBoundsChange(Rect b) {
            int w = Math.max(1, b.width()), h = Math.max(1, b.height());
            float unit = Math.min(w, h);
            colors[0] = new LinearGradient(0, 0, w, h, new int[]{0xfffff9ec,0xfff2f9f6,0xfff2f8fe}, null, Shader.TileMode.CLAMP);
            colors[1] = glow(.98f*w, .03f*h, .95f*unit, 0xd780e8d2);
            colors[2] = glow(-.1f*w, .49f*h, .78f*unit, 0xadc1ddff);
            colors[3] = glow(1.01f*w, .71f*h, .72f*unit, 0xabffccb5);
            colors[4] = glow(.15f*w, .95f*h, .76f*unit, 0xa681e2d0);
            colors[5] = glow(.35f*w, .23f*h, .58f*unit, 0x8ffffffa);
            tide.reset();
            tide.moveTo(-.1f*w, .7f*h);
            tide.cubicTo(.16f*w, .34f*h, .78f*w, .64f*h, 1.1f*w, .21f*h);
            tide.lineTo(1.1f*w, h);
            tide.lineTo(-.1f*w, h);
            tide.close();
            curve = new LinearGradient(0,.32f*h, .18f*w,.77f*h, 0x8fffffff,0x03ffffff,Shader.TileMode.CLAMP);
        }
        @Override public void draw(Canvas c) {
            if (colors[0] == null) return;
            paint.setAlpha(ink);
            paint.setStyle(Paint.Style.FILL);
            for (Shader s : colors) { paint.setShader(s); c.drawRect(getBounds(), paint); }
            paint.setShader(curve);
            c.drawPath(tide, paint);
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeWidth(2f);
            c.drawPath(tide, paint);
        }
    }

    static final class Pane extends Layer {
        final float radius, pixel;
        final int kind;
        private final RectF frame = new RectF();
        private Shader fill, edge, highlight;
        private boolean focused;
        Pane(Context ctx, int kind, int corners) {
            this.kind = kind;
            pixel = ctx.getResources().getDisplayMetrics().density;
            radius = corners * pixel;
        }
        @Override public boolean isStateful() { return true; }
        @Override protected boolean onStateChange(int[] states) {
            boolean on = false;
            for (int s : states) if (s == android.R.attr.state_focused) on = true;
            if (focused == on) return false;
            focused = on;
            invalidateSelf();
            return true;
        }
        @Override protected void onBoundsChange(Rect b) {
            if (b.isEmpty()) return;
            frame.set(b);
            frame.inset(pixel, pixel);
            fill = new LinearGradient(b.left, b.top, b.left+.19f*b.width(), b.bottom,
                    FILLS[kind], null, Shader.TileMode.CLAMP);
            edge = new LinearGradient(b.left, b.top, b.right, b.bottom, RIM, STOPS, Shader.TileMode.CLAMP);
            highlight = new LinearGradient(0, b.top, 0, b.top+Math.min(b.height()*.8f, pixel*42),
                    kind == ACTION ? 0x85ffffff : 0xfaffffff, 0x00ffffff, Shader.TileMode.CLAMP);
        }
        @Override public void draw(Canvas c) {
            if (fill == null || frame.isEmpty()) return;
            paint.setStyle(Paint.Style.FILL);
            paint.setAlpha(ink);
            paint.setShader(fill);
            c.drawRoundRect(frame, radius, radius, paint);
            paint.setStyle(Paint.Style.STROKE);
            if (focused || kind == CHOSEN) {
                paint.setShader(null);
                paint.setColor(focused && kind == ACTION ? 0xff73e7d8 : TEAL);
                paint.setStrokeWidth(1.85f*pixel);
                c.drawRoundRect(frame,radius,radius,paint);
                return;
            }
            paint.setShader(edge);
            paint.setStrokeWidth(pixel*1.15f);
            c.drawRoundRect(frame,radius,radius,paint);
            paint.setShader(highlight);
            paint.setStrokeWidth(pixel*1.5f);
            c.drawRoundRect(frame,radius,radius,paint);
        }
        @Override public void getOutline(Outline outline) {
            Rect b = getBounds();
            outline.setRoundRect(b, Math.min(radius, b.height()*.5f));
            outline.setAlpha(.48f);
        }
    }

    static void apply(View view, int kind, int radius, int height) {
        view.setBackground(new Pane(view.getContext(), kind, radius));
        view.setElevation(height * view.getResources().getDisplayMetrics().density);
        if (Build.VERSION.SDK_INT >= 28) {
            view.setOutlineAmbientShadowColor(0xff456f6d);
            view.setOutlineSpotShadowColor(0xff194e4a);
        }
    }

    static boolean motion(Context ctx) {
        AccessibilityManager access = ctx.getSystemService(AccessibilityManager.class);
        return ValueAnimator.areAnimatorsEnabled() && (access == null || !access.isTouchExplorationEnabled());
    }

    static void arrive(View view, int delay) {
        view.animate().cancel();
        view.setAlpha(1);
        view.setTranslationY(0);
        if (!motion(view.getContext())) return;
        view.setAlpha(0);
        view.setTranslationY(view.getResources().getDisplayMetrics().density * 12f);
        view.animate().alpha(1).translationY(0).setStartDelay(delay).setDuration(315).setInterpolator(EASE).start();
    }

    private static ObjectAnimator press(View v, float scale, int ms) {
        ObjectAnimator a = ObjectAnimator.ofPropertyValuesHolder(v,
            PropertyValuesHolder.ofFloat("scaleX",scale), PropertyValuesHolder.ofFloat("scaleY",scale));
        a.setDuration(ms);
        a.setInterpolator(EASE);
        return a;
    }

    static void interactive(View view, int type, int radius) {
        view.setStateListAnimator(null);
        apply(view, type, radius, type == ACTION ? 8 : 4);
        boolean move = motion(view.getContext());
        if (move) {
            StateListAnimator states = new StateListAnimator();
            states.addState(new int[]{android.R.attr.state_pressed}, press(view,.965f,110));
            states.addState(new int[]{}, press(view,1,250));
            view.setStateListAnimator(states);
        }
        int tint = type == ACTION ? 0x3affffff : 0x24165e52;
        view.setForeground(new RippleDrawable(ColorStateList.valueOf(tint), null,
                new Pane(view.getContext(), PAPER, radius)));
    }

    static void sheet(Dialog dialog) {
        Window w = dialog.getWindow();
        if (w == null) return;
        Context context = dialog.getContext();
        w.addFlags(WindowManager.LayoutParams.FLAG_SECURE | WindowManager.LayoutParams.FLAG_DIM_BEHIND);
        w.setDimAmount(.28f);
        w.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        w.setWindowAnimations(0);
        boolean blur = Build.VERSION.SDK_INT >= 31 && w.getWindowManager().isCrossWindowBlurEnabled();
        if (blur) w.setBackgroundBlurRadius(Math.round(24 * context.getResources().getDisplayMetrics().density));
        w.setBackgroundDrawable(new Pane(context, blur ? FROST : SHEET, 30));
    }
}

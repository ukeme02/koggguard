package com.koggguard.android;

/** Density-independent layout breakpoints and search snippets for a recycled draft row. */
final class LayoutPolicy {
    static boolean full(float height, float fontScale) {
        return height >= 450 + Math.max(0, fontScale - 1) * 150;
    }
    static boolean hasSpace(float height, float fontScale) {
        return height >= 270 + Math.max(0, fontScale - 1) * 65;
    }
    static int gutter(int width) {
        return Math.max(width < 360 ? 12 : 18, (width - 680) / 2);
    }

    static boolean roomForIcon(int width, float fontScale) {
        int inner = width - 2 * gutter(width) - 22;
        return inner / 2 >= 56 + 74 * fontScale;
    }

    static String preview(String text, String query) {
        String term = query.trim();
        int start = 0;
        if (!term.isEmpty() && text.length() > 70) {
            for (int i = 0; i <= text.length() - term.length(); i++) {
                if (text.regionMatches(true, i, term, 0, term.length())) {
                    start = Math.max(0, i - 36);
                    break;
                }
            }
        }
        if (start > 0 && Character.isLowSurrogate(text.charAt(start))) start--;
        int end = Math.min(text.length(), start + 260);
        if (end < text.length() && Character.isHighSurrogate(text.charAt(end - 1))) end--;
        return (start > 0 ? "…" : "") + text.substring(start, end).trim()
                + (end < text.length() ? "…" : "");
    }
}

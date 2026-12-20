package com.koggguard.android;

public final class LayoutPolicyTest {
    private static void check(boolean value) {
        if (!value) throw new AssertionError();
    }
    public static void main(String[] args) {
        int cases = 0;
        for (int width : new int[]{280,320,360,390,430,540,720,1200}) {
            int inner = width - 2 * LayoutPolicy.gutter(width);
            check(inner <= 680 && inner >= 248);
            for (float scale : new float[]{.85f,1,1.3f,1.6f,2}) {
                if (LayoutPolicy.roomForIcon(width,scale)) check((inner-22)/2 >= 56 + 74*scale);
                for (int h : new int[]{164,206,270,375,480,600,720,880}) {
                    if (LayoutPolicy.full(h,scale)) check(LayoutPolicy.hasSpace(h,scale));
                    if (h < 270) check(!LayoutPolicy.hasSpace(h,scale));
                    if (h >= 600) check(LayoutPolicy.full(h,scale));
                    cases++;
                }
            }
        }
        check(!LayoutPolicy.roomForIcon(320,2));
        check(LayoutPolicy.roomForIcon(390,1));
        check(!LayoutPolicy.full(450,1.6f));
        String text = "a".repeat(259) + "🌿" + "b".repeat(35) + "Needle" + "c".repeat(500);
        String match = LayoutPolicy.preview(text,"  needle  ");
        check(match.contains("Needle") && match.startsWith("…🌿") && match.endsWith("…"));
        check(LayoutPolicy.preview(text,"").equals("a".repeat(259)+"…"));
        check(LayoutPolicy.preview("  short\nline ", "line").equals("short\nline"));
        System.out.println("PASS "+cases+" viewport policy combinations and bounded Unicode search previews");
    }
}

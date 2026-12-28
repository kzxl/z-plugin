using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace ZVision.Native
{
    public static class VirtualPointer
    {
        private static bool _touchInitAttempted = false;
        private static bool _touchAvailable = false;
        private static readonly object TouchLock = new object();

        private static bool _penInitAttempted = false;
        private static bool _penAvailable = false;
        private static IntPtr _penDevice = IntPtr.Zero;
        private static readonly object PenLock = new object();

        public static bool IsTouchAvailable()
        {
            return EnsureTouchInitialized();
        }

        public static bool IsPenAvailable()
        {
            return EnsurePenInitialized();
        }

        private static bool EnsurePenInitialized()
        {
            lock (PenLock)
            {
                if (_penInitAttempted) return _penAvailable;
                _penInitAttempted = true;
                try
                {
                    _penDevice = CreateSyntheticPointerDevice(PT_PEN, 1, POINTER_FEEDBACK_NONE);
                    _penAvailable = (_penDevice != IntPtr.Zero);
                }
                catch
                {
                    _penDevice = IntPtr.Zero;
                    _penAvailable = false;
                }
                return _penAvailable;
            }
        }

        public static bool EnsureTouchInitialized()
        {
            lock (TouchLock)
            {
                if (_touchInitAttempted) return _touchAvailable;
                _touchInitAttempted = true;
                try
                {
                    _touchAvailable = InitializeTouchInjection(10, TOUCH_FEEDBACK_NONE);
                }
                catch
                {
                    _touchAvailable = false;
                }
                return _touchAvailable;
            }
        }

        public static void ResolveTargetChild(IntPtr rootHwnd, int screenX, int screenY, out IntPtr targetHwnd, out int clientX, out int clientY)
        {
            targetHwnd = rootHwnd;
            IntPtr cur = rootHwnd;
            for (int depth = 0; depth < 16; depth++)
            {
                POINT pt = new POINT();
                pt.X = screenX;
                pt.Y = screenY;
                if (!ScreenToClient(cur, ref pt)) break;
                IntPtr child = ChildWindowFromPointEx(cur, pt, CWP_SKIPINVISIBLE | CWP_SKIPDISABLED | CWP_SKIPTRANSPARENT);
                if (child == IntPtr.Zero || child == cur) break;
                cur = child;
            }
            targetHwnd = cur;
            POINT finalPt = new POINT();
            finalPt.X = screenX;
            finalPt.Y = screenY;
            ScreenToClient(targetHwnd, ref finalPt);
            clientX = finalPt.X;
            clientY = finalPt.Y;
        }

        public static void VirtualMove(IntPtr rootHwnd, int sx, int sy, int arrowId, bool showArrows)
        {
            if (InputArm.IsEmergencyStopped) throw new InvalidOperationException("emergency_stopped: Esc or Stop halted input");
            IntPtr target;
            int cx, cy;
            ResolveTargetChild(rootHwnd, sx, sy, out target, out cx, out cy);
            if (showArrows) ArrowOverlay.ShowArrow(arrowId, sx, sy, "#" + arrowId, 900);
            PostMessage(target, WM_MOUSEMOVE, IntPtr.Zero, MakeLParam(cx, cy));
        }

        /// <summary>
        /// Outcome of a virtual click. Status is "posted" (messages queued to an uncovered target),
        /// "bm_click" (covered WinForms button clicked through BM_CLICK) or "unverified" (see Warning).
        /// </summary>
        public sealed class ClickDelivery
        {
            public string Status;
            public string Warning;
            /// <summary>True when mode=auto must not repeat this click with real input, even if nothing changed on screen yet.</summary>
            public bool NoPhysicalRetry;
        }

        private static string GetClassNameOf(IntPtr hwnd)
        {
            StringBuilder sb = new StringBuilder(256);
            return GetClassName(hwnd, sb, sb.Capacity) > 0 ? sb.ToString() : "";
        }

        /// <summary>
        /// True when a click at the screen point is hit-tested to the target. WinForms compares
        /// WindowFromPoint with the control's own handle on mouse-up and silently drops the Click on a
        /// mismatch; other toolkits only need the point to belong to the same top-level window.
        /// </summary>
        private static bool IsHitTarget(IntPtr target, bool winForms, int sx, int sy, out IntPtr hit)
        {
            POINT pt = new POINT();
            pt.X = sx;
            pt.Y = sy;
            hit = WindowFromPoint(pt);
            if (hit == target) return true;
            return !winForms && hit != IntPtr.Zero && GetAncestor(hit, GA_ROOT) == GetAncestor(target, GA_ROOT);
        }

        public static ClickDelivery VirtualClick(IntPtr rootHwnd, int sx, int sy, string button, int clicks, int arrowId, bool showArrows)
        {
            if (InputArm.IsEmergencyStopped) throw new InvalidOperationException("emergency_stopped: Esc or Stop halted input");
            IntPtr target;
            int cx, cy;
            ResolveTargetChild(rootHwnd, sx, sy, out target, out cx, out cy);
            if (showArrows) ArrowOverlay.ShowArrow(arrowId, sx, sy, "#" + arrowId, 900);

            string btn = string.IsNullOrEmpty(button) ? "left" : button.ToLowerInvariant();
            uint downMsg = WM_LBUTTONDOWN;
            uint upMsg = WM_LBUTTONUP;
            uint dblMsg = WM_LBUTTONDBLCLK;
            IntPtr downKey = new IntPtr(MK_LBUTTON);
            if (btn == "right") { downMsg = WM_RBUTTONDOWN; upMsg = WM_RBUTTONUP; dblMsg = WM_RBUTTONDBLCLK; downKey = new IntPtr(MK_RBUTTON); }
            else if (btn == "middle") { downMsg = WM_MBUTTONDOWN; upMsg = WM_MBUTTONUP; dblMsg = WM_MBUTTONDBLCLK; downKey = new IntPtr(MK_MBUTTON); }

            IntPtr lp = MakeLParam(cx, cy);
            int count = Math.Max(1, Math.Min(3, clicks));
            string cls = GetClassNameOf(target);
            bool winForms = cls.StartsWith("WindowsForms10.", StringComparison.OrdinalIgnoreCase);
            ClickDelivery delivery = new ClickDelivery();
            delivery.Status = "posted";

            IntPtr hit;
            bool reachable = IsHitTarget(target, winForms, sx, sy, out hit);
            if (!IsWindowEnabled(GetAncestor(target, GA_ROOT)))
            {
                // A modal dialog disables its owner so that nobody can use it. Posted messages would bypass that.
                delivery.Status = "unverified";
                delivery.Warning = string.Format(
                    "target_blocked: the window of hwnd={0} is disabled, usually by an open modal dialog; no click was sent. Handle the dialog first.",
                    target.ToInt64());
                delivery.NoPhysicalRetry = true;
                return delivery;
            }
            if (!reachable && btn == "left" && cls.StartsWith("WindowsForms10.BUTTON.", StringComparison.OrdinalIgnoreCase))
            {
                // WinForms maps BM_CLICK to OnClick without a hit test, so a covered button still receives it.
                for (int c = 0; c < count; c++)
                {
                    if (InputArm.IsEmergencyStopped) throw new InvalidOperationException("emergency_stopped: Esc or Stop halted input");
                    PostClickMessage(target, BM_CLICK, IntPtr.Zero, IntPtr.Zero, c == 0);
                }
                delivery.Status = "bm_click";
                // The handler runs even when it repaints late; a second click would activate the button twice.
                delivery.NoPhysicalRetry = true;
                return delivery;
            }

            PostMessage(target, WM_MOUSEMOVE, IntPtr.Zero, lp);
            for (int c = 0; c < count; c++)
            {
                if (InputArm.IsEmergencyStopped) throw new InvalidOperationException("emergency_stopped: Esc or Stop halted input");
                PostClickMessage(target, (c == 1) ? dblMsg : downMsg, downKey, lp, c == 0);
                Thread.Sleep(12);
                // The first click may legitimately cover or close the target, so only its own press is re-checked.
                if (c == 0 && reachable) reachable = IsHitTarget(target, winForms, sx, sy, out hit);
                PostMessage(target, upMsg, IntPtr.Zero, lp);
                if (c + 1 < count) Thread.Sleep(30);
            }

            if (!reachable)
            {
                delivery.Status = "unverified";
                delivery.Warning = string.Format(
                    "target_occluded: point ({0},{1}) hit-tests to {2}, not to the target hwnd={3}; {4}. Bring the window to front, or use mode=uia or mode=physical.",
                    sx, sy,
                    hit == IntPtr.Zero ? "no window" : "hwnd=" + hit.ToInt64() + " class=" + GetClassNameOf(hit),
                    target.ToInt64(),
                    winForms ? "WinForms controls drop the Click event in this state" : "the click may have been ignored");
            }
            return delivery;
        }

        private static void PostClickMessage(IntPtr target, uint msg, IntPtr wParam, IntPtr lParam, bool required)
        {
            if (!PostMessage(target, msg, wParam, lParam) && required)
                throw new InvalidOperationException("post_failed: click message was rejected by hwnd=" + target.ToInt64() + " (Win32 error " + Marshal.GetLastWin32Error() + ")");
        }

        public static void VirtualDrag(IntPtr rootHwnd, List<int[]> points, string button, int stepsPerSegment, int arrowId, bool showArrows)
        {
            VirtualDrag(rootHwnd, points, button, stepsPerSegment, arrowId, showArrows, 1);
        }

        public static void VirtualDrag(IntPtr rootHwnd, List<int[]> points, string button, int stepsPerSegment, int arrowId, bool showArrows, int stepDelayMs)
        {
            if (points == null || points.Count < 2) throw new ArgumentException("VirtualDrag requires >= 2 points");
            if (InputArm.IsEmergencyStopped) throw new InvalidOperationException("emergency_stopped: Esc or Stop halted input");

            string btn = string.IsNullOrEmpty(button) ? "left" : button.ToLowerInvariant();
            uint downMsg = WM_LBUTTONDOWN;
            uint upMsg = WM_LBUTTONUP;
            IntPtr downKey = new IntPtr(MK_LBUTTON);
            if (btn == "right") { downMsg = WM_RBUTTONDOWN; upMsg = WM_RBUTTONUP; downKey = new IntPtr(MK_RBUTTON); }
            else if (btn == "middle") { downMsg = WM_MBUTTONDOWN; upMsg = WM_MBUTTONUP; downKey = new IntPtr(MK_MBUTTON); }

            IntPtr target;
            int cx0, cy0;
            ResolveTargetChild(rootHwnd, points[0][0], points[0][1], out target, out cx0, out cy0);
            if (showArrows) ArrowOverlay.ShowArrow(arrowId, points[0][0], points[0][1], "#" + arrowId, 1200);

            int steps = Math.Max(1, Math.Min(30, stepsPerSegment));
            PostMessage(target, WM_MOUSEMOVE, IntPtr.Zero, MakeLParam(cx0, cy0));
            PostMessage(target, downMsg, downKey, MakeLParam(cx0, cy0));

            int lastX = cx0, lastY = cy0;
            try
            {
                for (int p = 1; p < points.Count; p++)
                {
                    POINT ptEnd = new POINT();
                    ptEnd.X = points[p][0];
                    ptEnd.Y = points[p][1];
                    ScreenToClient(target, ref ptEnd);

                    POINT ptPrev = new POINT();
                    ptPrev.X = points[p - 1][0];
                    ptPrev.Y = points[p - 1][1];
                    ScreenToClient(target, ref ptPrev);

                    for (int s = 1; s <= steps; s++)
                    {
                        if (InputArm.IsEmergencyStopped) throw new InvalidOperationException("emergency_stopped: Esc or Stop halted input");
                        double t = (double)s / steps;
                        int nx = (int)Math.Round(ptPrev.X + (ptEnd.X - ptPrev.X) * t);
                        int ny = (int)Math.Round(ptPrev.Y + (ptEnd.Y - ptPrev.Y) * t);
                        lastX = nx; lastY = ny;
                        if (showArrows)
                        {
                            int sx = (int)Math.Round(points[p - 1][0] + (points[p][0] - points[p - 1][0]) * t);
                            int sy = (int)Math.Round(points[p - 1][1] + (points[p][1] - points[p - 1][1]) * t);
                            ArrowOverlay.ShowArrow(arrowId, sx, sy, "#" + arrowId, 1000);
                        }
                        PostMessage(target, WM_MOUSEMOVE, downKey, MakeLParam(nx, ny));
                        if (stepDelayMs > 0) Thread.Sleep(stepDelayMs);
                    }
                }
            }
            finally
            {
                PostMessage(target, upMsg, IntPtr.Zero, MakeLParam(lastX, lastY));
            }
        }

        public static void VirtualScroll(IntPtr rootHwnd, int sx, int sy, int amount, bool horizontal)
        {
            if (InputArm.IsEmergencyStopped) throw new InvalidOperationException("emergency_stopped: Esc or Stop halted input");
            IntPtr target;
            int cx, cy;
            ResolveTargetChild(rootHwnd, sx, sy, out target, out cx, out cy);
            uint msg = horizontal ? WM_MOUSEHWHEEL : WM_MOUSEWHEEL;
            int delta = amount * 120;
            IntPtr wp = new IntPtr((delta << 16) & 0xFFFF0000);
            PostMessage(target, msg, wp, MakeLParam(sx, sy));
        }

        public static void VirtualType(IntPtr rootHwnd, string text)
        {
            if (string.IsNullOrEmpty(text)) return;
            IntPtr target = rootHwnd;
            GUITHREADINFO gti = new GUITHREADINFO();
            gti.cbSize = Marshal.SizeOf(typeof(GUITHREADINFO));
            uint pid;
            uint tid = GetWindowThreadProcessId(rootHwnd, out pid);
            if (tid != 0 && GetGUIThreadInfo(tid, ref gti) && gti.hwndFocus != IntPtr.Zero)
            {
                target = gti.hwndFocus;
            }
            for (int i = 0; i < text.Length; i++)
            {
                if (InputArm.IsEmergencyStopped) throw new InvalidOperationException("emergency_stopped: Esc or Stop halted input");
                char ch = text[i];
                if (ch == '\r') continue;
                if (ch == '\n')
                {
                    PostMessage(target, WM_KEYDOWN, new IntPtr(0x0D), IntPtr.Zero);
                    PostMessage(target, WM_KEYUP, new IntPtr(0x0D), IntPtr.Zero);
                    continue;
                }
                PostMessage(target, WM_CHAR, new IntPtr((int)ch), IntPtr.Zero);
            }
        }

        /// <summary>
        /// Injects up to 10 simultaneous touch contacts in lockstep (no hardware cursor movement).
        /// Each track is a sequence of [x, y] screen coordinates.
        /// </summary>
        public static void MultiTouchDrag(List<List<int[]>> tracks, int stepsPerSegment, bool showArrows)
        {
            if (tracks == null || tracks.Count == 0) throw new ArgumentException("MultiTouchDrag requires >= 1 track");
            if (tracks.Count > 10) throw new ArgumentException("Windows InjectTouchInput supports max 10 simultaneous contacts");
            if (!EnsureTouchInitialized())
                throw new InvalidOperationException("touch_unavailable: InitializeTouchInjection is not supported in this session");

            int count = tracks.Count;
            int steps = Math.Max(1, Math.Min(30, stepsPerSegment));
            POINTER_TOUCH_INFO[] contacts = new POINTER_TOUCH_INFO[count];
            bool downSent = false;

            try
            {
                for (int i = 0; i < count; i++)
                {
                    if (tracks[i] == null || tracks[i].Count < 2)
                        throw new ArgumentException("Each touch track requires >= 2 points");
                    contacts[i] = MakeTouchContact((uint)(i + 1), tracks[i][0][0], tracks[i][0][1],
                        POINTER_FLAG_DOWN | POINTER_FLAG_INRANGE | POINTER_FLAG_INCONTACT);
                    if (showArrows) ArrowOverlay.ShowArrow(i + 1, tracks[i][0][0], tracks[i][0][1], "#" + (i + 1), 1200);
                }

                if (!InjectTouchInput((uint)count, contacts))
                    throw new InvalidOperationException("touch_failed: InjectTouchInput DOWN error " + Marshal.GetLastWin32Error());
                downSent = true;
                Thread.Sleep(6);

                int maxSegs = 0;
                for (int i = 0; i < count; i++) maxSegs = Math.Max(maxSegs, tracks[i].Count - 1);

                for (int seg = 0; seg < maxSegs; seg++)
                {
                    for (int s = 1; s <= steps; s++)
                    {
                        if (InputArm.IsEmergencyStopped) throw new InvalidOperationException("emergency_stopped: Esc or Stop halted input");
                        double t = (double)s / steps;
                        for (int i = 0; i < count; i++)
                        {
                            List<int[]> tr = tracks[i];
                            int x, y;
                            if (seg < tr.Count - 1)
                            {
                                x = (int)Math.Round(tr[seg][0] + (tr[seg + 1][0] - tr[seg][0]) * t);
                                y = (int)Math.Round(tr[seg][1] + (tr[seg + 1][1] - tr[seg][1]) * t);
                            }
                            else
                            {
                                int[] last = tr[tr.Count - 1];
                                x = last[0]; y = last[1];
                            }
                            contacts[i] = MakeTouchContact((uint)(i + 1), x, y,
                                POINTER_FLAG_UPDATE | POINTER_FLAG_INRANGE | POINTER_FLAG_INCONTACT);
                            if (showArrows) ArrowOverlay.ShowArrow(i + 1, x, y, "#" + (i + 1), 1000);
                        }
                        if (!InjectTouchInput((uint)count, contacts))
                            throw new InvalidOperationException("touch_failed: InjectTouchInput UPDATE error " + Marshal.GetLastWin32Error());
                        Thread.Sleep(4);
                    }
                }
            }
            finally
            {
                if (downSent)
                {
                    for (int i = 0; i < count; i++)
                    {
                        int[] last = tracks[i][tracks[i].Count - 1];
                        contacts[i] = MakeTouchContact((uint)(i + 1), last[0], last[1], POINTER_FLAG_UP);
                    }
                    InjectTouchInput((uint)count, contacts);
                }
            }
        }

        private static POINTER_TOUCH_INFO MakeTouchContact(uint id, int x, int y, uint flags)
        {
            POINTER_TOUCH_INFO info = new POINTER_TOUCH_INFO();
            info.pointerInfo.pointerType = PT_TOUCH;
            info.pointerInfo.pointerId = id;
            info.pointerInfo.pointerFlags = flags;
            info.pointerInfo.ptPixelLocation.X = x;
            info.pointerInfo.ptPixelLocation.Y = y;
            info.touchFlags = 0;
            info.touchMask = TOUCH_MASK_CONTACTAREA | TOUCH_MASK_ORIENTATION | TOUCH_MASK_PRESSURE;
            info.orientation = 90;
            info.pressure = 32000;
            info.rcContact.Left = x - 2;
            info.rcContact.Top = y - 2;
            info.rcContact.Right = x + 2;
            info.rcContact.Bottom = y + 2;
            return info;
        }

        public static void PenClick(int x, int y, int pressure, bool showArrows)
        {
            List<int[]> pts = new List<int[]>();
            pts.Add(new int[] { x, y });
            pts.Add(new int[] { x, y });
            PenDrag(pts, 1, pressure, 4, showArrows);
        }

        public static void PenDrag(List<int[]> points, int stepsPerSegment, int pressure, int stepDelayMs, bool showArrows)
        {
            if (points == null || points.Count < 2) throw new ArgumentException("PenDrag requires >= 2 points");
            if (!EnsurePenInitialized())
                throw new InvalidOperationException("pen_unavailable: CreateSyntheticPointerDevice(PT_PEN) is not supported on this OS build");
            if (InputArm.IsEmergencyStopped)
                throw new InvalidOperationException("emergency_stopped: Esc or Stop halted input");

            uint clampedPressure = (uint)Math.Max(0, Math.Min(1024, pressure > 0 ? pressure : 720));
            int steps = Math.Max(1, Math.Min(40, stepsPerSegment));
            POINTER_TYPE_INFO[] pti = new POINTER_TYPE_INFO[1];
            bool downSent = false;

            try
            {
                pti[0] = MakePenContact(points[0][0], points[0][1],
                    POINTER_FLAG_DOWN | POINTER_FLAG_INRANGE | POINTER_FLAG_INCONTACT, clampedPressure);
                if (showArrows) ArrowOverlay.ShowArrow(1, points[0][0], points[0][1], "#PEN", 1200);
                if (!InjectSyntheticPointerInput(_penDevice, pti, 1))
                    throw new InvalidOperationException("pen_failed: InjectSyntheticPointerInput DOWN error " + Marshal.GetLastWin32Error());
                downSent = true;
                if (stepDelayMs > 0) Thread.Sleep(Math.Min(6, stepDelayMs + 2));

                for (int p = 1; p < points.Count; p++)
                {
                    int x0 = points[p - 1][0], y0 = points[p - 1][1];
                    int x1 = points[p][0], y1 = points[p][1];
                    for (int s = 1; s <= steps; s++)
                    {
                        if (InputArm.IsEmergencyStopped)
                            throw new InvalidOperationException("emergency_stopped: Esc or Stop halted input");
                        double t = (double)s / steps;
                        int nx = (int)Math.Round(x0 + (x1 - x0) * t);
                        int ny = (int)Math.Round(y0 + (y1 - y0) * t);
                        pti[0] = MakePenContact(nx, ny,
                            POINTER_FLAG_UPDATE | POINTER_FLAG_INRANGE | POINTER_FLAG_INCONTACT, clampedPressure);
                        if (showArrows) ArrowOverlay.ShowArrow(1, nx, ny, "#PEN", 1000);
                        if (!InjectSyntheticPointerInput(_penDevice, pti, 1))
                            throw new InvalidOperationException("pen_failed: InjectSyntheticPointerInput UPDATE error " + Marshal.GetLastWin32Error());
                        if (stepDelayMs > 0) Thread.Sleep(stepDelayMs);
                    }
                }
            }
            finally
            {
                if (downSent)
                {
                    int[] last = points[points.Count - 1];
                    pti[0] = MakePenContact(last[0], last[1], POINTER_FLAG_UP, 0);
                    InjectSyntheticPointerInput(_penDevice, pti, 1);
                }
            }
        }

        private static POINTER_TYPE_INFO MakePenContact(int x, int y, uint flags, uint pressure)
        {
            POINTER_TYPE_INFO pti = new POINTER_TYPE_INFO();
            pti.type = PT_PEN;
            pti.penInfo.pointerInfo.pointerType = PT_PEN;
            pti.penInfo.pointerInfo.pointerId = 1;
            pti.penInfo.pointerInfo.pointerFlags = flags;
            pti.penInfo.pointerInfo.ptPixelLocation.X = x;
            pti.penInfo.pointerInfo.ptPixelLocation.Y = y;
            pti.penInfo.penFlags = 0;
            pti.penInfo.penMask = PEN_MASK_PRESSURE | PEN_MASK_TILT_X | PEN_MASK_TILT_Y;
            pti.penInfo.pressure = pressure;
            pti.penInfo.rotation = 0;
            pti.penInfo.tiltX = 0;
            pti.penInfo.tiltY = 0;
            return pti;
        }

        private static IntPtr MakeLParam(int low, int high)
        {
            int packed = (low & 0xFFFF) | ((high & 0xFFFF) << 16);
            return new IntPtr(packed);
        }

        private const uint CWP_SKIPINVISIBLE = 0x0001;
        private const uint CWP_SKIPDISABLED = 0x0002;
        private const uint CWP_SKIPTRANSPARENT = 0x0004;

        private const uint GA_ROOT = 2;
        private const uint BM_CLICK = 0x00F5;

        private const uint WM_MOUSEMOVE = 0x0200;
        private const uint WM_LBUTTONDOWN = 0x0201;
        private const uint WM_LBUTTONUP = 0x0202;
        private const uint WM_LBUTTONDBLCLK = 0x0203;
        private const uint WM_RBUTTONDOWN = 0x0204;
        private const uint WM_RBUTTONUP = 0x0205;
        private const uint WM_RBUTTONDBLCLK = 0x0206;
        private const uint WM_MBUTTONDOWN = 0x0207;
        private const uint WM_MBUTTONUP = 0x0208;
        private const uint WM_MBUTTONDBLCLK = 0x0209;
        private const uint WM_MOUSEWHEEL = 0x020A;
        private const uint WM_MOUSEHWHEEL = 0x020E;
        private const uint WM_KEYDOWN = 0x0100;
        private const uint WM_KEYUP = 0x0101;
        private const uint WM_CHAR = 0x0102;

        private const int MK_LBUTTON = 0x0001;
        private const int MK_RBUTTON = 0x0002;
        private const int MK_MBUTTON = 0x0010;

        private const uint TOUCH_FEEDBACK_NONE = 0x00000003;
        private const uint POINTER_FEEDBACK_NONE = 0x00000003;
        private const uint PT_TOUCH = 0x00000002;
        private const uint PT_PEN = 0x00000003;
        private const uint PEN_MASK_PRESSURE = 0x00000001;
        private const uint PEN_MASK_TILT_X = 0x00000004;
        private const uint PEN_MASK_TILT_Y = 0x00000008;
        private const uint POINTER_FLAG_INRANGE = 0x00000002;
        private const uint POINTER_FLAG_INCONTACT = 0x00000004;
        private const uint POINTER_FLAG_DOWN = 0x00010000;
        private const uint POINTER_FLAG_UPDATE = 0x00020000;
        private const uint POINTER_FLAG_UP = 0x00040000;
        private const uint TOUCH_MASK_CONTACTAREA = 0x00000001;
        private const uint TOUCH_MASK_ORIENTATION = 0x00000002;
        private const uint TOUCH_MASK_PRESSURE = 0x00000004;

        [StructLayout(LayoutKind.Sequential)]
        private struct POINT { public int X; public int Y; }

        [StructLayout(LayoutKind.Sequential)]
        private struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

        [StructLayout(LayoutKind.Sequential)]
        private struct GUITHREADINFO
        {
            public int cbSize;
            public uint flags;
            public IntPtr hwndActive;
            public IntPtr hwndFocus;
            public IntPtr hwndCapture;
            public IntPtr hwndMenuOwner;
            public IntPtr hwndMoveSize;
            public IntPtr hwndCaret;
            public RECT rcCaret;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct POINTER_INFO
        {
            public uint pointerType;
            public uint pointerId;
            public uint frameId;
            public uint pointerFlags;
            public IntPtr sourceDevice;
            public IntPtr hwndTarget;
            public POINT ptPixelLocation;
            public POINT ptHimetricLocation;
            public POINT ptPixelLocationRaw;
            public POINT ptHimetricLocationRaw;
            public uint dwTime;
            public uint historyCount;
            public int inputData;
            public uint dwKeyStates;
            public ulong PerformanceCount;
            public int ButtonChangeType;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct POINTER_TOUCH_INFO
        {
            public POINTER_INFO pointerInfo;
            public uint touchFlags;
            public uint touchMask;
            public RECT rcContact;
            public RECT rcContactRaw;
            public uint orientation;
            public uint pressure;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct POINTER_PEN_INFO
        {
            public POINTER_INFO pointerInfo;
            public uint penFlags;
            public uint penMask;
            public uint pressure;
            public uint rotation;
            public int tiltX;
            public int tiltY;
        }

        [StructLayout(LayoutKind.Explicit)]
        private struct POINTER_TYPE_INFO
        {
            [FieldOffset(0)] public uint type;
            [FieldOffset(8)] public POINTER_TOUCH_INFO touchInfo;
            [FieldOffset(8)] public POINTER_PEN_INFO penInfo;
        }

        [DllImport("user32.dll")] private static extern bool ScreenToClient(IntPtr hWnd, ref POINT lpPoint);
        [DllImport("user32.dll")] private static extern IntPtr WindowFromPoint(POINT pt);
        [DllImport("user32.dll")] private static extern bool IsWindowEnabled(IntPtr hWnd);
        [DllImport("user32.dll")] private static extern IntPtr GetAncestor(IntPtr hWnd, uint gaFlags);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
        [DllImport("user32.dll")] private static extern IntPtr ChildWindowFromPointEx(IntPtr hwndParent, POINT pt, uint flags);
        [DllImport("user32.dll", SetLastError = true)] private static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
        [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
        [DllImport("user32.dll")] private static extern bool GetGUIThreadInfo(uint idThread, ref GUITHREADINFO lpgui);
        [DllImport("user32.dll", SetLastError = true)] private static extern bool InitializeTouchInjection(uint maxCount, uint dwMode);
        [DllImport("user32.dll", SetLastError = true)] private static extern bool InjectTouchInput(uint count, [In] POINTER_TOUCH_INFO[] contacts);
        [DllImport("user32.dll", SetLastError = true)] private static extern IntPtr CreateSyntheticPointerDevice(uint pointerType, uint maxCount, uint mode);
        [DllImport("user32.dll", SetLastError = true)] private static extern bool InjectSyntheticPointerInput(IntPtr device, [In] POINTER_TYPE_INFO[] pointerInfo, uint count);
    }
}

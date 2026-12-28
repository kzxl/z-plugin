// Runs a command on its own Windows desktop, so GUI tests cannot be disturbed by the person using the
// computer (covering windows, mouse movement, Esc) and never show anything on their screen.
// Child processes inherit the desktop. Usage: launcher.exe <desktop-name> <exe> [args...]
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class PrivateDesktopLauncher
{
    private const int EXIT_DESKTOP_UNAVAILABLE = 90;
    private const int EXIT_START_FAILED = 91;
    private const uint GENERIC_ALL = 0x10000000;
    private const uint INFINITE = 0xFFFFFFFF;
    private const int STARTF_USESTDHANDLES = 0x100;

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct STARTUPINFO
    {
        public int cb;
        public string lpReserved;
        public string lpDesktop;
        public string lpTitle;
        public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
        public short wShowWindow, cbReserved2;
        public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct PROCESS_INFORMATION
    {
        public IntPtr hProcess, hThread;
        public int dwProcessId, dwThreadId;
    }

    public static int Main(string[] args)
    {
        string desktop = args[0];
        // The handle stays open until this process exits, which keeps the desktop alive for the child.
        if (CreateDesktop(desktop, IntPtr.Zero, IntPtr.Zero, 0, GENERIC_ALL, IntPtr.Zero) == IntPtr.Zero)
        {
            Console.Error.WriteLine("CreateDesktop failed, Win32 error " + Marshal.GetLastWin32Error());
            return EXIT_DESKTOP_UNAVAILABLE;
        }

        StringBuilder cmd = new StringBuilder();
        for (int i = 1; i < args.Length; i++) cmd.Append('"').Append(args[i]).Append("\" ");

        STARTUPINFO si = new STARTUPINFO();
        si.cb = Marshal.SizeOf(typeof(STARTUPINFO));
        si.lpDesktop = "WinSta0\\" + desktop;
        si.dwFlags = STARTF_USESTDHANDLES;
        si.hStdInput = GetStdHandle(-10);
        si.hStdOutput = GetStdHandle(-11);
        si.hStdError = GetStdHandle(-12);
        PROCESS_INFORMATION pi;
        if (!CreateProcess(null, cmd, IntPtr.Zero, IntPtr.Zero, true, 0, IntPtr.Zero, null, ref si, out pi))
        {
            Console.Error.WriteLine("CreateProcess failed, Win32 error " + Marshal.GetLastWin32Error());
            return EXIT_START_FAILED;
        }
        WaitForSingleObject(pi.hProcess, INFINITE);
        int code;
        return GetExitCodeProcess(pi.hProcess, out code) ? code : EXIT_START_FAILED;
    }

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr CreateDesktop(string name, IntPtr device, IntPtr devmode, int flags, uint access, IntPtr security);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CreateProcess(string app, StringBuilder cmd, IntPtr procAttr, IntPtr threadAttr, bool inherit, int flags, IntPtr env, string cwd, ref STARTUPINFO si, out PROCESS_INFORMATION pi);
    [DllImport("kernel32.dll")] private static extern uint WaitForSingleObject(IntPtr handle, uint ms);
    [DllImport("kernel32.dll")] private static extern bool GetExitCodeProcess(IntPtr handle, out int code);
    [DllImport("kernel32.dll")] private static extern IntPtr GetStdHandle(int id);
}

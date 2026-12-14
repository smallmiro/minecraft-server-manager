using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;

public static class McctlWindowsBootToken
{
    private const uint MachineScope = 1;
    private const uint NormalUserLevel = 0x20000;
    private const uint OpenLevel = 1;
    private const uint CreateNoWindow = 0x08000000;
    private const uint WaitIndefinitely = 0xffffffff;
    private const uint WaitSignaled = 0;

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct StartupInfo
    {
        internal int Size;
        internal string Reserved, Desktop, Title;
        internal int X, Y, XSize, YSize, XCount, YCount, FillAttribute, Flags;
        internal short ShowWindow, ReservedSize;
        internal IntPtr ReservedBytes, Input, Output, Error;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ProcessInformation
    {
        internal IntPtr Process, Thread;
        internal int ProcessId, ThreadId;
    }

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern bool SaferCreateLevel(uint scope, uint level, uint flags, out IntPtr handle, IntPtr reserved);

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern bool SaferComputeTokenFromLevel(IntPtr level, IntPtr input, out IntPtr token, uint flags, IntPtr reserved);

    [DllImport("advapi32.dll")]
    private static extern bool SaferCloseLevel(IntPtr level);

    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CreateProcessAsUser(IntPtr token, string application, StringBuilder arguments,
        IntPtr processAttributes, IntPtr threadAttributes, bool inheritHandles, uint flags, IntPtr environment,
        string directory, ref StartupInfo startup, out ProcessInformation process);

    [DllImport("kernel32.dll")]
    private static extern bool CloseHandle(IntPtr handle);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetExitCodeProcess(IntPtr handle, out int exitCode);

    // Start the fixed boot action as the same Windows owner without its administrator token.
    public static int Run(string application, string arguments, string directory)
    {
        IntPtr level;
        if (!SaferCreateLevel(MachineScope, NormalUserLevel, OpenLevel, out level, IntPtr.Zero))
            throw new Win32Exception(Marshal.GetLastWin32Error(), "Create normal user level");
        try
        {
            IntPtr token;
            if (!SaferComputeTokenFromLevel(level, IntPtr.Zero, out token, 0, IntPtr.Zero))
                throw new Win32Exception(Marshal.GetLastWin32Error(), "Compute normal user token");
            try
            {
                StartupInfo startup = new StartupInfo { Size = Marshal.SizeOf(typeof(StartupInfo)) };
                ProcessInformation process;
                if (!CreateProcessAsUser(token, application, new StringBuilder(arguments), IntPtr.Zero, IntPtr.Zero,
                    false, CreateNoWindow, IntPtr.Zero, directory, ref startup, out process))
                    throw new Win32Exception(Marshal.GetLastWin32Error(), "Start process with normal user token");
                try
                {
                    int result;
                    if (WaitForSingleObject(process.Process, WaitIndefinitely) != WaitSignaled ||
                        !GetExitCodeProcess(process.Process, out result))
                        throw new Win32Exception(Marshal.GetLastWin32Error(), "Get normal user process result");
                    return result;
                }
                finally
                {
                    CloseHandle(process.Thread);
                    CloseHandle(process.Process);
                }
            }
            finally
            {
                CloseHandle(token);
            }
        }
        finally
        {
            SaferCloseLevel(level);
        }
    }
}

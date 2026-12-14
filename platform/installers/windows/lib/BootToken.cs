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
    private const uint CreateSuspended = 4;
    private const uint WaitSignaled = 0;
    private const uint WaitTimeout = 258;
    private const uint KillJobOnClose = 0x2000;
    private const int JobExtendedLimitInformation = 9;
    private const uint WorkerTimeoutMilliseconds = 240000;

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

    [StructLayout(LayoutKind.Sequential)]
    private struct BasicJobLimits
    {
        internal long ProcessTimeLimit, JobTimeLimit;
        internal uint LimitFlags;
        internal UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize;
        internal uint ActiveProcessLimit;
        internal UIntPtr Affinity;
        internal uint PriorityClass, SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct JobIoCounters
    {
        internal ulong ReadOperations, WriteOperations, OtherOperations;
        internal ulong ReadBytes, WriteBytes, OtherBytes;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ExtendedJobLimits
    {
        internal BasicJobLimits Basic;
        internal JobIoCounters Io;
        internal UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed;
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

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool TerminateProcess(IntPtr handle, uint exitCode);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr CreateJobObject(IntPtr attributes, string name);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetInformationJobObject(IntPtr job, int informationClass, ref ExtendedJobLimits limits, int length);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint ResumeThread(IntPtr thread);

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
            try { return RunWorker(token, application, arguments, directory); }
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

    private static int RunWorker(IntPtr token, string application, string arguments, string directory)
    {
        IntPtr job = CreateJobObject(IntPtr.Zero, null);
        if (job == IntPtr.Zero)
            throw new Win32Exception(Marshal.GetLastWin32Error(), "Create the boot worker job");
        try
        {
            var limits = new ExtendedJobLimits { Basic = new BasicJobLimits { LimitFlags = KillJobOnClose } };
            if (!SetInformationJobObject(job, JobExtendedLimitInformation, ref limits, Marshal.SizeOf(typeof(ExtendedJobLimits))))
                throw new Win32Exception(Marshal.GetLastWin32Error(), "Set the boot worker job limits");

            var startup = new StartupInfo { Size = Marshal.SizeOf(typeof(StartupInfo)) };
            ProcessInformation process;
            if (!CreateProcessAsUser(token, application, new StringBuilder(arguments), IntPtr.Zero, IntPtr.Zero,
                false, CreateNoWindow | CreateSuspended, IntPtr.Zero, directory, ref startup, out process))
                throw new Win32Exception(Marshal.GetLastWin32Error(), "Start process with normal user token");
            try
            {
                if (!AssignProcessToJobObject(job, process.Process))
                {
                    int error = Marshal.GetLastWin32Error();
                    TerminateProcess(process.Process, 1);
                    throw new Win32Exception(error, "Associate the boot worker with its job");
                }
                if (ResumeThread(process.Thread) == uint.MaxValue)
                    throw new Win32Exception(Marshal.GetLastWin32Error(), "Resume the boot worker");
                uint wait = WaitForSingleObject(process.Process, WorkerTimeoutMilliseconds);
                if (wait == WaitTimeout)
                    throw new TimeoutException("The limited WSL boot worker did not finish.");
                int result;
                if (wait != WaitSignaled || !GetExitCodeProcess(process.Process, out result))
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
            CloseHandle(job);
        }
    }
}

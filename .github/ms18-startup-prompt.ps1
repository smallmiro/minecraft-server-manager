function Stop-StartupPasswordPrompt($Payload, [string]$Prompt) {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class StartupPasswordPrompt {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct StartupInfo {
        public int Size;
        public string Reserved, Desktop, Title;
        public int X, Y, XSize, YSize, XChars, YChars, Fill, Flags;
        public short Show, ReservedCount;
        public IntPtr ReservedPtr, StandardInput, StandardOutput, StandardError;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct Child {
        public IntPtr Process, Thread;
        public uint Pid, Tid;
    }

    [StructLayout(LayoutKind.Explicit, CharSet = CharSet.Unicode)]
    struct InputRecord {
        [FieldOffset(0)] public ushort EventType;
        [FieldOffset(4)] public int KeyDown;
        [FieldOffset(8)] public ushort RepeatCount;
        [FieldOffset(10)] public ushort VirtualKey;
        [FieldOffset(12)] public ushort ScanCode;
        [FieldOffset(14)] public ushort Character;
        [FieldOffset(16)] public uint Modifiers;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool CreateProcess(string application, StringBuilder command, IntPtr sa, IntPtr ta,
        bool inherit, uint flags, IntPtr env, string cwd, ref StartupInfo startup, out Child child);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool AttachConsole(uint id);
    [DllImport("kernel32.dll")]
    static extern bool FreeConsole();
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern IntPtr CreateFile(string path, uint access, uint share, IntPtr security,
        uint disposition, uint flags, IntPtr template);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern bool ReadConsoleOutputCharacter(IntPtr handle, StringBuilder data, uint length,
        uint position, out uint read);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern bool WriteConsoleInput(IntPtr handle, InputRecord[] records, uint length, out uint written);
    [DllImport("kernel32.dll")]
    static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);
    [DllImport("kernel32.dll")]
    static extern bool TerminateProcess(IntPtr handle, uint exitCode);
    [DllImport("kernel32.dll")]
    static extern bool CloseHandle(IntPtr handle);

    public static void Cancel(string shell, string script, string prompt) {
        var arguments = new StringBuilder("\"" + shell + "\" -NoProfile -ExecutionPolicy RemoteSigned -File \""
            + script + "\" -Action enable -Locale en");
        var startup = new StartupInfo { Size = Marshal.SizeOf(typeof(StartupInfo)), Flags = 1, Show = 0 };
        Child child;
        const uint newConsole = 16;
        if (!CreateProcess(shell, arguments, IntPtr.Zero, IntPtr.Zero, false,
            newConsole, IntPtr.Zero, null, ref startup, out child)) {
            throw new InvalidOperationException("Could not start the packaged prompt in its own console.");
        }

        FreeConsole();
        var output = new IntPtr(-1);
        var input = new IntPtr(-1);
        try {
            var attachDeadline = DateTime.UtcNow.AddSeconds(5);
            bool attached = false;
            while (DateTime.UtcNow < attachDeadline && WaitForSingleObject(child.Process, 0) == 258) {
                if (AttachConsole(child.Pid)) { attached = true; break; }
                Thread.Sleep(100);
            }
            if (!attached) {
                throw new InvalidOperationException("Could not attach only to the fixture console.");
            }
            output = CreateFile("CONOUT$", 0x80000000, 3, IntPtr.Zero, 3, 0, IntPtr.Zero);
            input = CreateFile("CONIN$", 0xC0000000, 3, IntPtr.Zero, 3, 0, IntPtr.Zero);
            if (output == new IntPtr(-1) || input == new IntPtr(-1)) {
                throw new InvalidOperationException("Could not access the fixture console buffers.");
            }

            var deadline = DateTime.UtcNow.AddSeconds(10);
            while (DateTime.UtcNow < deadline && WaitForSingleObject(child.Process, 0) == 258) {
                var text = new StringBuilder(4096);
                uint read;
                if (ReadConsoleOutputCharacter(output, text, 4096, 0, out read)
                    && text.ToString().Contains(prompt)) {
                    // Read-Host can temporarily disable processed Ctrl+C while reading secure input.
                    var press = new InputRecord { EventType = 1, KeyDown = 1, RepeatCount = 1,
                        VirtualKey = 0x43, ScanCode = 0x2E, Character = 3, Modifiers = 8 };
                    var release = press;
                    release.KeyDown = 0;
                    uint written;
                    if (!WriteConsoleInput(input, new[] { press, release }, 2, out written) || written != 2
                        || WaitForSingleObject(child.Process, 10000) != 0) {
                        throw new InvalidOperationException("The prompt did not exit after Ctrl+C.");
                    }
                    return;
                }
                Thread.Sleep(100);
            }
            throw new InvalidOperationException("The packaged password prompt was not observed.");
        } finally {
            if (output != new IntPtr(-1)) { CloseHandle(output); }
            if (input != new IntPtr(-1)) { CloseHandle(input); }
            FreeConsole();
            if (WaitForSingleObject(child.Process, 0) == 258) { TerminateProcess(child.Process, 1); }
            CloseHandle(child.Thread);
            CloseHandle(child.Process);
        }
    }
}
'@
    $exe = Get-BootPowerShellPath
    [StartupPasswordPrompt]::Cancel($exe, (Join-Path $Payload 'startup.ps1'), $Prompt)
}

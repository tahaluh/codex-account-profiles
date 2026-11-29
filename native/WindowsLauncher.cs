using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

internal static class WindowsLauncher
{
    private const uint CreateNoWindow = 0x08000000;
    private const uint ExtendedStartupInfoPresent = 0x00080000;
    private const uint StartfUseStdHandles = 0x00000100;
    private const uint JobObjectLimitKillOnJobClose = 0x00002000;
    private const int JobObjectExtendedLimitInformation = 9;
    private static readonly IntPtr HandleList = new IntPtr(0x00020002);
    private static readonly IntPtr JobList = new IntPtr(0x0002000D);
    private static readonly IntPtr InvalidHandle = new IntPtr(-1);

    private static int Main(string[] arguments)
    {
        try
        {
            string bin = Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, @"..\.."));
            string executable = File.ReadAllText(Path.Combine(bin, "windows-runtime.txt"), Encoding.UTF8).TrimEnd('\r', '\n');
            string script = Path.Combine(bin, "codex-account-profiles");
            if (!Path.IsPathRooted(executable) || !File.Exists(executable) || !File.Exists(script))
                throw new InvalidOperationException("The Codex launcher runtime is unavailable. Reload VS Code or enable Native Integration again.");

            Environment.SetEnvironmentVariable("ELECTRON_RUN_AS_NODE", "1");
            Environment.SetEnvironmentVariable("CODEX_ACCOUNT_PROFILES_NATIVE_INTEGRATION", "1");
            int launcherPid = Process.GetCurrentProcess().Id;
            int hostPid = FindParent(launcherPid);
            using (Process host = Process.GetProcessById(hostPid))
            {
                long startedAt = (long)(host.StartTime.ToUniversalTime() - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds;
                Environment.SetEnvironmentVariable("CODEX_ACCOUNT_PROFILES_HOST_STARTED_AT", startedAt.ToString());
            }
            Environment.SetEnvironmentVariable("CODEX_ACCOUNT_PROFILES_HOST_PID", hostPid.ToString());
            Environment.SetEnvironmentVariable("CODEX_ACCOUNT_PROFILES_LAUNCHER_PID", launcherPid.ToString());
            Environment.SetEnvironmentVariable("CODEX_ACCOUNT_PROFILES_DATA", Directory.GetParent(bin).FullName);
            var commandLine = new StringBuilder(Quote(executable)).Append(' ').Append(Quote(script));
            foreach (string argument in arguments) commandLine.Append(' ').Append(Quote(argument));
            return Run(executable, commandLine);
        }
        catch (Exception error)
        {
            Console.Error.WriteLine("Codex Account Profiles launcher: " + error.Message);
            return 1;
        }
    }

    private static int FindParent(int processId)
    {
        IntPtr snapshot = CreateToolhelp32Snapshot(2, 0);
        if (snapshot == InvalidHandle) throw new Win32Exception();
        try
        {
            var entry = new ProcessEntry();
            entry.Size = (uint)Marshal.SizeOf(entry);
            if (!Process32First(snapshot, ref entry)) throw new Win32Exception();
            do
            {
                if (entry.ProcessId == processId && entry.ParentProcessId > 0)
                    return (int)entry.ParentProcessId;
            } while (Process32Next(snapshot, ref entry));
            throw new InvalidOperationException("Could not identify the Codex launcher parent process.");
        }
        finally { CloseHandle(snapshot); }
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct ProcessEntry
    {
        public uint Size, Usage, ProcessId;
        public UIntPtr DefaultHeapId;
        public uint ModuleId, Threads, ParentProcessId;
        public int PriorityClass;
        public uint Flags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string ExeFile;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint processId);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern bool Process32First(IntPtr snapshot, ref ProcessEntry entry);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern bool Process32Next(IntPtr snapshot, ref ProcessEntry entry);

    // Windows C-runtime argv parsing treats backslashes specially before a quote.
    private static string Quote(string argument)
    {
        var quoted = new StringBuilder().Append('"');
        int slashes = 0;
        foreach (char c in argument)
        {
            if (c == '\\') { slashes++; continue; }
            quoted.Append('\\', c == '"' ? slashes * 2 + 1 : slashes).Append(c);
            slashes = 0;
        }
        return quoted.Append('\\', slashes * 2).Append('"').ToString();
    }

    private static int Run(string executable, StringBuilder commandLine)
    {
        IntPtr job = CreateJobObject(IntPtr.Zero, null);
        if (job == IntPtr.Zero) throw new Win32Exception();
        IntPtr attributes = IntPtr.Zero, handles = IntPtr.Zero, jobs = IntPtr.Zero;
        bool attributesReady = false;
        var startup = new StartupInfoEx();
        var child = new ProcessInformation();
        try
        {
            var limits = new JobLimits();
            limits.Basic.LimitFlags = JobObjectLimitKillOnJobClose;
            if (!SetInformationJobObject(job, JobObjectExtendedLimitInformation, ref limits, (uint)Marshal.SizeOf(limits)))
                throw new Win32Exception();

            startup.Info.Size = (uint)Marshal.SizeOf(startup);
            startup.Info.Flags = StartfUseStdHandles;
            startup.Info.Stdin = InheritableStdHandle(-10);
            startup.Info.Stdout = InheritableStdHandle(-11);
            startup.Info.Stderr = InheritableStdHandle(-12);

            IntPtr size = IntPtr.Zero;
            InitializeProcThreadAttributeList(IntPtr.Zero, 2, 0, ref size);
            if (size == IntPtr.Zero) throw new Win32Exception();
            attributes = Marshal.AllocHGlobal(size);
            if (!InitializeProcThreadAttributeList(attributes, 2, 0, ref size)) throw new Win32Exception();
            attributesReady = true;
            startup.Attributes = attributes;

            handles = Marshal.AllocHGlobal(3 * IntPtr.Size);
            Marshal.Copy(new[] { startup.Info.Stdin, startup.Info.Stdout, startup.Info.Stderr }, 0, handles, 3);
            jobs = Marshal.AllocHGlobal(IntPtr.Size);
            Marshal.WriteIntPtr(jobs, job);
            if (!UpdateProcThreadAttribute(attributes, 0, HandleList, handles, new IntPtr(3 * IntPtr.Size), IntPtr.Zero, IntPtr.Zero)
                || !UpdateProcThreadAttribute(attributes, 0, JobList, jobs, new IntPtr(IntPtr.Size), IntPtr.Zero, IntPtr.Zero))
                throw new Win32Exception();

            // The child starts inside the job, including if this launcher is terminated during creation.
            if (!CreateProcess(executable, commandLine, IntPtr.Zero, IntPtr.Zero, true,
                CreateNoWindow | ExtendedStartupInfoPresent, IntPtr.Zero, null, ref startup, out child))
                throw new Win32Exception();
        }
        catch
        {
            CloseHandle(job);
            throw;
        }
        finally
        {
            CloseIfValid(startup.Info.Stdin);
            CloseIfValid(startup.Info.Stdout);
            CloseIfValid(startup.Info.Stderr);
            if (attributesReady) DeleteProcThreadAttributeList(attributes);
            Marshal.FreeHGlobal(attributes);
            Marshal.FreeHGlobal(handles);
            Marshal.FreeHGlobal(jobs);
        }

        CloseHandle(child.Thread);
        try
        {
            uint exit;
            if (WaitForSingleObject(child.Process, 0xffffffff) != 0 || !GetExitCodeProcess(child.Process, out exit))
                throw new Win32Exception();
            return unchecked((int)exit);
        }
        finally
        {
            CloseHandle(child.Process);
            CloseHandle(job);
        }
    }

    private static IntPtr InheritableStdHandle(int stream)
    {
        IntPtr source = GetStdHandle(stream);
        IntPtr duplicate;
        if (source == IntPtr.Zero || source == InvalidHandle)
        {
            var security = new SecurityAttributes { Size = (uint)Marshal.SizeOf(typeof(SecurityAttributes)), Inherit = true };
            duplicate = CreateFile("NUL", stream == -10 ? 0x80000000u : 0x40000000u, 3, ref security, 3, 0, IntPtr.Zero);
            if (duplicate == InvalidHandle) throw new Win32Exception();
        }
        else
        {
            IntPtr current = GetCurrentProcess();
            if (!DuplicateHandle(current, source, current, out duplicate, 0, true, 2)) throw new Win32Exception();
        }
        return duplicate;
    }

    private static void CloseIfValid(IntPtr handle)
    {
        if (handle != IntPtr.Zero && handle != InvalidHandle) CloseHandle(handle);
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct StartupInfo
    {
        public uint Size;
        public IntPtr Reserved, Desktop, Title;
        public uint X, Y, XSize, YSize, XCount, YCount, Fill, Flags;
        public ushort Show, ReservedSize;
        public IntPtr ReservedBytes, Stdin, Stdout, Stderr;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct StartupInfoEx { public StartupInfo Info; public IntPtr Attributes; }

    [StructLayout(LayoutKind.Sequential)]
    private struct ProcessInformation { public IntPtr Process, Thread; public uint Pid, Tid; }

    [StructLayout(LayoutKind.Sequential)]
    private struct SecurityAttributes
    {
        public uint Size;
        public IntPtr Descriptor;
        [MarshalAs(UnmanagedType.Bool)] public bool Inherit;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct BasicJobLimits
    {
        public long PerProcessUserTime, PerJobUserTime;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSet, MaximumWorkingSet;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass, SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct JobLimits
    {
        public BasicJobLimits Basic;
        public ulong ReadOperations, WriteOperations, OtherOperations, ReadBytes, WriteBytes, OtherBytes;
        public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed;
    }

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern IntPtr CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetInformationJobObject(IntPtr job, int infoClass, ref JobLimits limits, uint size);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, int flags, ref IntPtr size);
    [DllImport("kernel32.dll")]
    private static extern void DeleteProcThreadAttributeList(IntPtr list);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool UpdateProcThreadAttribute(IntPtr list, uint flags, IntPtr attribute, IntPtr value, IntPtr size, IntPtr previous, IntPtr returnSize);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern bool CreateProcess(string application, StringBuilder commandLine, IntPtr processAttributes,
        IntPtr threadAttributes, bool inheritHandles, uint flags, IntPtr environment, string cwd,
        ref StartupInfoEx startupInfo, out ProcessInformation processInformation);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern IntPtr CreateFile(string name, uint access, uint share, ref SecurityAttributes attributes,
        uint creation, uint flags, IntPtr template);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool DuplicateHandle(IntPtr sourceProcess, IntPtr source, IntPtr targetProcess,
        out IntPtr target, uint access, bool inherit, uint options);
    [DllImport("kernel32.dll")]
    private static extern IntPtr GetCurrentProcess();
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr GetStdHandle(int which);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetExitCodeProcess(IntPtr process, out uint code);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr handle);
}

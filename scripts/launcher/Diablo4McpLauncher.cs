using System;
using System.Diagnostics;
using System.IO;

namespace Diablo4Mcp
{
    internal static class Program
    {
        private static string ResolveRepoDir()
        {
            string exeDir = AppDomain.CurrentDomain.BaseDirectory;
            if (File.Exists(Path.Combine(exeDir, "start-d4-mcp.ps1")))
            {
                return exeDir;
            }
            string cwd = Environment.CurrentDirectory;
            if (File.Exists(Path.Combine(cwd, "start-d4-mcp.ps1")))
            {
                return cwd;
            }
            return exeDir;
        }

        private static int Main(string[] args)
        {
            Console.Title = "Diablo 4 MCP";
            string repoDir = ResolveRepoDir();
            string scriptPath = Path.Combine(repoDir, "start-d4-mcp.ps1");

            if (!File.Exists(scriptPath))
            {
                Console.ForegroundColor = ConsoleColor.Red;
                Console.WriteLine("Could not find start-d4-mcp.ps1 in: " + repoDir);
                Console.WriteLine("Keep Diablo4-MCP.exe inside the repo folder and create a Desktop shortcut or pin it to the Taskbar.");
                Console.ResetColor();
                Console.WriteLine("Press any key to exit...");
                Console.ReadKey(true);
                return 1;
            }

            string extraArgs = args.Length > 0 ? " " + string.Join(" ", args) : "";
            var psi = new ProcessStartInfo
            {
                FileName = "powershell.exe",
                Arguments = "-NoLogo -NoProfile -ExecutionPolicy Bypass -File \"" + scriptPath + "\"" + extraArgs,
                WorkingDirectory = repoDir,
                UseShellExecute = false
            };

            using (var proc = Process.Start(psi))
            {
                if (proc == null)
                {
                    Console.WriteLine("Failed to launch PowerShell.");
                    Console.ReadKey(true);
                    return 1;
                }

                Console.CancelKeyPress += (sender, e) =>
                {
                    e.Cancel = true;
                };

                proc.WaitForExit();
                if (proc.ExitCode != 0)
                {
                    Console.WriteLine();
                    Console.WriteLine("Launcher exited with code " + proc.ExitCode + ". Press any key to close...");
                    Console.ReadKey(true);
                }
                return proc.ExitCode;
            }
        }
    }
}

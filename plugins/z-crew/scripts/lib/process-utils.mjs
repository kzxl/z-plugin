import { spawn, execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const SAFE_ARG_RE = /^[a-zA-Z0-9._:/-]+$/;

export function validateSafeArg(value, fieldName) {
  if (typeof value !== 'string' || !SAFE_ARG_RE.test(value)) {
    throw new Error(`Invalid ${fieldName}: contains disallowed characters.`);
  }
  return value;
}

async function readWindowsRegPath(regKey) {
  try {
    const { stdout } = await execFileAsync('reg.exe', ['query', regKey, '/v', 'Path'], {
      windowsHide: true,
      timeout: 2000,
    });
    const match = stdout.match(/\bPath\s+REG_(?:EXPAND_)?SZ\s+(.+)/i);
    if (!match) return '';
    return match[1].trim().replace(/%([^%]+)%/g, (_, name) => process.env[name] ?? `%${name}%`);
  } catch {
    return '';
  }
}

export async function getFreshWindowsPath() {
  const [userPath, machinePath] = await Promise.all([
    readWindowsRegPath('HKCU\\Environment'),
    readWindowsRegPath('HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment'),
  ]);

  const home = os.homedir();
  const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
  const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const wellKnownDirs = [
    path.join(home, '.grok', 'bin'),
    path.join(localAppData, 'Programs', 'OpenAI', 'Codex', 'bin'),
    path.join(home, '.local', 'bin'),
    path.join(appData, 'npm'),
    path.join(home, '.qoder', 'bin', 'qodercli'),
  ];

  const combined = [userPath, machinePath, process.env.PATH ?? '', ...wellKnownDirs].join(';');
  const seen = new Set();
  const unique = [];

  for (const entry of combined.split(';')) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(trimmed);
  }
  return unique.join(';');
}

export async function resolveBinary(binary, overrideWinPath) {
  if (!binary || typeof binary !== 'string') return null;

  // Explicit absolute or relative path check first
  if (path.isAbsolute(binary) || binary.includes('/') || binary.includes('\\')) {
    return fs.existsSync(binary) ? binary : null;
  }

  const isWin = process.platform === 'win32';
  const lookupCmd = isWin ? 'where.exe' : 'which';
  const freshPath = isWin ? (overrideWinPath ?? (await getFreshWindowsPath())) : process.env.PATH;

  try {
    const { stdout } = await execFileAsync(lookupCmd, [binary], {
      env: freshPath ? { ...process.env, PATH: freshPath } : process.env,
      windowsHide: true,
      timeout: 5000,
    });
    const candidates = stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (candidates.length > 0) {
      if (isWin) {
        const priority = ['.exe', '.cmd', '.bat', '.com'];
        for (const ext of priority) {
          const hit = candidates.find((c) => path.extname(c).toLowerCase() === ext);
          if (hit) return hit;
        }
        const nonPs1 = candidates.find((c) => path.extname(c).toLowerCase() !== '.ps1');
        return nonPs1 ?? candidates[0];
      }
      return candidates[0];
    }
  } catch {
    // Fall through to direct directory scan on Windows
  }

  if (isWin && freshPath) {
    const exts = ['.exe', '.cmd', '.bat'];
    for (const dir of freshPath.split(';')) {
      if (!dir) continue;
      for (const ext of exts) {
        const candidate = path.join(dir, `${binary}${ext}`);
        if (fs.existsSync(candidate)) return candidate;
      }
    }
  }

  return null;
}

export async function probeBinaryVersion(resolvedPath, timeoutMs = 4000) {
  if (!resolvedPath) return null;
  const isWin = process.platform === 'win32';
  const ext = path.extname(resolvedPath).toLowerCase();
  const needsCmdWrapper = isWin && (ext === '.cmd' || ext === '.bat' || ext === '');

  try {
    const cmd = needsCmdWrapper ? 'cmd.exe' : resolvedPath;
    const args = needsCmdWrapper ? ['/d', '/s', '/c', resolvedPath, '--version'] : ['--version'];
    const { stdout, stderr } = await execFileAsync(cmd, args, {
      windowsHide: true,
      timeout: timeoutMs,
      maxBuffer: 256 * 1024,
    });
    const line = `${stdout}\n${stderr}`
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean);
    return line ? line.slice(0, 120) : null;
  } catch {
    return null;
  }
}

export function spawnCli(command, args, options) {
  const isWin = process.platform === 'win32';
  const ext = path.extname(command).toLowerCase();
  const needsCmdWrapper = isWin && (ext === '.cmd' || ext === '.bat' || ext === '');

  const child = needsCmdWrapper
    ? spawn('cmd.exe', ['/d', '/s', '/c', command, ...args], {
        cwd: options.cwd,
        env: { ...process.env, ...options.env },
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      })
    : spawn(command, args, {
        cwd: options.cwd,
        env: { ...process.env, ...options.env },
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });

  if (child.stdin) {
    child.stdin.on('error', () => {
      // Ignore EPIPE if child closes stdin early
    });
    if (options.stdinText !== undefined) {
      child.stdin.write(options.stdinText, 'utf8');
    }
    child.stdin.end();
  }

  return child;
}

export async function killProcessTree(child) {
  const pid = child.pid;
  if (!pid || pid <= 0) return;

  if (process.platform === 'win32') {
    try {
      await execFileAsync('taskkill', ['/PID', String(pid), '/T', '/F'], {
        windowsHide: true,
        timeout: 5000,
      });
    } catch {
      // Restricted hosts can deny taskkill while allowing termination of the
      // child process through its existing handle.
      child.kill('SIGKILL');
    }
    return;
  }

  try {
    process.kill(pid, 'SIGTERM');
  } catch {
    return;
  }

  await new Promise((resolve) => {
    setTimeout(() => {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // Already exited
      }
      resolve();
    }, 300);
  });
}

export async function runShellCommand(command, cwd, timeoutMs = 120_000, signal, extraEnv = {}) {
  const MAX_OUTPUT = 32 * 1024;
  return new Promise((resolve) => {
    const child = spawn(command, {
      cwd,
      env: { ...process.env, ...extraEnv },
      shell: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });

    let output = '';
    let timedOut = false;

    const append = (chunk) => {
      if (output.length >= MAX_OUTPUT) return;
      output += chunk.toString('utf8').slice(0, MAX_OUTPUT - output.length);
    };

    child.stdout?.on('data', append);
    child.stderr?.on('data', append);

    const timer = setTimeout(() => {
      timedOut = true;
      void killProcessTree(child);
    }, timeoutMs);
    const abort = () => { void killProcessTree(child); };
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();

    const release = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    };

    child.on('error', (err) => {
      release();
      resolve({
        exitCode: 1,
        output: `${output}\n${err.message}`.trim(),
        timedOut,
      });
    });

    child.on('close', (code) => {
      release();
      resolve({
        exitCode: code ?? (timedOut ? 124 : 1),
        output: output.trim(),
        timedOut,
      });
    });
  });
}

// Match the Changes panel, including a terminal shown outside the active space.
export function location(space, focus, panes, platform = "macos") {
  const pane = panes.find(p => p.pane === focus?.pane);
  const terminal = focus?.terminal;
  const on = terminal ? terminal.match(/^([^/]+)\//)?.[1] ?? null : space?.machine ?? null;
  return { platform, on, cwd: focus?.cwd || pane?.cwd || space?.folder };
}

function output(result) {
  if (result.code !== 0) {
    const error = new Error(result.stderr.trim() || "Command failed");
    error.code = result.code;
    throw error;
  }
  return result.stdout;
}

function runGit({ cwd, on, platform = "macos" }, exec, hc, ...args) {
  const command = ["-C", cwd, ...args];
  return on
    ? hc(["exec", "--on", on, "--", "git", ...command])
    : exec(platform === "macos" ? "/usr/bin/git" : "git", command);
}

// Use the displayed branch's upstream, never a default push refspec for other branches.
export async function pushBranch({ on, cwd }, branch, exec) {
  const ref = "refs/heads/" + branch;
  const format = "%(HEAD) %(refname) %(upstream:remotename) %(upstream:remoteref)";
  const result = await exec("git", ["for-each-ref", "--format=" + format, ref], { on, cwd });
  const [head, current, remote, target] = output(result).trim().split(/\s+/);
  if (head !== "*" || current !== ref) throw new Error("当前分支已变更，请刷新后重试");
  if (!remote || remote === "." || !target?.startsWith("refs/heads/")) throw new Error("未设置远端上游分支");
  output(await exec("git", ["push", "--no-follow-tags", "--", remote, ref + ":" + target], { on, cwd, timeout: 120_000 }));
}

function githubRemote(remote) {
  if (!remote.includes("://")) {
    const colon = remote.indexOf(":");
    if (colon < 1) return null;
    remote = "ssh://" + remote.slice(0, colon) + "/" + remote.slice(colon + 1);
  }
  let url;
  try { url = new URL(remote); } catch { return null; }
  const host = url.hostname.toLowerCase();
  if (!["http:", "https:", "ssh:", "git:"].includes(url.protocol)) return null;
  if (host !== "github.com" && !(url.protocol === "ssh:" && host === "ssh.github.com")) return null;

  const parts = url.pathname.replace(/^\/+|\/+$/g, "").split("/");
  if (parts.length !== 2) return null;
  parts[1] = parts[1].replace(/\.git$/, "");
  if (!parts.every(name => /^[\w.-]{1,100}$/.test(name) && name !== "." && name !== "..")) return null;
  return "https://github.com/" + parts.join("/");
}

export async function githubUrl(target, exec, hc) {
  if (!target.cwd) return null;
  const result = await runGit(target, exec, hc, "remote");
  if (result.code !== 0) return null;
  const names = result.stdout.split(/\r?\n/).filter(Boolean);
  names.sort((a, b) => (b === "origin") - (a === "origin"));
  for (const name of names) {
    const urls = output(await runGit(target, exec, hc, "remote", "get-url", "--all", "--", name));
    for (const remote of urls.split(/\r?\n/)) {
      const url = githubRemote(remote);
      if (url) return url;
    }
  }
  return null;
}

function authority(host) {
  if (/^[a-z0-9._-]+$/.test(host)) return host;
  const [name, user] = host.split("@").reverse();
  const json = JSON.stringify({ hostName: name, user });
  return [...json].map(c => c.charCodeAt(0).toString(16).padStart(2, "0")).join("");
}

async function sshTarget(on, hc) {
  const { machines } = JSON.parse(output(await hc(["machine", "ls", "--json"])));
  const machine = machines.find(m => m.name === on);
  return machine?.via ? null : machine?.target;
}

const encodePath = path => path.split("/").map(encodeURIComponent).join("/");

async function runCode(exec, ...args) {
  const launch = 'if command -v code >/dev/null; then exec code "$@"; fi\n'
    + 'exec "/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code" "$@"';
  output(await exec("sh", ["-c", launch, "code", ...args], { timeout: 10000 }));
  return true;
}

export async function openVscodeFile({ on, folder, path, line, column }, exec, hc) {
  const position = `:${line ?? 1}${column ? ":" + column : ""}`;
  if (!on) return line ? runCode(exec, "--goto", path + position) : runCode(exec, path);
  const host = await sshTarget(on, hc);
  if (!host) return false;
  if ([path, folder].some(p => p?.startsWith("~/"))) {
    const home = output(await hc(["exec", "--on", on, "--", "sh", "-c", 'printf %s "$HOME"']));
    if (path.startsWith("~/")) path = home + path.slice(1);
    if (folder?.startsWith("~/")) folder = home + folder.slice(1);
  }
  if (!path.startsWith("/")) throw new Error("SSH requires an absolute Unix path");
  if (!folder?.startsWith("/")) folder = path.slice(0, path.lastIndexOf("/")) || "/";
  try {
    const root = await exec("git", ["-C", folder, "rev-parse", "--show-toplevel"], { on, timeout: 4000 });
    if (root.code === 0 && root.stdout.startsWith("/")) folder = root.stdout.replace(/\r?\n$/, "");
  } catch {
    // A Space can still be opened without Git.
  }
  const base = `vscode-remote://ssh-remote+${authority(host)}`;
  const file = base + encodePath(path) + position;
  // Submit both in one request so Code finds or opens the exact folder window before opening the file.
  return runCode(exec, "--folder-uri", base + encodePath(folder), "--file-uri", file, "--goto");
}

export async function openProject(app, { cwd, on, platform = "macos" }, exec, hc, launcher) {
  const mac = platform === "macos";
  const explorer = app === "explorer";
  if (explorer && !mac) {
    // Never pass a remote path to the local file manager.
    const paths = cwd && !on ? [cwd] : [];
    if (platform === "windows") {
      await exec("explorer.exe", paths); // Explorer can return 1 on success.
      return;
    }
    return output(await exec("xdg-open", paths.length ? paths : ["."]));
  }
  if (!cwd && !explorer) throw new Error("No folder selected");
  const git = app === "gitui";
  let folder = cwd;
  if (git) {
    const result = await runGit({ cwd, on, platform }, exec, hc, "rev-parse", "--show-toplevel");
    folder = output(result).replace(/\r?\n$/, "");
  }
  let target = folder;
  if (on && folder) {
    const host = await sshTarget(on, hc);
    if (!host) throw new Error(`No SSH target for ${on}`);
    if (!folder.startsWith("/")) throw new Error("SSH requires an absolute Unix path");
    const path = encodePath(folder);
    if (git || explorer || (!mac && app === "zed")) target = `ssh://${host}${path}`;
    else if (app === "zed") target = `zed://ssh/${host}${path}`;
    else {
      const scheme = mac ? "vscode://vscode-remote/" : "vscode-remote://";
      target = `${scheme}ssh-remote+${authority(host)}${path.replace(/\/$/, "")}/`;
    }
  }
  // GitUI is a desktop app: launch it locally, even for a remote worktree.
  if (git) {
    const command = mac ? launcher ?? "/Applications/GitUI.app/Contents/MacOS/gitui-launcher" : "gitui-launcher";
    output(await exec(command, [target]));
  } else if (explorer) {
    const open = (name, path) => exec("/usr/bin/open", ["-a", name, ...(path ? [path] : [])]);
    if ((await open("Explorer", target)).code !== 0) output(await open("Finder", on ? null : cwd));
  } else if (mac) {
    output(await exec("/usr/bin/open", ["-a", app === "zed" ? "Zed" : "Visual Studio Code", target]));
  } else if (app === "zed") output(await exec("zed", [target]));
  else output(await exec("code", on ? ["--folder-uri", target] : [target]));
}

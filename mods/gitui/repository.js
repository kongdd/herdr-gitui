// Match the Changes panel, including a terminal shown outside the active space.
export function location(space, focus, panes, platform = "macos") {
  const pane = panes.find(p => p.pane === focus?.pane);
  const terminal = focus?.terminal;
  const on = terminal ? terminal.match(/^([^/]+)\//)?.[1] ?? null : space?.machine ?? null;
  return { platform, on, cwd: focus?.cwd || pane?.cwd || space?.folder };
}

function output(result) {
  if (result.code !== 0) throw new Error(result.stderr.trim() || "Command failed");
  return result.stdout;
}

function authority(host) {
  if (/^[a-z0-9._-]+$/.test(host)) return host;
  const [name, user] = host.split("@").reverse();
  const json = JSON.stringify({ hostName: name, user });
  return [...json].map(c => c.charCodeAt(0).toString(16).padStart(2, "0")).join("");
}

export async function openProject(app, { cwd, on, platform = "macos" }, exec, hc, launcher) {
  const mac = platform === "macos";
  if (app === "explorer") {
    // Never pass a remote path to the local file manager.
    const paths = cwd && !on ? [cwd] : [];
    if (platform === "windows") {
      await exec("explorer.exe", paths); // Explorer can return 1 on success.
      return;
    }
    if (!mac) return output(await exec("xdg-open", paths.length ? paths : ["."]));
    const open = name => exec("/usr/bin/open", ["-a", name, ...paths]);
    if ((await open("Explorer")).code !== 0) output(await open("Finder"));
    return;
  }
  if (!cwd) throw new Error("No folder selected");
  const git = app === "gitui";
  let folder = cwd;
  if (git) {
    const args = ["-C", cwd, "rev-parse", "--show-toplevel"];
    const result = on
      ? await hc(["exec", "--on", on, "--", "git", ...args])
      : await exec(mac ? "/usr/bin/git" : "git", args);
    folder = output(result).replace(/\r?\n$/, "");
  }
  let target = folder;
  if (on) {
    const { machines } = JSON.parse(output(await hc(["machine", "ls", "--json"])));
    const machine = machines.find(m => m.name === on);
    if (!machine?.target || machine.via) throw new Error(`No SSH target for ${on}`);
    if (!folder.startsWith("/")) throw new Error("SSH requires an absolute Unix path");
    const path = folder.split("/").map(encodeURIComponent).join("/");
    const host = machine.target;
    if (git || (!mac && app === "zed")) target = `ssh://${host}${path}`;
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
  } else if (mac) {
    output(await exec("/usr/bin/open", ["-a", app === "zed" ? "Zed" : "Visual Studio Code", target]));
  } else if (app === "zed") output(await exec("zed", [target]));
  else output(await exec("code", on ? ["--folder-uri", target] : [target]));
}

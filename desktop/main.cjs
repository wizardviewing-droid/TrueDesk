const { app, BrowserWindow, dialog, ipcMain, shell } = require("electron");
const { spawn } = require("child_process");
const fs = require("fs");
const http = require("http");
const net = require("net");
const os = require("os");
const path = require("path");
const { pathToFileURL } = require("url");
const sage = require("./sage.cjs");

app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
app.commandLine.appendSwitch("disable-features", "ServiceWorker");

const APPLICATION = "Y:\\accounts\\Tools\\Task application";
const LOCAL_DIR = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "TrueDesk");
app.setPath("userData", path.join(LOCAL_DIR, "runtime"));

let PORT = 4173;
const SHEET = /\.(xlsx|xlsm|xlsb|xls|csv)$/i;

function serverEntry() {
  const packed = path.join(process.resourcesPath, "app-server", "server", "index.mjs");
  const local = path.join(__dirname, "..", ".output", "server", "index.mjs");
  return fs.existsSync(packed) ? packed : local;
}

function portIsFree(port) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.unref();
    probe.once("error", () => resolve(false));
    probe.listen(port, "127.0.0.1", () => {
      probe.close(() => resolve(true));
    });
  });
}

// The remote desktop is one computer shared by the whole team. Port 4173 can
// belong to somebody else's already-open True Desk, so never reuse a busy port.
async function claimDeskPort() {
  for (let port = 4173; port < 4373; port += 1) {
    if (await portIsFree(port)) return port;
  }
  throw new Error("True Desk could not find a free port on this computer.");
}

function readUrl(url) {
  return new Promise((resolve) => {
    const request = http.get(url, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => {
        if (body.length < 200) body += chunk;
      });
      response.on("end", () => resolve({ status: response.statusCode || 0, body: body.trim() }));
    });
    request.setTimeout(2000, () => {
      request.destroy();
      resolve(null);
    });
    request.on("error", () => resolve(null));
  });
}

async function startServer() {
  const entry = serverEntry();
  if (!fs.existsSync(entry)) throw new Error("The desk files were not packed with this app.");
  process.env.HOST = "127.0.0.1";
  process.env.PORT = String(PORT);
  process.env.NITRO_HOST = "127.0.0.1";
  process.env.NITRO_PORT = String(PORT);
  process.chdir(path.dirname(entry));
  await import(pathToFileURL(entry).href);
}

function waitForDesk() {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = async () => {
      const marker = await readUrl(`http://127.0.0.1:${PORT}/desk-build.txt`);
      if (marker && marker.status === 200 && marker.body.split(/\s+/)[0] === app.getVersion()) {
        resolve();
        return;
      }
      if (Date.now() - started > 40000) reject(new Error("True Desk did not start."));
      else setTimeout(tick, 150);
    };
    tick();
  });
}

function openingFile(title, message) {
  const file = path.join(app.getPath("temp"), "truedesk-opening.html");
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>html,body{margin:0;height:100%;background:#01033a;color:#f6f1e7;font:600 22px "Segoe UI",sans-serif;display:flex;align-items:center;justify-content:center}p{margin:0;max-width:28rem;text-align:center;line-height:1.4}</style></head><body><p>${message}</p></body></html>`;
  fs.writeFileSync(file, html);
  return file;
}

function createWindow() {
  const icon = iconFile();
  const window = new BrowserWindow({
    width: 1280,
    height: 840,
    title: `True Desk ${app.getVersion()}`,
    backgroundColor: "#01033a",
    autoHideMenuBar: true,
    show: true,
    icon: icon || undefined,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("mailto:")) {
      void openMailto(url);
      return { action: "deny" };
    }
    return { action: "allow" };
  });
  window.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith("mailto:")) return;
    event.preventDefault();
    void openMailto(url);
  });
  const splash = window.loadFile(openingFile("True Desk", `Opening True Desk ${app.getVersion()}…`)).catch(() => {});
  return { window, splash };
}

ipcMain.handle("pick-folder", async (_event, start) => {
  const parent = BrowserWindow.getFocusedWindow();
  const result = await dialog.showOpenDialog(parent ?? undefined, {
    title: "Select the folder",
    defaultPath: typeof start === "string" && start.trim() ? start.trim() : undefined,
    properties: ["openDirectory"],
  });
  if (result.canceled || !result.filePaths[0]) return null;
  return result.filePaths[0];
});

ipcMain.handle("save-sheet", async (_event, payload) => {
  const parent = BrowserWindow.getFocusedWindow();
  const suggested = typeof payload?.name === "string" ? path.basename(payload.name).replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").trim().slice(0, 180) : "";
  const result = await dialog.showSaveDialog(parent ?? undefined, {
    title: "Save the Excel sheet",
    defaultPath: suggested || "AX remittance.xlsx",
    filters: [{ name: "Excel workbook", extensions: ["xlsx"] }],
  });
  if (result.canceled || !result.filePath) return "";
  let filePath = result.filePath;
  if (!/\.xlsx$/i.test(filePath)) filePath += ".xlsx";
  const bytes = Buffer.from(String(payload?.base64 || ""), "base64");
  if (!bytes.length) throw new Error("That workbook could not be saved.");
  await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
  await fs.promises.writeFile(filePath, bytes);
  return filePath;
});

function assertDeskPath(value) {
  if (typeof value !== "string") throw new Error("That path is not usable.");
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 400 || /[\u0000-\u001f]/.test(trimmed)) throw new Error("That path is not usable.");
  return path.resolve(trimmed);
}

function insideRoot(root, target) {
  const base = assertDeskPath(root);
  const file = assertDeskPath(target);
  const prefix = base.endsWith(path.sep) ? base : base + path.sep;
  if (file.toLowerCase() !== base.toLowerCase() && !file.toLowerCase().startsWith(prefix.toLowerCase())) {
    throw new Error("That file is outside the saved lists folder.");
  }
  return file;
}

ipcMain.handle("letters-list", async (_event, root) => {
  const base = assertDeskPath(root);
  const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const now = new Date();
  const targets = [new Date(now.getFullYear(), now.getMonth() - 1, 1), now].map((date) => ({
    year: String(date.getFullYear()),
    month: months[date.getMonth()],
  }));
  const found = [];
  for (const target of targets) {
    const yearPath = path.join(base, target.year);
    let entries = [];
    try {
      entries = await fs.promises.readdir(yearPath, { withFileTypes: true });
    } catch {
      continue;
    }
    const folder = entries.find((entry) => entry.isDirectory() && entry.name.toLowerCase().startsWith(target.month.toLowerCase()));
    if (!folder) continue;
    const monthPath = path.join(yearPath, folder.name);
    const files = await fs.promises.readdir(monthPath, { withFileTypes: true });
    for (const file of files) {
      if (!file.isFile() || file.name.startsWith("~$") || file.name.startsWith(".")) continue;
      if (/sent/i.test(file.name)) continue;
      found.push({ name: file.name, path: path.join(monthPath, file.name), year: target.year, month: folder.name });
    }
  }
  found.sort((a, b) => a.name.localeCompare(b.name));
  return found;
});

ipcMain.handle("list-packs", async (_event, folder) => {
  const base = assertDeskPath(folder);
  let entries = [];
  try {
    entries = await fs.promises.readdir(base, { withFileTypes: true });
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : "That folder could not be read.");
  }
  return entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith(".") && !entry.name.startsWith("~$"))
    .map((entry) => ({ name: entry.name, path: path.join(base, entry.name) }))
    .sort((a, b) => a.name.localeCompare(b.name, "en-GB"));
});

ipcMain.handle("open-folder", async (_event, folder) => {
  const target = assertDeskPath(folder);
  const error = await shell.openPath(target);
  if (error) throw new Error(error);
});

ipcMain.handle("letters-dir", async (_event, folder) => {
  const base = assertDeskPath(folder);
  const found = [];
  await listDeskFiles(base, found, 20000);
  return found;
});

async function listDeskFiles(folder, out, cap) {
  if (out.length >= cap) return;
  let names = [];
  try {
    names = await fs.promises.readdir(folder, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of names) {
    if (out.length >= cap) return;
    if (entry.name.startsWith("~$") || entry.name.startsWith(".")) continue;
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) {
      await listDeskFiles(full, out, cap);
      continue;
    }
    if (!entry.isFile()) continue;
    out.push({ name: entry.name, path: full });
  }
}

async function writeCommitted(dest, bytes) {
  const tmp = `${dest}.${process.pid}.tmp`;
  const backup = `${dest}.${process.pid}.bak`;
  await fs.promises.writeFile(tmp, bytes);
  try {
    await fs.promises.rename(tmp, dest);
    return;
  } catch (error) {
    if (!error || (error.code !== "EEXIST" && error.code !== "EPERM")) {
      await fs.promises.rm(tmp, { force: true }).catch(() => {});
      throw error;
    }
  }
  await fs.promises.rm(backup, { force: true }).catch(() => {});
  try {
    await fs.promises.rename(dest, backup);
  } catch (error) {
    await fs.promises.rm(tmp, { force: true }).catch(() => {});
    throw error;
  }
  try {
    await fs.promises.rename(tmp, dest);
  } catch (error) {
    await fs.promises.rename(backup, dest).catch(() => {});
    await fs.promises.rm(tmp, { force: true }).catch(() => {});
    throw error;
  }
  await fs.promises.rm(backup, { force: true }).catch(() => {});
}

ipcMain.handle("letters-write", async (_event, payload) => {
  if (!payload || typeof payload !== "object") throw new Error("That list could not be saved.");
  const folder = payload.filePath ? path.dirname(insideRoot(payload.root, payload.filePath)) : path.join(assertDeskPath(payload.root), String(payload.year || ""), String(payload.month || ""));
  if (!payload.filePath) {
    if (!/^(19|20)\d{2}$/.test(String(payload.year || ""))) throw new Error("That year is not usable.");
    if (!/^[A-Za-z]+$/.test(String(payload.month || ""))) throw new Error("That month is not usable.");
  }
  await fs.promises.mkdir(folder, { recursive: true });
  const packed = String(payload.base64 || "");
  if (!packed || packed.length > 20_000_000) throw new Error("That list could not be saved.");
  const bytes = Buffer.from(packed, "base64");
  if (payload.filePath) {
    const dest = insideRoot(payload.root, payload.filePath);
    if (!/\.xlsx$/i.test(dest)) throw new Error("Only a spreadsheet list can be updated. Letters and bills are left as they are.");
    await writeCommitted(dest, bytes);
    return dest;
  }
  const raw = path.basename(String(payload.name || "list.xlsx")).replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_");
  let dest = path.join(folder, raw || "list.xlsx");
  let extra = 2;
  while (fs.existsSync(dest)) {
    const stem = raw.replace(/\.xlsx$/i, "");
    dest = path.join(folder, `${stem} (${extra}).xlsx`);
    extra += 1;
  }
  await writeCommitted(dest, bytes);
  return dest;
});

ipcMain.handle("letters-delete", async (_event, payload) => {
  if (!payload || typeof payload !== "object") throw new Error("That file could not be deleted.");
  const dest = insideRoot(payload.root, payload.filePath);
  const base = path.basename(dest);
  if (!/^Transfers - \d{2}\.\d{2}\.\d{4}\.xlsx$/i.test(base)) throw new Error("Only a saved transfer sheet can be deleted.");
  const stat = await fs.promises.stat(dest);
  if (!stat.isFile()) throw new Error("That is not a file.");
  await fs.promises.unlink(dest);
  return dest;
});

ipcMain.handle("letters-rename", async (_event, payload) => {
  const dest = insideRoot(payload.root, payload.filePath);
  const base = path.basename(dest);
  if (/^sent\b/i.test(base)) return dest;
  let next = path.join(path.dirname(dest), `SENT ${base}`);
  let extra = 2;
  while (fs.existsSync(next)) {
    next = path.join(path.dirname(dest), `SENT (${extra}) ${base}`);
    extra += 1;
  }
  await fs.promises.rename(dest, next);
  return next;
});

ipcMain.handle("pick-file", async () => {
  const parent = BrowserWindow.getFocusedWindow();
  const result = await dialog.showOpenDialog(parent ?? undefined, {
    title: "Select the file",
    properties: ["openFile"],
  });
  if (result.canceled || !result.filePaths[0]) return null;
  return result.filePaths[0];
});

function chimeWav() {
  const sampleRate = 22050;
  const seconds = 0.7;
  const samples = Math.floor(sampleRate * seconds);
  const pcm = Buffer.alloc(samples * 2);
  const notes = [
    { freq: 880, start: 0, dur: 0.18 },
    { freq: 660, start: 0.2, dur: 0.18 },
    { freq: 880, start: 0.4, dur: 0.24 },
  ];
  for (let index = 0; index < samples; index += 1) {
    const time = index / sampleRate;
    let sample = 0;
    for (const note of notes) {
      const local = time - note.start;
      if (local < 0 || local > note.dur) continue;
      const envelope = Math.sin(Math.PI * (local / note.dur));
      sample += Math.sin(2 * Math.PI * note.freq * local) * envelope * 0.5;
    }
    pcm.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(sample * 32767))), index * 2);
  }
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

let chimeFile = "";
ipcMain.handle("play-sound", async (_event, times) => {
  const count = Math.max(1, Math.min(3, Number(times) || 1));
  if (!chimeFile) {
    fs.mkdirSync(LOCAL_DIR, { recursive: true });
    chimeFile = path.join(LOCAL_DIR, "notify.wav");
    fs.writeFileSync(chimeFile, chimeWav());
  }
  const quoted = chimeFile.replace(/'/g, "''");
  spawn(
    "powershell",
    ["-NoProfile", "-WindowStyle", "Hidden", "-Command", `for ($i = 0; $i -lt ${count}; $i++) { (New-Object System.Media.SoundPlayer '${quoted}').PlaySync() }`],
    { windowsHide: true, stdio: "ignore" },
  );
});

ipcMain.handle("focus-window", () => {
  const window = BrowserWindow.getAllWindows()[0];
  if (!window) return;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
  window.flashFrame(true);
});

ipcMain.handle("clear-attention", () => {
  for (const window of BrowserWindow.getAllWindows()) window.flashFrame(false);
});

ipcMain.handle("open-outlook", async (_event, payload) => {
  if (!payload || typeof payload !== "object") throw new Error("That email could not be opened.");
  const to = String(payload.to || "").replace(/[\r\n]/g, "").slice(0, 2000);
  const cc = String(payload.cc || "").replace(/[\r\n]/g, "").slice(0, 2000);
  const subject = String(payload.subject || "").slice(0, 500);
  const body = String(payload.body || "").slice(0, 8000);
  const files = [];
  if (Array.isArray(payload.files)) {
    for (const item of payload.files) {
      if (typeof item === "string" && item.trim() && item.length < 2000) files.push(item.trim());
    }
  }
  if (payload.fileBase64 && payload.fileName) {
    const packed = String(payload.fileBase64);
    if (packed.length > 56_000_000) throw new Error("That file is too large to attach.");
    const raw = path.basename(String(payload.fileName)).replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").trim().slice(0, 180) || "attachment.xlsx";
    const dir = path.join(os.tmpdir(), "truedesk-mail", `${Date.now()}-${Math.random().toString(16).slice(2)}`);
    const dest = path.join(dir, raw);
    await fs.promises.mkdir(dir, { recursive: true });
    await fs.promises.writeFile(dest, Buffer.from(packed, "base64"));
    files.push(dest);
  }
  const staged = [];
  for (const item of files) {
    try {
      const stat = await fs.promises.stat(item);
      if (!stat.isFile()) continue;
      staged.push(await stageMailFile(item));
    } catch {
      /* A path that cannot be copied is not attached. */
    }
  }
  const wanted = (Array.isArray(payload.files) && payload.files.some((item) => typeof item === "string" && item.trim())) || Boolean(payload.fileBase64);
  if (wanted && !staged.length) throw new Error("The document could not be attached.");
  await outlookMessage({ to, cc, subject, body, files: staged });
});

function sweepOldMailFiles() {
  const cutoff = Date.now() - 2 * 24 * 60 * 60 * 1000;
  for (const dir of [os.tmpdir(), path.join(os.tmpdir(), "truedesk-mail")]) {
    let names = [];
    try {
      names = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of names) {
      if (!name.startsWith("td-") && !name.startsWith("true-desk-mail-") && dir.endsWith("truedesk-mail") === false) continue;
      if (dir.endsWith("truedesk-mail") === false && !name.startsWith("td-") && !name.startsWith("true-desk-mail-")) continue;
      const full = path.join(dir, name);
      try {
        const stat = fs.statSync(full);
        if (stat.mtimeMs >= cutoff) continue;
        fs.rmSync(full, { recursive: true, force: true });
      } catch {
        /* A file still in use can stay. */
      }
    }
  }
}

function stageMailFile(source) {
  const dir = path.join(os.tmpdir(), "truedesk-mail", `${Date.now()}-${Math.random().toString(16).slice(2)}`);
  fs.mkdirSync(dir, { recursive: true });
  const base = path.basename(source).replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").trim().slice(0, 180) || "attachment";
  const dest = path.join(dir, base);
  fs.copyFileSync(source, dest);
  return dest;
}

function systemTool(name) {
  const root = process.env.SystemRoot || "C:\\Windows";
  const native = path.join(root, "Sysnative", name);
  if (fs.existsSync(native)) return native;
  return path.join(root, "System32", name);
}

let outlookExeCache = "";

function findOutlookExe() {
  if (outlookExeCache) return Promise.resolve(outlookExeCache);
  const program = process.env.ProgramFiles || "C:\\Program Files";
  const program86 = process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
  const candidates = [
    path.join(program, "Microsoft Office", "root", "Office16", "OUTLOOK.EXE"),
    path.join(program86, "Microsoft Office", "root", "Office16", "OUTLOOK.EXE"),
    path.join(program, "Microsoft Office", "Office16", "OUTLOOK.EXE"),
    path.join(program86, "Microsoft Office", "Office16", "OUTLOOK.EXE"),
    path.join(program, "Microsoft Office", "root", "Office15", "OUTLOOK.EXE"),
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        outlookExeCache = candidate;
        return Promise.resolve(candidate);
      }
    } catch {
      /* The next location is tried. */
    }
  }
  const script = [
    "$keys = @(",
    "  'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\OUTLOOK.EXE',",
    "  'HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\OUTLOOK.EXE'",
    ")",
    "foreach ($key in $keys) {",
    "  try {",
    "    $found = (Get-ItemProperty -LiteralPath $key -ErrorAction Stop).'(default)'",
    "    if ($found -and (Test-Path -LiteralPath $found)) { Write-Output $found; exit 0 }",
    "  } catch {}",
    "}",
    "exit 1",
  ].join("\r\n");
  return new Promise((resolve) => {
    const child = spawn(path.join(path.dirname(systemTool("cscript.exe")), "WindowsPowerShell", "v1.0", "powershell.exe"), ["-NoProfile", "-NonInteractive", "-Command", script], { windowsHide: true });
    let out = "";
    child.stdout?.on("data", (chunk) => {
      out += String(chunk);
    });
    child.on("error", () => resolve(""));
    child.on("exit", (code) => {
      const found = out.trim().split(/\r?\n/).filter(Boolean).pop() || "";
      if (code === 0 && found) outlookExeCache = found;
      resolve(code === 0 ? found : "");
    });
  });
}

function xmlEscape(value) {
  return String(value).replace(/&/g, "&").replace(/</g, "<").replace(/>/g, ">");
}

function mailProblem(text) {
  const line = String(text || "").trim().split(/\r?\n/).filter(Boolean).pop() || "";
  if (/missing document|could not be attached/i.test(line)) return "The document could not be attached.";
  if (/not installed/i.test(line)) return "Outlook is not installed.";
  return "";
}

function outlookMessage({ to, cc, subject, body, files }) {
  sweepOldMailFiles();
  return openWithOutlookScript({ to, cc, subject, body, files }).catch(async (error) => {
    const problem = mailProblem(error instanceof Error ? error.message : "");
    if (problem) throw new Error(problem);
    const opened = await openWithOutlookFile({ to, cc, subject, body, files });
    if (!opened) throw new Error("Outlook could not be opened.");
  });
}

function openWithOutlookScript({ to, cc, subject, body, files }) {
  const id = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const jobPath = path.join(os.tmpdir(), `true-desk-mail-${id}.xml`);
  const scriptPath = path.join(os.tmpdir(), `true-desk-mail-${id}.vbs`);
  const xml = [
    '<?xml version="1.0" encoding="utf-8"?>',
    "<mail>",
    `<to>${xmlEscape(to)}</to>`,
    `<cc>${xmlEscape(cc)}</cc>`,
    `<subject>${xmlEscape(subject)}</subject>`,
    `<body>${xmlEscape(body)}</body>`,
    ...files.map((file) => `<file>${xmlEscape(file)}</file>`),
    "</mail>",
  ].join("");
  const script = [
    "Option Explicit",
    "Dim doc, outlook, mail, files, i, filePath, shown, added, wanted, exe, shell, errText",
    "If WScript.Arguments.Count < 1 Then",
    "  WScript.Echo \"The email could not be read.\"",
    "  WScript.Quit 1",
    "End If",
    "On Error Resume Next",
    "Set doc = CreateObject(\"MSXML2.DOMDocument.6.0\")",
    "If Err.Number <> 0 Or doc Is Nothing Then",
    "  Err.Clear",
    "  Set doc = CreateObject(\"MSXML2.DOMDocument\")",
    "End If",
    "On Error GoTo 0",
    "If doc Is Nothing Then",
    "  WScript.Echo \"The email could not be read.\"",
    "  WScript.Quit 1",
    "End If",
    "doc.async = False",
    "doc.setProperty \"ProhibitDTD\", True",
    "If Not doc.load(WScript.Arguments(0)) Then",
    "  WScript.Echo \"The email could not be read.\"",
    "  WScript.Quit 1",
    "End If",
    "Function NodeText(tag)",
    "  Dim nodes",
    "  Set nodes = doc.getElementsByTagName(tag)",
    "  If nodes.length = 0 Then",
    "    NodeText = \"\"",
    "  Else",
    "    NodeText = nodes.item(0).text",
    "  End If",
    "End Function",
    "Function OutlookExe()",
    "  Dim keys, k, found",
    "  OutlookExe = \"\"",
    "  Set shell = CreateObject(\"WScript.Shell\")",
    "  keys = Array(\"HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\OUTLOOK.EXE\\\", \"HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\OUTLOOK.EXE\\\")",
    "  For Each k In keys",
    "    On Error Resume Next",
    "    found = shell.RegRead(k)",
    "    On Error GoTo 0",
    "    If Len(found) > 0 Then",
    "      OutlookExe = found",
    "      Exit Function",
    "    End If",
    "  Next",
    "End Function",
    "On Error Resume Next",
    "Set outlook = CreateObject(\"Outlook.Application\")",
    "If Err.Number <> 0 Or outlook Is Nothing Then",
    "  Err.Clear",
    "  exe = OutlookExe()",
    "  If Len(exe) = 0 Then",
    "    WScript.Echo \"Outlook is not installed.\"",
    "    WScript.Quit 1",
    "  End If",
    "  Set shell = CreateObject(\"WScript.Shell\")",
    "  shell.Run \"\"\"\" & exe & \"\"\"\", 1, False",
    "  WScript.Sleep 2500",
    "  Set outlook = CreateObject(\"Outlook.Application\")",
    "End If",
    "If Err.Number <> 0 Or outlook Is Nothing Then",
    "  errText = Err.Description",
    "  If Len(errText) = 0 Then errText = \"Outlook could not be opened.\"",
    "  WScript.Echo errText",
    "  WScript.Quit 1",
    "End If",
    "Err.Clear",
    "Set mail = outlook.CreateItem(0)",
    "If Err.Number <> 0 Then",
    "  errText = Err.Description",
    "  If Len(errText) = 0 Then errText = \"Outlook could not be opened.\"",
    "  WScript.Echo errText",
    "  WScript.Quit 1",
    "End If",
    "On Error GoTo 0",
    "mail.To = NodeText(\"to\")",
    "If Len(NodeText(\"cc\")) > 0 Then mail.CC = NodeText(\"cc\")",
    "mail.Subject = NodeText(\"subject\")",
    "mail.Body = NodeText(\"body\")",
    "Set files = doc.getElementsByTagName(\"file\")",
    "wanted = 0",
    "added = 0",
    "For i = 0 To files.length - 1",
    "  filePath = Trim(files.item(i).text)",
    "  If Len(filePath) > 0 Then",
    "    wanted = wanted + 1",
    "    If Not CreateObject(\"Scripting.FileSystemObject\").FileExists(filePath) Then",
    "      WScript.Echo \"Missing document: \" & filePath",
    "      WScript.Quit 1",
    "    End If",
    "    On Error Resume Next",
    "    shown = CreateObject(\"Scripting.FileSystemObject\").GetFileName(filePath)",
    "    mail.Attachments.Add filePath, 1, 1, shown",
    "    If Err.Number <> 0 Then",
    "      WScript.Echo \"The document could not be attached.\"",
    "      WScript.Quit 1",
    "    End If",
    "    On Error GoTo 0",
    "    added = added + 1",
    "  End If",
    "Next",
    "If wanted > 0 And added <> wanted Then",
    "  WScript.Echo \"The document could not be attached.\"",
    "  WScript.Quit 1",
    "End If",
    "mail.Subject = NodeText(\"subject\")",
    "mail.Body = NodeText(\"body\")",
    "On Error Resume Next",
    "If added > 0 Then mail.Save",
    "Err.Clear",
    "mail.Display",
    "If Err.Number <> 0 Then",
    "  errText = Err.Description",
    "  If Len(errText) = 0 Then errText = \"Outlook could not be opened.\"",
    "  WScript.Echo errText",
    "  WScript.Quit 1",
    "End If",
    "WScript.Quit 0",
  ].join("\r\n");
  fs.writeFileSync(jobPath, xml, "utf8");
  fs.writeFileSync(scriptPath, script, "ascii");
  return new Promise((resolve, reject) => {
    let errorText = "";
    const child = spawn(systemTool("cscript.exe"), ["//Nologo", scriptPath, jobPath], { windowsHide: true });
    child.stdout?.on("data", (chunk) => {
      errorText += String(chunk);
    });
    child.stderr?.on("data", (chunk) => {
      errorText += String(chunk);
    });
    const finish = () => {
      fs.promises.unlink(jobPath).catch(() => {});
      fs.promises.unlink(scriptPath).catch(() => {});
    };
    child.on("error", (error) => {
      finish();
      reject(error);
    });
    child.on("exit", (code) => {
      finish();
      if (code === 0) resolve();
      else reject(new Error((errorText.trim() || "Outlook could not be opened.").slice(0, 500)));
    });
  });
}

function wrap64(bytes) {
  return Buffer.from(bytes).toString("base64").replace(/(.{76})/g, "$1\r\n");
}

function openWithOutlookFile({ to, cc, subject, body, files }) {
  return findOutlookExe().then((exe) => {
    if (!exe) return false;
    return spawnOutlook(exe, ["/eml", writeMailFile({ to, cc, subject, body, files })]);
  });
}

function writeMailFile({ to, cc, subject, body, files }) {
  const boundary = `truedesk${Date.now()}`;
  const parts = [
    `To: ${to}`,
    ...(cc ? [`Cc: ${cc}`] : []),
    `Subject: ${subject.replace(/[\r\n]+/g, " ")}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    "X-Unsent: 1",
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=\"utf-8\"",
    "Content-Transfer-Encoding: base64",
    "",
    wrap64(Buffer.from(body || "", "utf8")),
    "",
  ];
  for (const file of files) {
    const name = path.basename(file).replace(/[\r\n"]/g, "");
    parts.push(
      `--${boundary}`,
      "Content-Type: application/octet-stream",
      "Content-Transfer-Encoding: base64",
      `Content-Disposition: attachment; filename="${name}"`,
      "",
      wrap64(fs.readFileSync(file)),
      "",
    );
  }
  parts.push(`--${boundary}--`, "");
  const dest = path.join(os.tmpdir(), `true-desk-mail-${Date.now()}.eml`);
  fs.writeFileSync(dest, parts.join("\r\n"));
  return dest;
}

function spawnOutlook(exe, args) {
  return new Promise((resolve) => {
    const child = spawn(exe, args, { detached: true, stdio: "ignore" });
    child.on("error", () => resolve(false));
    child.unref();
    resolve(true);
  });
}

function openMailto(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return;
  }
  return outlookMessage({
    to: decodeURIComponent(parsed.pathname || ""),
    cc: parsed.searchParams.get("cc") || "",
    subject: parsed.searchParams.get("subject") || "",
    body: parsed.searchParams.get("body") || "",
    files: [],
  }).catch(() => {});
}

ipcMain.handle("open-file", async (_event, username, name, base64) => {
  const dest = await writeOpened(username, name, base64);
  const error = await shell.openPath(dest);
  if (error) throw new Error(error);
});

ipcMain.handle("open-mail", async (_event, username, name, base64) => {
  const dest = await writeOpened(username, name, base64);
  const opened = await outlookOpenItem(dest);
  if (opened) return;
  const error = await shell.openPath(dest);
  if (error) throw new Error(error);
});

async function writeOpened(username, name, base64) {
  if (typeof name !== "string" || typeof base64 !== "string" || !base64) throw new Error("That file could not be opened.");
  const folder = path.join(userFolder(APPLICATION, assertUsername(username)), "opened");
  await fs.promises.mkdir(folder, { recursive: true });
  const raw = path.basename(name).replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").trim().slice(0, 180);
  const dest = path.join(folder, raw || "attachment");
  await fs.promises.writeFile(dest, Buffer.from(base64, "base64"));
  return dest;
}

function outlookOpenItem(filePath) {
  return findOutlookExe().then((exe) => (exe ? spawnOutlook(exe, ["/f", filePath]) : false));
}

ipcMain.handle("read-spreadsheets", async (_event, target) => {
  if (typeof target !== "string" || !target.trim() || target.length > 400) throw new Error("That path is not usable.");
  const resolved = path.resolve(target.trim());
  const stat = await fs.promises.stat(resolved);
  const files = [];
  if (stat.isFile()) {
    if (!SHEET.test(resolved)) throw new Error("That file is not a spreadsheet.");
    files.push(resolved);
  } else {
    const names = await fs.promises.readdir(resolved);
    for (const name of names) {
      if (SHEET.test(name)) files.push(path.join(resolved, name));
    }
  }
  const out = [];
  for (const file of files) {
    const buf = await fs.promises.readFile(file);
    if (buf.length > 40 * 1024 * 1024) continue;
    out.push({ name: path.basename(file), base64: buf.toString("base64") });
  }
  return out;
});

const ROOTS = {
  application: APPLICATION,
  backup: "Y:\\accounts\\Task app backup",
};
const USERNAME = /^[a-z0-9.]{3,24}$/;
const RESERVED = new Set(["update", "attachments", "tools", "_runtime"]);
const FILE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertUsername(username) {
  if (typeof username !== "string" || !USERNAME.test(username) || RESERVED.has(username)) {
    throw new Error("That username cannot be used as a folder.");
  }
  return username;
}

function assertFileId(id) {
  if (typeof id !== "string" || !FILE_ID.test(id)) throw new Error("That file is not allowed.");
  return id;
}

function userFolder(root, username) {
  const dir = path.resolve(root, username);
  const rel = path.relative(path.resolve(root), dir);
  if (rel !== username || rel.includes("..") || path.isAbsolute(rel)) throw new Error("That folder is not allowed.");
  return dir;
}

async function ensureRoot(slot) {
  try {
    await fs.promises.mkdir(ROOTS[slot], { recursive: true });
    return true;
  } catch {
    return false;
  }
}

async function readOptional(file) {
  try {
    return await fs.promises.readFile(file);
  } catch (error) {
    if (error && error.code === "ENOENT") return null;
    throw error;
  }
}

function newerText(texts) {
  let best = null;
  let bestAt = "";
  for (const text of texts) {
    if (!text) continue;
    let savedAt = "";
    try {
      savedAt = JSON.parse(text).savedAt || "";
    } catch {
      savedAt = "";
    }
    if (!best || savedAt >= bestAt) {
      best = text;
      bestAt = savedAt;
    }
  }
  return best;
}

async function writeBoth(parts, contents) {
  const status = { application: false, backup: false };
  for (const slot of ["application", "backup"]) {
    try {
      const dir = path.join(ROOTS[slot], ...parts.slice(0, -1));
      await fs.promises.mkdir(dir, { recursive: true });
      const file = path.join(ROOTS[slot], ...parts);
      const tmp = `${file}.tmp`;
      await fs.promises.writeFile(tmp, contents);
      await fs.promises.rename(tmp, file);
      status[slot] = true;
    } catch {
      status[slot] = false;
    }
  }
  if (!status.application && !status.backup) throw new Error("Could not save to the shared drive.");
  return status;
}

ipcMain.handle("read-vault", async () => {
  const application = await ensureRoot("application");
  const backup = await ensureRoot("backup");
  const texts = [];
  if (application) {
    const buf = await readOptional(path.join(ROOTS.application, "TrueDesk.vault.json"));
    if (buf) texts.push(buf.toString("utf8"));
  }
  if (backup) {
    const buf = await readOptional(path.join(ROOTS.backup, "TrueDesk.vault.json"));
    if (buf) texts.push(buf.toString("utf8"));
  }
  return { json: newerText(texts), application, backup };
});

ipcMain.handle("write-vault", async (_event, json) => {
  if (typeof json !== "string" || !json || json.length > 32_000_000) throw new Error("The desk could not be saved.");
  return writeBoth(["TrueDesk.vault.json"], json);
});

ipcMain.handle("read-profile", async (_event, username) => {
  const name = assertUsername(username);
  for (const slot of ["application", "backup"]) {
    const buf = await readOptional(path.join(userFolder(ROOTS[slot], name), "profile.json"));
    if (buf) return buf.toString("utf8");
  }
  return null;
});

ipcMain.handle("write-profile", async (_event, username, json) => {
  const name = assertUsername(username);
  if (typeof json !== "string" || !json || json.length > 200_000) throw new Error("That profile could not be saved.");
  return writeBoth([name, "profile.json"], json);
});

ipcMain.handle("delete-profile", async (_event, username) => {
  const name = assertUsername(username);
  for (const slot of ["application", "backup"]) {
    await fs.promises.rm(userFolder(ROOTS[slot], name), { recursive: true, force: true });
  }
});

ipcMain.handle("list-profiles", async () => {
  const found = new Map();
  for (const slot of ["application", "backup"]) {
    let entries = [];
    try {
      entries = await fs.promises.readdir(ROOTS[slot], { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const name = entry.name.toLowerCase();
      if (!USERNAME.test(name) || RESERVED.has(name)) continue;
      const buf = await readOptional(path.join(ROOTS[slot], entry.name, "profile.json"));
      if (!buf) continue;
      const text = buf.toString("utf8");
      const prev = found.get(name);
      found.set(name, prev ? newerText([prev, text]) || text : text);
    }
  }
  return [...found.values()];
});

async function attachmentHits(fileId) {
  const hits = [];
  for (const slot of ["application", "backup"]) {
    let names = [];
    try {
      names = await fs.promises.readdir(ROOTS[slot]);
    } catch {
      names = [];
    }
    for (const name of names) {
      if (!USERNAME.test(name) || RESERVED.has(name)) continue;
      const file = path.join(ROOTS[slot], name, "files", `${fileId}.bin`);
      try {
        await fs.promises.access(file);
        hits.push({ legacy: false, file });
      } catch {
        /* Not in this profile. */
      }
    }
    const legacy = path.join(ROOTS[slot], "attachments", `${fileId}.bin`);
    try {
      await fs.promises.access(legacy);
      hits.push({ legacy: true, file: legacy });
    } catch {
      /* No old shared copy. */
    }
  }
  return hits;
}

ipcMain.handle("read-attachment", async (_event, id) => {
  const fileId = assertFileId(id);
  const hits = await attachmentHits(fileId);
  for (const hit of hits) {
    const buf = await readOptional(hit.file);
    if (buf) return buf.toString("base64");
  }
  return null;
});

ipcMain.handle("write-attachment", async (_event, username, id, base64) => {
  const name = assertUsername(username);
  const fileId = assertFileId(id);
  if (typeof base64 !== "string" || !base64 || base64.length > 56_000_000) throw new Error("That file could not be saved.");
  return writeBoth([name, "files", `${fileId}.bin`], Buffer.from(base64, "base64"));
});

ipcMain.handle("claim-attachment", async (_event, username, id) => {
  const name = assertUsername(username);
  const fileId = assertFileId(id);
  const hits = await attachmentHits(fileId);
  const legacy = hits.find((hit) => hit.legacy);
  if (!legacy) return;
  const buf = await readOptional(legacy.file);
  if (!buf) return;
  await writeBoth([name, "files", `${fileId}.bin`], buf);
  for (const slot of ["application", "backup"]) {
    await fs.promises.rm(path.join(ROOTS[slot], "attachments", `${fileId}.bin`), { force: true });
  }
});

ipcMain.handle("delete-attachment", async (_event, id) => {
  const fileId = assertFileId(id);
  const hits = await attachmentHits(fileId);
  await Promise.all(hits.map((hit) => fs.promises.rm(hit.file, { force: true })));
});

ipcMain.handle("read-tools", async () => {
  const texts = [];
  for (const slot of ["application", "backup"]) {
    const buf = await readOptional(path.join(ROOTS[slot], "tools", "tools.json"));
    if (buf) texts.push(buf.toString("utf8"));
  }
  return newerText(texts);
});

ipcMain.handle("write-tools", async (_event, json) => {
  if (typeof json !== "string" || !json || json.length > 8_000_000) throw new Error("The tools could not be saved.");
  return writeBoth(["tools", "tools.json"], json);
});

ipcMain.handle("write-user-tasks", async (_event, username, json) => {
  const name = assertUsername(username);
  if (typeof json !== "string" || !json || json.length > 8_000_000) throw new Error("Those tasks could not be saved.");
  return writeBoth([name, "tasks.json"], json);
});

async function readJsonDir(dir) {
  let names = [];
  try {
    names = await fs.promises.readdir(dir);
  } catch {
    return [];
  }
  const out = [];
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    const buf = await readOptional(path.join(dir, name));
    if (buf) out.push(buf.toString("utf8"));
  }
  return out;
}

ipcMain.handle("write-inbox", async (_event, username, taskId, json) => {
  const name = assertUsername(username);
  const id = assertFileId(taskId);
  if (typeof json !== "string" || !json || json.length > 2_000_000) throw new Error("That task could not be sent.");
  return writeBoth([name, "inbox", `${id}.json`], json);
});

ipcMain.handle("read-inbox", async (_event, username) => {
  const name = assertUsername(username);
  const application = await readJsonDir(path.join(ROOTS.application, name, "inbox"));
  const backup = await readJsonDir(path.join(ROOTS.backup, name, "inbox"));
  return [...application, ...backup];
});

ipcMain.handle("write-team-task", async (_event, taskId, json) => {
  const id = assertFileId(taskId);
  if (typeof json !== "string" || !json || json.length > 2_000_000) throw new Error("That team task could not be sent.");
  return writeBoth(["team-inbox", `${id}.json`], json);
});

ipcMain.handle("read-team-tasks", async () => {
  const application = await readJsonDir(path.join(ROOTS.application, "team-inbox"));
  const backup = await readJsonDir(path.join(ROOTS.backup, "team-inbox"));
  return [...application, ...backup];
});

ipcMain.handle("delete-task-copy", async (_event, taskId) => {
  const id = assertFileId(taskId);
  await Promise.all(["application", "backup"].map(async (slot) => {
    let names = [];
    try {
      names = await fs.promises.readdir(ROOTS[slot]);
    } catch {
      return;
    }
    await Promise.all(names.map((name) => fs.promises.rm(path.join(ROOTS[slot], name, "inbox", `${id}.json`), { force: true })));
  }));
});

ipcMain.handle("sage-read", async () => sage.publicConfig());
ipcMain.handle("sage-save", async (_event, input) => sage.saveSettings(input || {}));
ipcMain.handle("sage-test", async (_event, input) => sage.testConnection(input || {}));
ipcMain.handle("sage-sync", async (_event, input) => sage.manualSync(input || {}));
ipcMain.handle("sage-map", async (_event, input) => sage.saveMappings(input || {}));
ipcMain.handle("sage-status", async (_event, input) => sage.saveStatusDays(input || {}));
ipcMain.handle("sage-sample", async (_event, input) => sage.loadSample(input || {}));

ipcMain.handle("read-release", async () => {
  const buf = await readOptional(path.join(ROOTS.application, "update", "release.json"));
  return buf ? buf.toString("utf8") : null;
});

ipcMain.handle("read-transfers", async () => {
  const application = await readOptional(path.join(ROOTS.application, "transfers", "comments.json"));
  const backup = await readOptional(path.join(ROOTS.backup, "transfers", "comments.json"));
  return newerText([application && application.toString("utf8"), backup && backup.toString("utf8")]);
});

ipcMain.handle("write-transfers", async (_event, json) => {
  if (typeof json !== "string" || !json || json.length > 8_000_000) throw new Error("The transfer comments could not be saved.");
  return writeBoth(["transfers", "comments.json"], json);
});

const LOCAL_EXE = path.join(LOCAL_DIR, "TrueDesk.exe");
const SHARED_EXE = path.join(APPLICATION, "TrueDesk.exe");
const INSTALLED_STAMP = path.join(LOCAL_DIR, "installed.json");

function iconFile() {
  const candidates = [path.join(process.resourcesPath || "", "icon.ico"), path.join(__dirname, "icon.ico"), path.join(LOCAL_DIR, "TrueDesk.ico")];
  return candidates.find((file) => file && fs.existsSync(file)) || "";
}

function versionParts(value) {
  return String(value || "").trim().replace(/^v/i, "").split(".").map((part) => Number.parseInt(part, 10) || 0);
}

function versionIsNewer(next, current) {
  const left = versionParts(next);
  const right = versionParts(current);
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const gap = (left[index] || 0) - (right[index] || 0);
    if (gap > 0) return true;
    if (gap < 0) return false;
  }
  return false;
}

function sameFile(left, right) {
  if (!left || !right) return false;
  return path.resolve(left).toLowerCase() === path.resolve(right).toLowerCase();
}

function runningExe() {
  return process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
}

function packagedApp() {
  return Boolean(process.env.PORTABLE_EXECUTABLE_FILE) || path.basename(process.execPath).toLowerCase() === "truedesk.exe";
}

function readStamp() {
  try {
    return JSON.parse(fs.readFileSync(INSTALLED_STAMP, "utf8"));
  } catch {
    return null;
  }
}

function writeStamp(stat, version) {
  fs.mkdirSync(LOCAL_DIR, { recursive: true });
  fs.writeFileSync(INSTALLED_STAMP, JSON.stringify({ size: stat.size, mtimeMs: stat.mtimeMs, version: version || app.getVersion() }));
}

function exeVersion(file) {
  return new Promise((resolve) => {
    let settled = false;
    let timer = null;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(value);
    };
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", "(Get-Item -LiteralPath $env:TD_EXE).VersionInfo.ProductVersion"],
      { env: { ...process.env, TD_EXE: file }, windowsHide: true },
    );
    timer = setTimeout(() => {
      child.kill();
      finish("");
    }, 20000);
    let out = "";
    child.stdout.on("data", (chunk) => {
      out += chunk;
    });
    child.on("error", () => finish(""));
    child.on("exit", () => finish(String(out).trim().split(/\s+/)[0] || ""));
  });
}

async function sharedPackage() {
  let stat = null;
  try {
    stat = await Promise.race([
      fs.promises.stat(SHARED_EXE),
      new Promise((resolve) => setTimeout(() => resolve(null), 20000)),
    ]);
  } catch {
    stat = null;
  }
  if (!stat || !stat.isFile() || stat.size < 1_000_000) return null;
  return { stat };
}

function launchExe(exe) {
  spawn(exe, [], { detached: true, stdio: "ignore", cwd: path.dirname(exe), windowsHide: true }).unref();
}

function swapAndLaunch(nextExe, targetExe) {
  const bat = path.join(os.tmpdir(), `truedesk-update-${process.pid}.cmd`);
  const lines = [
    "@echo off",
    "ping -n 3 127.0.0.1 >nul",
    `copy /Y "${nextExe}" "${targetExe}"`,
    `start "" "${targetExe}"`,
    `del /F /Q "${nextExe}"`,
    `del /F /Q "%~f0"`,
  ];
  fs.writeFileSync(bat, lines.join("\r\n"));
  spawn("cmd.exe", ["/c", bat], { detached: true, stdio: "ignore", windowsHide: true }).unref();
}

function desktopFolder() {
  const home = process.env.USERPROFILE || os.homedir();
  const candidates = [
    process.env.OneDrive ? path.join(process.env.OneDrive, "Desktop") : "",
    path.join(home, "OneDrive", "Desktop"),
    path.join(home, "Desktop"),
  ].filter(Boolean);
  return candidates.find((dir) => fs.existsSync(dir)) || path.join(home, "Desktop");
}

function pinShortcut(target) {
  if (process.platform !== "win32" || !target || !fs.existsSync(target)) return Promise.resolve();
  const icon = iconFile() || target;
  const child = spawn(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "$desktop = [Environment]::GetFolderPath('Desktop'); if (-not $desktop) { return }; $shell = New-Object -ComObject WScript.Shell; $link = $shell.CreateShortcut((Join-Path $desktop 'True Desk.lnk')); $link.TargetPath = $env:TD_TARGET; $link.WorkingDirectory = Split-Path $env:TD_TARGET; $link.IconLocation = \"$env:TD_ICON,0\"; $link.Description = 'True Desk'; $link.Save()",
    ],
    { env: { ...process.env, TD_TARGET: target, TD_ICON: icon }, windowsHide: true },
  );
  return new Promise((resolve) => {
    child.on("exit", () => resolve());
    child.on("error", () => resolve());
  });
}

async function sharedVersion(stat, stamp) {
  const unchanged = Boolean(stamp && stamp.size === stat.size && Math.abs((stamp.mtimeMs || 0) - stat.mtimeMs) <= 1);
  if (unchanged && stamp.version) return stamp.version;
  const sidecar = path.join(APPLICATION, "version.txt");
  try {
    const text = await Promise.race([
      fs.promises.readFile(sidecar, "utf8"),
      new Promise((resolve) => setTimeout(() => resolve(""), 3000)),
    ]);
    const version = String(text || "").trim().split(/\s+/)[0] || "";
    if (version) return version;
  } catch {
    // The exe's own version is the fallback.
  }
  return exeVersion(SHARED_EXE);
}

async function refreshDesktopCopy(source) {
  const desktopExe = path.join(desktopFolder(), "TrueDesk.exe");
  if (!fs.existsSync(desktopExe) || sameFile(desktopExe, source) || sameFile(desktopExe, runningExe())) return;
  await fs.promises.copyFile(source, desktopExe).catch(() => {});
}

async function clearOldScreen(window) {
  try {
    const session = window.webContents.session;
    await session.clearCache();
    await session.clearStorageData({ storages: ["serviceworkers", "cachestorage"] });
  } catch {
    // An old saved screen is inconvenient, not fatal.
  }
}

async function installLocalCopy(source, stat, version) {
  fs.mkdirSync(LOCAL_DIR, { recursive: true });
  const icon = iconFile();
  if (icon && !sameFile(icon, path.join(LOCAL_DIR, "TrueDesk.ico"))) {
    await fs.promises.copyFile(icon, path.join(LOCAL_DIR, "TrueDesk.ico")).catch(() => {});
  }
  if (sameFile(source, LOCAL_EXE)) return;
  await fs.promises.copyFile(source, LOCAL_EXE);
  writeStamp(stat, version);
}

async function readSidecarVersion() {
  const sidecar = path.join(APPLICATION, "version.txt");
  try {
    const text = await Promise.race([
      fs.promises.readFile(sidecar, "utf8"),
      new Promise((resolve) => setTimeout(() => resolve(""), 3000)),
    ]);
    return String(text || "").trim().split(/\s+/)[0] || "";
  } catch {
    return "";
  }
}

async function statQuick(file, ms) {
  try {
    const stat = await Promise.race([
      fs.promises.stat(file),
      new Promise((resolve) => setTimeout(() => resolve(null), ms)),
    ]);
    if (!stat || !stat.isFile() || stat.size < 1_000_000) return null;
    return stat;
  } catch {
    return null;
  }
}

async function showStatus(window, title, message) {
  if (!window || window.isDestroyed()) return;
  window.setTitle(title);
  await window.loadFile(openingFile(title, message)).catch(() => {});
}

async function takeShared(window, stat, version) {
  await showStatus(window, `Updating True Desk to ${version}`, `Updating True Desk to ${version}. Copying it now. This can take a minute.`);
  fs.mkdirSync(LOCAL_DIR, { recursive: true });
  const running = runningExe();
  if (sameFile(running, LOCAL_EXE)) {
    const next = path.join(LOCAL_DIR, "TrueDesk.next.exe");
    await fs.promises.copyFile(SHARED_EXE, next);
    writeStamp(stat, version);
    void pinShortcut(LOCAL_EXE);
    swapAndLaunch(next, LOCAL_EXE);
    app.exit(0);
    return true;
  }
  await fs.promises.copyFile(SHARED_EXE, LOCAL_EXE);
  writeStamp(stat, version);
  void pinShortcut(LOCAL_EXE);
  launchExe(LOCAL_EXE);
  app.exit(0);
  return true;
}

async function syncSharedApp(window) {
  if (process.platform !== "win32" || !packagedApp()) return false;
  const running = runningExe();
  const mine = app.getVersion();
  try {
    if (sameFile(running, SHARED_EXE)) {
      void pinShortcut(running);
      return false;
    }
    const sidecar = await readSidecarVersion();
    const listedNewer = Boolean(sidecar && versionIsNewer(sidecar, mine));
    const shared = await statQuick(SHARED_EXE, listedNewer ? 8000 : 4000);
    if (!shared) {
      void pinShortcut(running);
      return false;
    }
    if (listedNewer) return await takeShared(window, shared, sidecar);
    const stamp = readStamp();
    const sameAsLast = Boolean(stamp && stamp.size === shared.size && Math.abs((stamp.mtimeMs || 0) - shared.mtimeMs) <= 1500);
    if (sameAsLast) {
      void pinShortcut(running);
      return false;
    }
    let runningStat = null;
    try {
      runningStat = fs.statSync(running);
    } catch {
      runningStat = null;
    }
    const fileIsNewer = Boolean(runningStat && shared.mtimeMs > runningStat.mtimeMs + 2000);
    if (!fileIsNewer) {
      void pinShortcut(running);
      return false;
    }
    return await takeShared(window, shared, "the new copy");
  } catch {
    return false;
  }
}

function forgetSavedScreen() {
  const roaming = process.env.APPDATA || "";
  const dirs = [
    path.join(LOCAL_DIR, "runtime", "Service Worker"),
    path.join(LOCAL_DIR, "runtime", "Cache"),
    path.join(LOCAL_DIR, "runtime", "Code Cache"),
    path.join(LOCAL_DIR, "runtime", "GPUCache"),
    roaming && path.join(roaming, "True Desk"),
    roaming && path.join(roaming, "TrueDesk"),
    roaming && path.join(roaming, "true-desk"),
  ].filter(Boolean);
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
}

function adoptRunning(running, mine, localVersion) {
  const localExists = fs.existsSync(LOCAL_EXE);
  const localOlder = localExists && localVersion && versionIsNewer(mine, localVersion);
  const localNewer = localExists && localVersion && versionIsNewer(localVersion, mine);
  if (!localExists || localOlder) {
    if (fs.existsSync(running) && !sameFile(running, LOCAL_EXE)) {
      const stat = fs.statSync(running);
      fs.mkdirSync(LOCAL_DIR, { recursive: true });
      fs.copyFileSync(running, LOCAL_EXE);
      writeStamp(stat, mine);
      void pinShortcut(LOCAL_EXE);
      launchExe(LOCAL_EXE);
      app.exit(0);
      return true;
    }
  }
  if (localNewer && localExists && !sameFile(running, LOCAL_EXE)) {
    void pinShortcut(LOCAL_EXE);
    launchExe(LOCAL_EXE);
    app.exit(0);
    return true;
  }
  void pinShortcut(localExists ? LOCAL_EXE : running);
  return false;
}

function loadFailed(error) {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes("(-3)") || message.includes("ERR_ABORTED");
}

async function showDesk(window) {
  const url = `http://127.0.0.1:${PORT}/`;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await window.loadURL(url);
      return;
    } catch (error) {
      if (!loadFailed(error) || attempt === 2) throw error;
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  }
}

app.whenReady().then(async () => {
  forgetSavedScreen();
  try {
    sage.startSchedule();
  } catch {
    // A Sage HR check must not stop the desk opening.
  }
  const { window, splash } = createWindow();
  try {
    const updating = await syncSharedApp(window);
    if (updating) return;
    PORT = await claimDeskPort();
  } catch (error) {
    dialog.showErrorBox("True Desk could not start", error instanceof Error ? error.message : String(error));
    app.quit();
    return;
  }
  const ready = (async () => {
    await startServer();
    await waitForDesk();
  })();
  try {
    await splash;
    await ready;
    await clearOldScreen(window);
    await showDesk(window);
  } catch (error) {
    const current = window.webContents.getURL();
    if (current.startsWith(`http://127.0.0.1:${PORT}/`) && loadFailed(error)) return;
    dialog.showErrorBox("True Desk could not start", error instanceof Error ? error.message : String(error));
    app.quit();
  }
});

app.on("window-all-closed", () => {
  app.quit();
});

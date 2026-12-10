export type DesktopFile = { name: string; base64: string };

type DesktopApi = {
  readSpreadsheets: (target: string) => Promise<DesktopFile[]>;
  pickFile: () => Promise<string | null>;
  pickFolder?: (start?: string) => Promise<string | null>;
  saveSheet?: (payload: { name: string; base64: string }) => Promise<string>;
  lettersList?: (root: string) => Promise<{ name: string; path: string; year: string; month: string }[]>;
  lettersDir?: (folder: string) => Promise<{ name: string; path: string }[]>;
  listPacks?: (folder: string) => Promise<{ name: string; path: string }[]>;
  openFolder?: (folder: string) => Promise<void>;
  lettersWrite?: (payload: { root: string; year?: string; month?: string; name?: string; filePath?: string; base64: string }) => Promise<string>;
  lettersRename?: (payload: { root: string; filePath: string }) => Promise<string>;
  lettersDelete?: (payload: { root: string; filePath: string }) => Promise<string>;
  readTransfers?: () => Promise<string | null>;
  writeTransfers?: (json: string) => Promise<{ application: boolean; backup: boolean }>;
  openOutlook: (payload: {
    to: string;
    cc: string;
    subject: string;
    body: string;
    username: string;
    fileName: string;
    fileBase64: string;
    files?: string[];
  }) => Promise<void>;
  openFile: (username: string, name: string, base64: string) => Promise<void>;
};

export function desktopApi(): DesktopApi | null {
  if (typeof window === "undefined") return null;
  return window.trueDesk ?? null;
}

export async function pickFolderPath(start = ""): Promise<{ path: string } | "cancel" | "unavailable"> {
  const api = desktopApi();
  if (!api?.pickFolder) return "unavailable";
  const picked = await api.pickFolder(start);
  if (typeof picked !== "string" || !picked.trim()) return "cancel";
  return { path: picked };
}

export async function pickFilePath(): Promise<{ path: string } | "cancel" | "unavailable"> {
  const api = desktopApi();
  if (!api?.pickFile) return "unavailable";
  const picked = await api.pickFile();
  if (typeof picked !== "string" || !picked.trim()) return "cancel";
  return { path: picked };
}

export async function filesFromPath(target: string): Promise<File[]> {
  const api = desktopApi();
  const path = target.trim();
  if (!api || !path) return [];
  const rows = await api.readSpreadsheets(path);
  return rows.map((row) => {
    const binary = atob(row.base64);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return new File([bytes], row.name);
  });
}

export async function readTransferFile(): Promise<string | null> {
  const api = desktopApi();
  if (!api?.readTransfers) return null;
  return api.readTransfers();
}

export async function writeTransferFile(json: string): Promise<void> {
  const api = desktopApi();
  if (!api?.writeTransfers) return;
  await api.writeTransfers(json);
}

export async function listFolder(folder: string): Promise<{ name: string; path: string }[]> {
  const api = desktopApi();
  if (!api?.lettersDir) return [];
  return api.lettersDir(folder);
}

export async function listPackFolders(folder: string): Promise<{ name: string; path: string }[]> {
  const api = desktopApi();
  if (!api?.listPacks) throw new Error("Open the Windows app to read the completions folder.");
  return api.listPacks(folder);
}

export async function openFolder(folder: string): Promise<void> {
  const api = desktopApi();
  if (!api?.openFolder) throw new Error("Open the Windows app to open that folder.");
  await api.openFolder(folder);
}

export async function deleteSavedSheet(folder: string, filePath: string): Promise<void> {
  const api = desktopApi();
  if (!api?.lettersDelete) throw new Error("A saved sheet can be deleted from the Windows app.");
  const base = folder.trim().replace(/[\\/]+$/, "");
  await api.lettersDelete({ root: base, filePath });
}

export async function saveNamedSheet(folder: string, name: string, base64: string): Promise<string> {
  const api = desktopApi();
  if (!api?.lettersWrite) throw new Error("Today's sheet can be saved from the Windows app.");
  const base = folder.trim().replace(/[\\/]+$/, "");
  const sep = base.includes("\\") ? "\\" : "/";
  return api.lettersWrite({ root: base, filePath: `${base}${sep}${name}`, base64 });
}

export {};

declare global {
  interface FileSystemHandle {
    queryPermission?(descriptor?: { mode?: "read" | "readwrite" }): Promise<PermissionState>;
    requestPermission?(descriptor?: { mode?: "read" | "readwrite" }): Promise<PermissionState>;
  }

  interface FileSystemDirectoryHandle {
    entries(): AsyncIterableIterator<[string, FileSystemHandle]>;
  }

  interface Window {
    showDirectoryPicker?(options?: {
      mode?: "read" | "readwrite";
      id?: string;
    }): Promise<FileSystemDirectoryHandle>;
    trueDesk?: {
      readSpreadsheets: (target: string) => Promise<{ name: string; base64: string }[]>;
      pickFile: () => Promise<string | null>;
      pickFolder?: () => Promise<string | null>;
      saveSheet?: (payload: { name: string; base64: string }) => Promise<string>;
      lettersList?: (root: string) => Promise<{ name: string; path: string; year: string; month: string }[]>;
      lettersDir?: (folder: string) => Promise<{ name: string; path: string }[]>;
      listPacks?: (folder: string) => Promise<{ name: string; path: string }[]>;
      openFolder?: (folder: string) => Promise<void>;
      lettersWrite?: (payload: { root: string; year?: string; month?: string; name?: string; filePath?: string; base64: string }) => Promise<string>;
      lettersRename?: (payload: { root: string; filePath: string }) => Promise<string>;
      focusWindow?: () => Promise<void>;
      playSound?: (times?: number) => Promise<void>;
      clearAttention?: () => Promise<void>;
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
      openMail?: (username: string, name: string, base64: string) => Promise<void>;
      readVault: () => Promise<{ json: string | null; application: boolean; backup: boolean }>;
      writeVault: (json: string) => Promise<{ application: boolean; backup: boolean }>;
      readProfile: (username: string) => Promise<string | null>;
      writeProfile: (username: string, json: string) => Promise<{ application: boolean; backup: boolean }>;
      deleteProfile: (username: string) => Promise<void>;
      listProfiles: () => Promise<string[]>;
      readAttachment: (id: string) => Promise<string | null>;
      writeAttachment: (username: string, id: string, base64: string) => Promise<{ application: boolean; backup: boolean }>;
      claimAttachment: (username: string, id: string) => Promise<void>;
      deleteAttachment: (id: string) => Promise<void>;
      writeTools: (json: string) => Promise<{ application: boolean; backup: boolean }>;
      readTools: () => Promise<string | null>;
      writeUserTasks: (username: string, json: string) => Promise<{ application: boolean; backup: boolean }>;
      writeInbox: (username: string, taskId: string, json: string) => Promise<{ application: boolean; backup: boolean }>;
      readInbox: (username: string) => Promise<string[]>;
      writeTeamTask: (taskId: string, json: string) => Promise<{ application: boolean; backup: boolean }>;
      deleteTaskCopy: (taskId: string) => Promise<void>;
      readTeamTasks: () => Promise<string[]>;
      readRelease: () => Promise<string | null>;
      readTransfers: () => Promise<string | null>;
      writeTransfers: (json: string) => Promise<{ application: boolean; backup: boolean }>;
      sageRead?: () => Promise<import("@/lib/desk/sage").SagePublic>;
      sageSave?: (input: { username: string; enabled: boolean; site: string; apiKey?: string; times: string[] }) => Promise<import("@/lib/desk/sage").SagePublic>;
      sageTest?: (input: { username: string; site?: string; apiKey?: string }) => Promise<{ ok: boolean; message: string }>;
      sageSync?: (input: { username: string }) => Promise<import("@/lib/desk/sage").SagePublic>;
      sageMap?: (input: { username: string; mappings: { userId: string; sageEmployeeId: string; duplicateOk?: boolean }[] }) => Promise<import("@/lib/desk/sage").SagePublic>;
      sageStatus?: (input: { username: string; statuses: { id: string; name: string; workingDays: number[] }[] }) => Promise<import("@/lib/desk/sage").SagePublic>;
      sageSample?: (input: { username: string }) => Promise<import("@/lib/desk/sage").SagePublic>;
    };
  }
}

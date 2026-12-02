import type { DiskStatus } from "@/lib/desk/types";

type SharedApi = NonNullable<Window["trueDesk"]>;

export type DeskDisk = {
  kind: "shared" | "preview";
  status: () => Promise<DiskStatus>;
  readVault: () => Promise<string | null>;
  writeVault: (json: string) => Promise<DiskStatus>;
  readProfile: (username: string) => Promise<string | null>;
  writeProfile: (username: string, json: string) => Promise<DiskStatus>;
  deleteProfile: (username: string) => Promise<void>;
  listProfiles: () => Promise<string[]>;
  readAttachment: (id: string) => Promise<string | null>;
  writeAttachment: (username: string, id: string, base64: string) => Promise<DiskStatus>;
  claimAttachment: (username: string, id: string) => Promise<void>;
  deleteAttachment: (id: string) => Promise<void>;
  writeTools: (json: string) => Promise<DiskStatus>;
  readTools: () => Promise<string | null>;
  writeUserTasks: (username: string, json: string) => Promise<DiskStatus>;
  writeInbox: (username: string, taskId: string, json: string) => Promise<DiskStatus>;
  readInbox: (username: string) => Promise<string[]>;
  writeTeamTask: (taskId: string, json: string) => Promise<DiskStatus>;
  deleteTaskCopy: (taskId: string) => Promise<void>;
  readTeamTasks: () => Promise<string[]>;
  readRelease: () => Promise<string | null>;
  readTransfers: () => Promise<string | null>;
  writeTransfers: (json: string) => Promise<DiskStatus>;
};

const preview = {
  vault: null as string | null,
  profiles: new Map<string, string>(),
  files: new Map<string, string>(),
  tools: null as string | null,
  userTasks: new Map<string, string>(),
  inbox: new Map<string, string>(),
  teamTasks: new Map<string, string>(),
  release: null as string | null,
  transfers: null as string | null,
};

const both: DiskStatus = { application: true, backup: true };

function previewDisk(): DeskDisk {
  return {
    kind: "preview",
    status: async () => both,
    readVault: async () => preview.vault,
    writeVault: async (json) => {
      preview.vault = json;
      return both;
    },
    readProfile: async (username) => preview.profiles.get(username) ?? null,
    writeProfile: async (username, json) => {
      preview.profiles.set(username, json);
      return both;
    },
    deleteProfile: async (username) => {
      preview.profiles.delete(username);
    },
    listProfiles: async () => [...preview.profiles.values()],
    readAttachment: async (id) => {
      for (const [key, value] of preview.files) {
        if (key === id || key.endsWith(`/${id}`)) return value;
      }
      return null;
    },
    writeAttachment: async (username, id, base64) => {
      preview.files.set(`${username}/${id}`, base64);
      return both;
    },
    claimAttachment: async (username, id) => {
      const legacy = preview.files.get(id);
      if (!legacy) return;
      preview.files.set(`${username}/${id}`, legacy);
      preview.files.delete(id);
    },
    deleteAttachment: async (id) => {
      for (const key of [...preview.files.keys()]) {
        if (key === id || key.endsWith(`/${id}`)) preview.files.delete(key);
      }
    },
    writeTools: async (json) => {
      preview.tools = json;
      return both;
    },
    readTools: async () => preview.tools,
    writeUserTasks: async (username, json) => {
      preview.userTasks.set(username, json);
      return both;
    },
    writeInbox: async (username, taskId, json) => {
      preview.inbox.set(`${username}/${taskId}`, json);
      return both;
    },
    readInbox: async (username) => [...preview.inbox.entries()].filter(([key]) => key.startsWith(`${username}/`)).map(([, json]) => json),
    writeTeamTask: async (taskId, json) => {
      preview.teamTasks.set(taskId, json);
      return both;
    },
    deleteTaskCopy: async (taskId) => {
      preview.teamTasks.delete(taskId);
      for (const key of [...preview.inbox.keys()]) {
        if (key.endsWith(`/${taskId}`)) preview.inbox.delete(key);
      }
    },
    readTeamTasks: async () => [...preview.teamTasks.values()],
    readRelease: async () => preview.release,
    readTransfers: async () => preview.transfers,
    writeTransfers: async (json) => {
      preview.transfers = json;
      return both;
    },
  };
}

function sharedDisk(api: SharedApi): DeskDisk {
  return {
    kind: "shared",
    status: async () => {
      const got = await api.readVault();
      return { application: got.application, backup: got.backup };
    },
    readVault: async () => (await api.readVault()).json,
    writeVault: (json) => api.writeVault(json),
    readProfile: (username) => api.readProfile(username),
    writeProfile: (username, json) => api.writeProfile(username, json),
    deleteProfile: (username) => api.deleteProfile(username),
    listProfiles: () => api.listProfiles(),
    readAttachment: (id) => api.readAttachment(id),
    writeAttachment: (username, id, base64) => api.writeAttachment(username, id, base64),
    claimAttachment: (username, id) => api.claimAttachment(username, id),
    deleteAttachment: (id) => api.deleteAttachment(id),
    writeTools: (json) => api.writeTools(json),
    readTools: () => api.readTools(),
    writeUserTasks: (username, json) => api.writeUserTasks(username, json),
    writeInbox: (username, taskId, json) => api.writeInbox(username, taskId, json),
    readInbox: (username) => api.readInbox(username),
    writeTeamTask: (taskId, json) => api.writeTeamTask(taskId, json),
    deleteTaskCopy: (taskId) => api.deleteTaskCopy(taskId),
    readTeamTasks: () => api.readTeamTasks(),
    readRelease: () => api.readRelease(),
    readTransfers: () => api.readTransfers(),
    writeTransfers: (json) => api.writeTransfers(json),
  };
}

export function deskDisk(): DeskDisk {
  const api = typeof window === "undefined" ? undefined : window.trueDesk;
  if (api) return sharedDisk(api);
  return previewDisk();
}

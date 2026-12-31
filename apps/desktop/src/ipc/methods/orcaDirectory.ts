import * as NodeSqlite from "node:sqlite";
import { OrcaDirectorySchema, type OrcaDirectory } from "@t3tools/contracts/ipc";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { msg } from "gt-i18n";
import { collaborationDesktop } from "../../app/CollaborationBuild.ts";
import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import * as DesktopCustomFrontend from "../../app/DesktopCustomFrontend.ts";
import { m } from "../../i18n/messages.ts";
import * as DesktopAppSettings from "../../settings/DesktopAppSettings.ts";
import * as IpcChannels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

const decodeRows = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      id: Schema.String.check(Schema.isUUID()),
      name: Schema.String,
      folder: Schema.String,
      agent: Schema.String,
      role: Schema.NullOr(Schema.String),
      model: Schema.NullOr(Schema.String),
      department: Schema.NullOr(Schema.String),
    }),
  ),
);
const catalogue = (file: string) => {
  const db = new NodeSqlite.DatabaseSync(file, { readOnly: true });
  try {
    // 只选本机员工及其分类。旧服务配置、授权、账号、历史消息不进入预览。
    return decodeRows(
      db
        .prepare(`
      WITH folders AS (
        SELECT json_extract(f.value,'$.name') AS name,k.value AS member
        FROM profile_state_documents u,json_each(u.payload,'$.botSidebarFolders.folders') f,
          json_each(f.value,'$.keys') k WHERE u.domain='ui'
      )
      SELECT json_extract(b.value,'$.id') AS id,json_extract(b.value,'$.name') AS name,
        json_extract(b.value,'$.folder') AS folder,json_extract(b.value,'$.agent') AS agent,
        json_extract(b.value,'$.role') AS role,json_extract(b.value,'$.launch.model') AS model,
        (SELECT name FROM folders WHERE member='local/'||json_extract(b.value,'$.id') LIMIT 1) AS department
      FROM profile_state_documents p,json_each(p.payload) b
      WHERE p.domain='bots' AND json_extract(b.value,'$.hostId')='local'`)
        .all(),
    );
  } finally {
    db.close();
  }
};

const credential =
  /-----BEGIN [^\n]*PRIVATE KEY-----|\b(?:sk|ghp|xox[baprs])[-_][A-Za-z0-9_-]{18,}|(?:api[_-]?key|authorization|password|token)\s*[:=]\s*["']?(?:bearer\s+)?[^\s"']{8,}/i;
const failed = (error: string): OrcaDirectory => ({ profiles: [], error });

export const readOrcaDirectory = Effect.fn("desktop.readOrcaDirectory")(function* (home: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = path.join(
    home,
    "Library",
    "Application Support",
    "orca",
    "profiles",
    "local-default",
    "profile-state.db",
  );
  const location = yield* fs.realPath(file).pipe(Effect.orElseSucceed(() => ""));
  if (file !== location)
    return failed(m(msg("Couldn’t find the default Orca bot profiles on this computer.")));
  const rows = yield* Effect.try({
    try: () => catalogue(file),
    catch: () => failed(m(msg("Couldn’t read Orca bot profiles. Try again later."))),
  }).pipe(Effect.catch((error) => Effect.succeed(error)));
  if ("error" in rows) return rows;
  const profiles = yield* Effect.forEach(rows, ({ folder, role, ...row }) =>
    Effect.gen(function* () {
      const candidate = path.join(home, ".orca", "bots", folder, "SOUL.md");
      const unavailable = {
        ...row,
        role: role?.trim() || row.name,
        soul: "",
        problem: m(msg("No SOUL.md file could be read safely.")),
      };
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(folder)) return unavailable;
      const resolved = yield* fs.realPath(candidate);
      if (resolved !== candidate) return unavailable;
      const info = yield* fs.stat(resolved);
      if (info.type !== "File" || Number(info.size) > 48000) return unavailable;
      const soul = (yield* fs.readFileString(resolved)).trim();
      if (!soul || soul.length > 12000)
        return {
          ...unavailable,
          problem: m(
            msg("SOUL is empty or exceeds 12,000 characters. Edit the original and try again."),
          ),
        };
      if (credential.test(soul))
        return {
          ...unavailable,
          problem: m(
            msg("Skipped because SOUL may contain credentials. Remove them and preview again."),
          ),
        };
      if (
        !row.name.trim() ||
        row.name !== row.name.trim() ||
        (row.department !== null &&
          (!row.department.trim() ||
            row.department !== row.department.trim() ||
            ["未分配", "全部员工"].includes(row.department))) ||
        row.name.length > 48 ||
        /[@\n\r]/.test(row.name) ||
        unavailable.role.length > 48 ||
        (row.department?.length ?? 0) > 48
      )
        return { ...unavailable, problem: m(msg("Invalid name, role, or tag.")) };
      return { ...unavailable, soul, problem: null };
    }).pipe(
      Effect.orElseSucceed(() => ({
        ...row,
        role: role || row.name,
        soul: "",
        problem: m(msg("Skipped because SOUL.md couldn’t be read.")),
      })),
    ),
  );
  return {
    profiles,
    error: profiles.length
      ? null
      : m(msg("No bots found in the default Orca profile on this computer.")),
  };
});

export const previewOrcaDirectory = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_ORCA_DIRECTORY_CHANNEL,
  payload: Schema.Void,
  result: OrcaDirectorySchema,
  handler: Effect.fn("desktop.ipc.previewOrcaDirectory")(function* () {
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    const settings = yield* DesktopAppSettings.DesktopAppSettings;
    const frontend = yield* DesktopCustomFrontend.DesktopCustomFrontend;
    if (
      !collaborationDesktop ||
      environment.platform !== "darwin" ||
      frontend.current() ||
      !(yield* settings.get).localEnvironmentEnabled
    )
      return failed(m(msg("Open the local Chorus desktop app to preview these profiles.")));
    return yield* readOrcaDirectory(environment.homeDirectory);
  }),
});

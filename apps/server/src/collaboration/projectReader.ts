import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import { workThreadPrefix } from "@t3tools/contracts/collaboration";
import * as SqlClient from "effect/sql/SqlClient";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { gitAt, readMaterials, validatePaths } from "./files.ts";
import { resolveRoomWorkspace } from "./roomWorkspace.ts";

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [McpInvocationContext.McpInvocationContext],
};
export const Reader = Toolkit.make(
  Tool.make("collaboration_files", {
    ...shared,
    description:
      "List this repository's tracked and non-ignored file paths, optionally filtered by part of their path. Only relative paths in this project.",
    parameters: Schema.Struct({
      contains: Schema.optionalKey(Schema.String),
      offset: Schema.optionalKey(Schema.Int),
    }),
    success: Schema.String,
  })
    .annotate(Tool.Readonly, true)
    .annotate(McpSchema.EnabledWhen, McpInvocationContext.projectReaderOnly),
  Tool.make("collaboration_read", {
    ...shared,
    description:
      "Read a UTF-8 text file in this project. Optionally supply a 1-based starting line, or search for exact text with contains.",
    parameters: Schema.Struct({
      file: Schema.String,
      startLine: Schema.optionalKey(Schema.Int),
      contains: Schema.optionalKey(Schema.String),
    }),
    success: Schema.String,
  })
    .annotate(Tool.Readonly, true)
    .annotate(McpSchema.EnabledWhen, McpInvocationContext.projectReaderOnly),
);

const canList = (name: string) => {
  try {
    validatePaths([name]);
    return true;
  } catch {
    return false;
  }
};
const denied = new OrchestratorMcpFailure({
  code: "capability_denied",
  message: "当前会话不能查阅该项目。",
});
export const layer = McpToolAccess.toLayer(
  Reader,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const directory = Effect.gen(function* () {
      const { thread } = yield* McpInvocationContext.McpInvocationContext;
      if (
        !thread ||
        !thread.threadId.startsWith(workThreadPrefix) ||
        thread.threadId.includes("-limited-")
      )
        return yield* denied;
      const [row] = yield* sql<{
        workspace: string;
        project: string;
        worktree: string | null;
        branch: string | null;
      }>`SELECT e.workspace,x.workspace_root AS project,r.worktree_path AS worktree,json_extract(t.payload_json,'$.branch') AS branch
     FROM collaboration_executions e
     JOIN collaboration_rooms r ON r.id=e.room AND r.workspace_version=e.workspace_version
     JOIN collaboration_profiles p ON p.id=r.manager
     JOIN projection_projects x ON x.project_id=r.project_id
     JOIN orchestration_v2_projection_threads t ON t.thread_id=e.thread_id AND t.project_id=r.project_id
       AND t.deleted_at IS NULL AND json_extract(t.payload_json,'$.worktreePath') IS r.worktree_path
     JOIN collaboration_members m ON m.room=r.id AND m.person=e.person
     WHERE e.thread_id=${thread.threadId} AND e.state='running' AND e.access='project' AND x.deleted_at IS NULL
     AND (e.person=r.manager OR (p.enabled=1 AND p.grant_version=e.grant_version))`.pipe(
        Effect.mapError(() => denied),
      );
      if (!row) return yield* denied;
      // 工作树可能在执行期间被外部删除、替换或切换分支，不能回退到项目目录。
      const current = yield* Effect.tryPromise({
        try: () => resolveRoomWorkspace(row.project, row.worktree),
        catch: () => denied,
      });
      if (current.root !== row.workspace || current.branch !== row.branch) return yield* denied;
      return current.root;
    });
    return {
      collaboration_files: McpToolAccess.reads(({ contains, offset }) =>
        directory.pipe(
          Effect.flatMap((root) =>
            Effect.tryPromise({
              try: () =>
                gitAt(root, ["ls-files", "--cached", "--others", "--exclude-standard", "-z"]),
              catch: () => denied,
            }).pipe(
              Effect.map((raw) => {
                const files = raw
                  .split("\0")
                  .filter(
                    (f) =>
                      f &&
                      (!contains || f.toLowerCase().includes(contains.toLowerCase())) &&
                      canList(f),
                  );
                const start = Math.max(0, offset ?? 0);
                return (
                  "匹配 " +
                  files.length +
                  " 个文件，从 " +
                  start +
                  " 开始\n" +
                  files.slice(start, start + 200).join("\n")
                );
              }),
              Effect.orElseSucceed(() => "无法列出项目文件，请用已知的项目相对路径读取。"),
            ),
          ),
        ),
      ),
      collaboration_read: McpToolAccess.reads(({ file, startLine, contains }) =>
        directory.pipe(
          Effect.flatMap((root) =>
            readMaterials(root, [file]).pipe(
              Effect.map((result) => {
                const content = result[file];
                if (content == null) return "文件不存在。";
                const lines = content.split("\n");
                const from = Math.max(0, (startLine ?? 1) - 1);
                const matches: string[] = [];
                for (let i = from; i < lines.length && matches.length < 320; i++) {
                  if (!contains || lines[i]!.includes(contains))
                    matches.push(i + 1 + " | " + lines[i]!.slice(0, 4000));
                }
                return (
                  "项目文件 " +
                  file +
                  " 共 " +
                  lines.length +
                  " 行\n" +
                  matches.join("\n").slice(0, 46000)
                );
              }),
              Effect.catch((e) => Effect.succeed(e.message)),
            ),
          ),
        ),
      ),
    } satisfies McpToolAccess.Handlers<typeof Reader.tools>;
  }),
);

import { assert, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { CommandId, EventId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { VcsProcessSpawnError, VcsProcessTimeoutError } from "@t3tools/contracts/vcs";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Scope from "effect/Scope";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { makeThread } from "../../testkit/PersistenceFixtures.ts";
import { supervisorId } from "@t3tools/contracts/collaboration";
import { makeCompany } from "../collaboration/company.ts";
import type { Ask } from "../collaboration/nativeThreads.ts";
import * as ServerConfig from "../config.ts";
import * as GitWorkflow from "../git/GitWorkflowService.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as RuntimeLayer from "../orchestration-v2/runtimeLayer.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";
import * as ProjectEnrichmentService from "./ProjectEnrichmentService.ts";
import * as ProjectFaviconResolver from "./ProjectFaviconResolver.ts";
import * as ProjectService from "./ProjectService.ts";
import * as RepositoryIdentityResolver from "./RepositoryIdentityResolver.ts";
import * as ManagedProjectFolders from "./ManagedProjectFolders.ts";

const layerGitWorkflow = (vcsProcess?: Layer.Layer<VcsProcess.VcsProcess>) =>
  GitWorkflow.layerGitOnly.pipe(
    Layer.provide(VcsDriverRegistry.layer.pipe(Layer.provide(vcsProcess ?? VcsProcess.layer))),
  );

const layerEnrichment = ProjectEnrichmentService.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      Layer.succeed(RepositoryIdentityResolver.RepositoryIdentityResolver, {
        resolve: () => Effect.succeed(null),
      }),
      Layer.succeed(ProjectFaviconResolver.ProjectFaviconResolver, {
        invalidate: () => Effect.void,
        resolvePath: () => Effect.succeed(null),
      }),
    ),
  ),
);

const layerRealGit = GitVcsDriver.layer.pipe(Layer.provide(VcsProcess.layer));

interface HarnessOptions {
  readonly vcsProcess?: Layer.Layer<VcsProcess.VcsProcess>;
  readonly projects?: (
    real: ProjectService.ProjectService["Service"],
  ) => ProjectService.ProjectService["Service"];
  readonly databasePath?: string;
}

const layer = (baseDir: string, options?: HarnessOptions) =>
  ManagedProjectFolders.layer.pipe(
    Layer.provide(
      options?.projects === undefined
        ? Layer.empty
        : Layer.effect(
            ProjectService.ProjectService,
            ProjectService.ProjectService.pipe(Effect.map(options.projects)),
          ),
    ),
    Layer.provideMerge(RuntimeLayer.layerProjectService),
    Layer.provideMerge(layerEnrichment),
    Layer.provideMerge(WorkspacePaths.layer),
    Layer.provideMerge(layerGitWorkflow(options?.vcsProcess)),
    Layer.provideMerge(layerRealGit),
    Layer.provideMerge(
      options?.databasePath === undefined
        ? SqlitePersistence.layerMemory
        : SqlitePersistence.layerFromPath(options.databasePath),
    ),
    Layer.provideMerge(ServerSettings.layerTest()),
    Layer.provideMerge(ServerConfig.layerTest(baseDir, baseDir)),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );

const layerFirstGitCheckTimesOut = Layer.effect(
  VcsProcess.VcsProcess,
  Effect.gen(function* () {
    const real = yield* VcsProcess.VcsProcess;
    let calls = 0;
    return {
      run: (input) =>
        ++calls > 1
          ? real.run(input)
          : Effect.fail(
              new VcsProcessTimeoutError({
                operation: input.operation,
                command: input.command,
                cwd: input.cwd,
                timeoutMs: 5_000,
              }),
            ),
    } satisfies VcsProcess.VcsProcess["Service"];
  }),
).pipe(Layer.provide(VcsProcess.layer), Layer.provide(NodeServices.layer));

const withScratch = <A, E>(
  body: (input: {
    readonly baseDir: string;
  }) => Effect.Effect<
    A,
    E,
    | SqlClient.SqlClient
    | SecureRandom.SecureRandom
    | ManagedProjectFolders.ManagedProjectFolders
    | ProjectService.ProjectService
    | GitWorkflow.GitWorkflowService
    | NodeServices.NodeServices
    | Scope.Scope
  >,
  options?: HarnessOptions,
) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-managed-folders-" });
    return yield* body({ baseDir }).pipe(Effect.provide(layer(baseDir, options)));
  }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));

const git = (cwd: string, args: ReadonlyArray<string>) =>
  ProcessRunner.ProcessRunner.pipe(
    Effect.flatMap((runner) => runner.run({ command: "git", args: ["-C", cwd, ...args] })),
    Effect.provide(ProcessRunner.layer),
  );

const requireRoot = Effect.gen(function* () {
  const scratch = yield* ManagedProjectFolders.ManagedProjectFolders;
  return Option.getOrThrow(yield* scratch.scratchRoot);
});

it.effect("offers a Scratch folder when Git is not installed", () =>
  withScratch(
    ({ baseDir }) =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        assert.equal(yield* requireRoot, path.resolve(baseDir, "scratch"));
      }),
    {
      vcsProcess: Layer.succeed(VcsProcess.VcsProcess, {
        run: (input) =>
          Effect.fail(
            new VcsProcessSpawnError({
              operation: input.operation,
              command: input.command,
              cwd: input.cwd,
              cause: PlatformError.systemError({
                _tag: "NotFound",
                module: "ChildProcess",
                method: "spawn",
                syscall: `spawn ${input.command}`,
              }),
            }),
          ),
      }),
    },
  ),
);

it.effect("waits out timed-out Git checks until Git answers", () =>
  Effect.gen(function* () {
    const secondCheckFailed = yield* Deferred.make<void>();
    let calls = 0;
    const slowAtStartup = Layer.effect(
      VcsProcess.VcsProcess,
      Effect.gen(function* () {
        const real = yield* VcsProcess.VcsProcess;
        return {
          run: (input) =>
            ++calls > 2
              ? real.run(input)
              : Effect.fail(
                  new VcsProcessTimeoutError({
                    operation: input.operation,
                    command: input.command,
                    cwd: input.cwd,
                    timeoutMs: 5_000,
                  }),
                ).pipe(
                  Effect.ensuring(
                    calls === 2 ? Deferred.succeed(secondCheckFailed, undefined) : Effect.void,
                  ),
                ),
        } satisfies VcsProcess.VcsProcess["Service"];
      }),
    ).pipe(Layer.provide(VcsProcess.layer), Layer.provide(NodeServices.layer));
    yield* withScratch(
      ({ baseDir }) =>
        Effect.gen(function* () {
          const path = yield* Path.Path;
          const scratch = yield* ManagedProjectFolders.ManagedProjectFolders;
          assert.isTrue(Option.isNone(yield* scratch.scratchRoot));
          const settled = yield* Effect.forkChild(scratch.settledScratchRoot);
          yield* Deferred.await(secondCheckFailed);
          yield* TestClock.adjust("1 second");
          assert.deepEqual(
            yield* Fiber.join(settled),
            Option.some(path.resolve(baseDir, "scratch")),
          );
        }),
      { vcsProcess: slowAtStartup },
    );
  }),
);

it.effect("creates one Scratch project, even for concurrent first requests", () =>
  withScratch(() =>
    Effect.gen(function* () {
      const scratch = yield* ManagedProjectFolders.ManagedProjectFolders;
      const projects = yield* ProjectService.ProjectService;
      const racers = yield* Effect.all(
        Array.from({ length: 8 }, () => scratch.ensureScratchProject),
        { concurrency: "unbounded" },
      );
      const again = yield* scratch.ensureScratchProject;
      assert.deepEqual(
        new Set(racers.map((result) => result.projectId)),
        new Set([again.projectId]),
      );

      const snapshot = yield* projects.snapshot;
      const root = yield* requireRoot;
      const scratchProjects = snapshot.projects.filter((project) => project.workspaceRoot === root);
      assert.lengthOf(scratchProjects, 1);
      assert.equal(scratchProjects[0]?.title, "No project");
      assert.deepEqual(scratchProjects[0]?.projectIcon, {
        kind: "lucide",
        name: "message-square-dashed",
        color: "gray",
      });
    }),
  ),
);

it.effect(
  "isolates global conversations while sharing one scratch folder across each room's turns",
  () =>
    withScratch(() =>
      Effect.gen(function* () {
        const scratch = yield* ManagedProjectFolders.ManagedProjectFolders;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { projectId } = yield* scratch.ensureScratchProject;
        const root = yield* requireRoot;
        const first = "72ad5513-a9a4-44cd-937d-003310eea146";
        const second = "3fd09b2a-f39b-4dd6-a6f1-003310eea146";
        const turns: Array<Parameters<Ask>[4]> = [];
        const ask: Ask = (prompt, _model, _project, _files, context) => {
          if (context.manager) {
            assert.include(prompt, "这是全局对话");
            assert.notInclude(prompt, "本轮禁止 mode:edit");
            assert.notInclude(prompt, "collaboration_read");
          }
          turns.push(context);
          return Effect.succeed({
            reply: "好的",
            invitations:
              turns.length === 1
                ? [{ name: "小禾", role: "编辑", soul: "精简文字", question: "总结对话" }]
                : [],
          });
        };
        const open = makeCompany(
          ask,
          null,
          "",
          undefined,
          undefined,
          undefined,
          undefined,
          scratch,
        );
        const c = yield* open;
        yield* c.command({ kind: "grant", enabled: true });
        for (const room of [first, second])
          yield* c.command({ kind: "create", projectId, room, global: true });
        const snapshot = (room: string) =>
          c.subscribe(room).pipe(
            Stream.filter((s) => !s.active.includes(room)),
            Stream.runHead,
            Effect.flatMap(Effect.fromOption),
          );
        const { rooms } = yield* snapshot(first);
        const folder = rooms.find((r) => r.id === first)!.worktreePath!;
        const other = rooms.find((r) => r.id === second)!.worktreePath!;
        assert.isTrue(rooms.every((r) => r.global && !r.branch));
        assert.notEqual(folder, other);
        for (const dir of [folder, other]) {
          assert.equal(path.dirname(dir), root);
          assert.equal((yield* fs.stat(dir)).type, "Directory");
        }
        const send = {
          kind: "send",
          room: first,
          to: supervisorId,
          text: "你好",
          requestId: first,
        } as const;
        yield* c.command(send);
        const state = yield* snapshot(first);
        assert.deepEqual(
          turns.map((t) => t.manager),
          [true, false, true],
        );
        assert.isTrue(turns.every((t) => t.worktreePath === folder && t.limited && !t.branch));
        assert.isTrue(
          state.executions.every((e) => e.access === "brief" && e.workspace === folder),
        );
        assert.equal(state.scopes[0]!.access, "brief");
        assert.equal((yield* snapshot(second)).messages.length, 0);
        const resumed = yield* open;
        yield* resumed.command({ ...send, requestId: second });
        yield* resumed.subscribe(first).pipe(
          Stream.filter((s) => !s.active.includes(first)),
          Stream.runHead,
        );
        assert.lengthOf(turns, 4);
        assert.equal(turns[3]!.worktreePath, folder);
        const rejected = [
          c.command({
            kind: "workspace",
            room: first,
            workspaceVersion: 0,
            change: { action: "use", worktreePath: other },
          }),
          c.command({
            ...send,
            requestId: "515db4ff-e110-4d82-aef3-60dcaf890067",
            prepareWorktree: { baseBranch: "main", startFromOrigin: false },
          }),
          c.command({
            kind: "approve",
            room: first,
            seq: 1,
            digest: "invalid",
            requestId: "wrong",
          }),
          c.command({
            kind: "scope",
            room: first,
            scope: { ...state.scopes[0]!, access: "project" },
          }),
        ];
        for (const attempt of rejected) {
          assert.include((yield* attempt.pipe(Effect.flip)).message, "全局对话");
        }
        yield* fs.remove(folder);
        yield* fs.symlink(other, folder);
        yield* c.command({ ...send, requestId: "42e73c1c-b661-4359-83aa-8adcf43d0c30" });
        assert.include((yield* snapshot(first)).messages.at(-1)!.body, "全局对话");
        assert.lengthOf(turns, 4);
      }),
    ),
);

it.effect("keeps the same Scratch project and thread folders after the data folder moves", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const home = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-moved-home-" });
    const oldBaseDir = path.join(home, "old");
    const newBaseDir = path.join(home, "new");
    yield* fileSystem.makeDirectory(oldBaseDir);
    const ensure = ManagedProjectFolders.ManagedProjectFolders.pipe(
      Effect.flatMap((scratch) => scratch.ensureScratchProject),
    );
    const threadId = ThreadId.make("thread-before-move");
    let updates = 0;
    const before = yield* Effect.gen(function* () {
      const project = yield* ensure;
      const now = yield* DateTime.now;
      const events = yield* EventSink.EventSinkV2;
      yield* events.write({
        events: [
          {
            id: EventId.make("thread-before-move-created"),
            type: "thread.created",
            threadId,
            occurredAt: now,
            payload: makeThread(threadId, now, {
              projectId: project.projectId,
              worktreePath: path.join(oldBaseDir, "scratch", "notes"),
            }),
          },
        ],
      });
      return project;
    }).pipe(
      Effect.provide(
        RuntimeLayer.layerEventSink.pipe(
          Layer.provideMerge(
            layer(oldBaseDir, { databasePath: path.join(oldBaseDir, "state.sqlite") }),
          ),
        ),
      ),
    );

    yield* fileSystem.rename(oldBaseDir, newBaseDir);

    yield* Effect.gen(function* () {
      const scratch = yield* ManagedProjectFolders.ManagedProjectFolders;
      // The first Git check fails, so the move waits for the next caller.
      yield* scratch.relocateScratchProject;
      // A failed move must not create a second project, and is tried again.
      assert.isTrue(Exit.isFailure(yield* Effect.exit(ensure)));
      assert.equal((yield* ensure).projectId, before.projectId);
      const threads = yield* ProjectionStore.ProjectionStoreV2;
      assert.equal(
        (yield* threads.getThread(threadId)).worktreePath,
        path.join(newBaseDir, "scratch", "notes"),
      );
      const folder = yield* scratch.folderForThread({
        projectId: before.projectId,
        threadId: ThreadId.make("thread-after-move"),
        text: "Hello",
      });
      assert.equal(path.dirname(Option.getOrThrow(folder)), path.join(newBaseDir, "scratch"));
    }).pipe(
      Effect.provide(
        ProjectionStore.layer.pipe(
          Layer.provideMerge(
            layer(newBaseDir, {
              databasePath: path.join(newBaseDir, "state.sqlite"),
              vcsProcess: layerFirstGitCheckTimesOut,
              projects: (real) => ({
                ...real,
                update: (input) =>
                  ++updates > 1
                    ? real.update(input)
                    : Effect.fail(
                        new ProjectService.ProjectOperationError({
                          operation: "dispatch-project-command",
                          projectId: input.projectId,
                          cause: "database is locked",
                        }),
                      ),
              }),
            }),
          ),
        ),
      ),
    );
  }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
);

it.effect("leaves the Scratch project alone when the data folder moves into a Git checkout", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const home = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-moved-checkout-" });
    const oldBaseDir = path.join(home, "old");
    const checkout = path.join(home, "checkout");
    const newBaseDir = path.join(checkout, "data");
    yield* fileSystem.makeDirectory(oldBaseDir);
    yield* fileSystem.makeDirectory(checkout);
    const { projectId } = yield* ManagedProjectFolders.ManagedProjectFolders.pipe(
      Effect.flatMap((scratch) => scratch.ensureScratchProject),
      Effect.provide(layer(oldBaseDir, { databasePath: path.join(oldBaseDir, "state.sqlite") })),
    );
    yield* git(checkout, ["init"]);
    yield* fileSystem.rename(oldBaseDir, newBaseDir);

    yield* Effect.gen(function* () {
      const scratch = yield* ManagedProjectFolders.ManagedProjectFolders;
      const projects = yield* ProjectService.ProjectService;
      yield* scratch.relocateScratchProject;
      const project = Option.getOrThrow(yield* projects.getById(projectId));
      assert.equal(project.workspaceRoot, path.join(oldBaseDir, "scratch"));
    }).pipe(
      Effect.provide(layer(newBaseDir, { databasePath: path.join(newBaseDir, "state.sqlite") })),
    );
  }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
);

it.effect("gives each Scratch thread its own folder, named from its message", () =>
  withScratch(() =>
    Effect.gen(function* () {
      const scratch = yield* ManagedProjectFolders.ManagedProjectFolders;
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { projectId } = yield* scratch.ensureScratchProject;
      const root = yield* requireRoot;
      const text = "Convert these PNGs to WebP, please!";
      const first = Option.getOrThrow(
        yield* scratch.folderForThread({
          projectId,
          threadId: ThreadId.make("thread:a:0123456789abcdef"),
          text,
        }),
      );
      const second = Option.getOrThrow(
        yield* scratch.folderForThread({
          projectId,
          threadId: ThreadId.make("thread:b:0123456789abcdef"),
          text,
        }),
      );

      const third = Option.getOrThrow(
        yield* scratch.folderForThread({
          projectId,
          threadId: ThreadId.make("thread:b0123456789abcdef"),
          text,
        }),
      );

      assert.equal(new Set([first, second, third]).size, 3);
      for (const folder of [first, second, third]) {
        assert.equal(path.dirname(folder), root);
        assert.match(path.basename(folder), /^\d{4}-\d{2}-\d{2}-convert-these-pngs-to-webp-/);
        assert.isTrue(yield* fileSystem.exists(folder));
      }

      const pasted = Option.getOrThrow(
        yield* scratch.folderForThread({
          projectId,
          threadId: ThreadId.make("thread-pasted"),
          text: `${"word ".repeat(10_000)}../../etc`,
        }),
      );
      assert.equal(path.dirname(pasted), root);
      assert.isAtMost(path.basename(pasted).length, 80);

      const accented = Option.getOrThrow(
        yield* scratch.folderForThread({
          projectId,
          threadId: ThreadId.make("thread-diacritics"),
          text: "tìm kiếm skill",
        }),
      );
      assert.match(path.basename(accented), /^\d{4}-\d{2}-\d{2}-tim-kiem-skill-/);
    }),
  ),
);

it.effect(
  "does not give a Scratch thread a folder inside a repository that contains the data folder",
  () =>
    withScratch(({ baseDir }) =>
      Effect.gen(function* () {
        const scratch = yield* ManagedProjectFolders.ManagedProjectFolders;
        const gitWorkflow = yield* GitWorkflow.GitWorkflowService;
        const { projectId } = yield* scratch.ensureScratchProject;
        // Someone runs `git init` in a folder above the data folder, such as the home folder.
        yield* git(baseDir, ["init", "--quiet"]);

        const folder = yield* scratch.folderForThread({
          projectId,
          threadId: ThreadId.make("thread-after-home-git-init"),
          text: "Summarize this",
        });

        if (Option.isSome(folder)) {
          assert.notEqual(yield* gitWorkflow.repositoryRoot(folder.value), baseDir);
        }
      }),
    ),
);

it.effect("leaves threads in other projects alone", () =>
  withScratch(({ baseDir }) =>
    Effect.gen(function* () {
      const scratch = yield* ManagedProjectFolders.ManagedProjectFolders;
      const projects = yield* ProjectService.ProjectService;
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { projectId: scratchId } = yield* scratch.ensureScratchProject;
      const other = yield* projects.create({
        commandId: CommandId.make("command:other"),
        projectId: ProjectId.make("project:other"),
        title: "Other",
        workspaceRoot: path.join(baseDir, "other"),
        createWorkspaceRootIfMissing: true,
      });

      const folder = yield* scratch.folderForThread({
        projectId: other.id,
        threadId: ThreadId.make("thread-other"),
        text: "Hello",
      });
      assert.isTrue(Option.isNone(folder));
      assert.deepEqual(yield* fileSystem.readDirectory(yield* requireRoot), []);
      assert.isTrue(yield* scratch.isScratchProject(scratchId));
      assert.isFalse(yield* scratch.isScratchProject(other.id));
    }),
  ),
);

const GIT_IDENTITY_KEYS = [
  "GIT_AUTHOR_NAME",
  "GIT_AUTHOR_EMAIL",
  "GIT_COMMITTER_NAME",
  "GIT_COMMITTER_EMAIL",
  "EMAIL",
  "GIT_CONFIG_GLOBAL",
  "GIT_CONFIG_NOSYSTEM",
] as const;

const withGitEnv = <A, E, R>(
  env: Partial<Record<(typeof GIT_IDENTITY_KEYS)[number], string>>,
  effect: Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const emptyConfig = yield* fileSystem.makeTempFileScoped({ prefix: "t3-gitconfig-" });
    const hostEnv: NodeJS.ProcessEnv = { ...(yield* HostProcess.Environment) };
    for (const key of GIT_IDENTITY_KEYS) delete hostEnv[key];
    return yield* effect.pipe(
      Effect.provideService(HostProcess.Environment, {
        ...hostEnv,
        GIT_CONFIG_GLOBAL: emptyConfig,
        GIT_CONFIG_NOSYSTEM: "1",
        ...env,
      }),
    );
  });

const TEST_IDENTITY = {
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@test.com",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@test.com",
};

const gitOutput = (cwd: string, args: ReadonlyArray<string>) =>
  git(cwd, args).pipe(Effect.map((result) => result.stdout.trim()));

it.effect("starts a named project as a committed repository, and suffixes a taken name", () =>
  withScratch(({ baseDir }) =>
    withGitEnv(
      TEST_IDENTITY,
      Effect.gen(function* () {
        const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
        const projects = yield* ProjectService.ProjectService;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = path.resolve(baseDir, "projects");
        assert.equal(folders.namedProjectsRoot, root);
        const attributes = path.join(baseDir, "crlf.gitattributes");
        const crlfConfig = path.join(baseDir, "crlf.gitconfig");
        yield* fileSystem.writeFileString(attributes, "* text=auto eol=crlf\n");
        yield* git(baseDir, ["config", "--file", crlfConfig, "core.safecrlf", "true"]);
        yield* git(baseDir, ["config", "--file", crlfConfig, "core.attributesFile", attributes]);
        (yield* HostProcess.Environment).GIT_CONFIG_GLOBAL = crlfConfig;

        const first = yield* folders.createNamedProject({ name: "Pinball Stats" });
        const second = yield* folders.createNamedProject({ name: "pinball stats" });

        assert.equal(first.workspaceRoot, path.join(root, "pinball-stats"));
        assert.equal(second.workspaceRoot, path.join(root, "pinball-stats-2"));
        assert.isUndefined(first.commitError);
        const project = Option.getOrThrow(yield* projects.getById(first.projectId));
        assert.equal(project.title, "Pinball Stats");
        assert.equal(project.workspaceRoot, first.workspaceRoot);

        const readme = yield* fileSystem.readFileString(
          path.join(first.workspaceRoot, "README.md"),
        );
        assert.include(readme, "# Pinball Stats");
        assert.include(readme, `src="assets/icon.svg"`);
        const icon = yield* fileSystem.readFileString(
          path.join(first.workspaceRoot, "assets", "icon.svg"),
        );
        assert.include(icon, ">PS</text>");
        assert.equal(
          yield* gitOutput(first.workspaceRoot, ["log", "--format=%s"]),
          "Initial commit",
        );
        assert.equal(
          yield* gitOutput(first.workspaceRoot, ["rev-parse", "--abbrev-ref", "HEAD"]),
          "main",
        );
        assert.equal(yield* gitOutput(first.workspaceRoot, ["status", "--porcelain"]), "");

        // The first project still owns its path after its folder is deleted from disk.
        yield* fileSystem.remove(first.workspaceRoot, { recursive: true });
        const third = yield* folders.createNamedProject({ name: "Pinball Stats" });
        assert.equal(third.workspaceRoot, path.join(root, "pinball-stats-3"));
        assert.isFalse(yield* fileSystem.exists(first.workspaceRoot));
      }),
    ),
  ),
);

it.effect("keeps a named project and reports why when Git cannot commit", () =>
  withScratch(({ baseDir }) =>
    withGitEnv(
      {},
      Effect.gen(function* () {
        const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
        const projects = yield* ProjectService.ProjectService;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        yield* fileSystem.writeFileString(
          path.join(baseDir, "no-identity.gitconfig"),
          "[user]\n\tuseConfigOnly = true\n",
        );
        (yield* HostProcess.Environment).GIT_CONFIG_GLOBAL = path.join(
          baseDir,
          "no-identity.gitconfig",
        );

        const result = yield* folders.createNamedProject({ name: "No Identity" });

        assert.include(result.commitError ?? "", "no name or email");
        assert.isTrue(Option.isSome(yield* projects.getById(result.projectId)));
        assert.isTrue(yield* fileSystem.exists(path.join(result.workspaceRoot, "README.md")));
        assert.isTrue(yield* fileSystem.exists(path.join(result.workspaceRoot, ".git")));
      }),
    ),
  ),
);

it.effect(
  "removes an unowned named project folder on interrupt before commit so retry reuses the slug",
  () =>
    Effect.gen(function* () {
      const entered = yield* Deferred.make<void>();
      let attempts = 0;
      yield* withScratch(
        ({ baseDir }) =>
          withGitEnv(
            TEST_IDENTITY,
            Effect.gen(function* () {
              const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
              const fileSystem = yield* FileSystem.FileSystem;
              const path = yield* Path.Path;
              const expectedFolder = path.resolve(baseDir, "projects", "pinball-stats");

              const fiber = yield* folders
                .createNamedProject({ name: "Pinball Stats" })
                .pipe(Effect.forkChild);
              yield* Deferred.await(entered);
              yield* Fiber.interrupt(fiber);

              const exit = yield* Fiber.await(fiber);
              assert.isTrue(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause));
              assert.isFalse(yield* fileSystem.exists(expectedFolder));

              const retried = yield* folders.createNamedProject({ name: "Pinball Stats" });
              assert.equal(retried.workspaceRoot, expectedFolder);
              assert.isTrue(yield* fileSystem.exists(expectedFolder));
            }),
          ),
        {
          projects: (real) => ({
            ...real,
            create: (input) => {
              attempts += 1;
              return attempts === 1
                ? Deferred.succeed(entered, undefined).pipe(Effect.andThen(Effect.never))
                : real.create(input);
            },
          }),
        },
      );
    }),
);

it.effect("preserves an owned named project folder when interrupted after commit", () =>
  Effect.gen(function* () {
    const committed = yield* Deferred.make<void>();
    yield* withScratch(
      ({ baseDir }) =>
        withGitEnv(
          TEST_IDENTITY,
          Effect.gen(function* () {
            const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
            const projects = yield* ProjectService.ProjectService;
            const fileSystem = yield* FileSystem.FileSystem;
            const path = yield* Path.Path;
            const expectedFolder = path.resolve(baseDir, "projects", "pinball-stats");

            const fiber = yield* folders
              .createNamedProject({ name: "Pinball Stats" })
              .pipe(Effect.forkChild);
            yield* Deferred.await(committed);
            yield* Fiber.interrupt(fiber);

            const exit = yield* Fiber.await(fiber);
            assert.isTrue(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause));
            assert.isTrue(yield* fileSystem.exists(expectedFolder));
            assert.isTrue(Option.isSome(yield* projects.getByWorkspaceRoot(expectedFolder)));
          }),
        ),
      {
        projects: (real) => ({
          ...real,
          create: (input) =>
            real.create(input).pipe(
              Effect.tap(() => Deferred.succeed(committed, undefined)),
              Effect.andThen(Effect.never),
            ),
        }),
      },
    );
  }),
);
